import type { NotesClient, PluginInfo } from "@nota/client";
import { toast } from "@nota/ui/sonner";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useClient } from "../context.ts";
import { keys, noteWritten, usePlugins } from "../queries.ts";
import { useRegistry } from "../registry.ts";
import { currentPath, useUI } from "../state.ts";
import { pluginCommands, registerCommands } from "./commands.ts";
import { EnableDialog } from "./EnableDialog.tsx";
import { openEnable } from "./enable.ts";
import { setRunningHost } from "./control.ts";
import type { PluginHost } from "./host.ts";
import { createLiveSink } from "./live.tsx";
import { pluginLog } from "./log.ts";
import { activeNote, openNote } from "./openNote.ts";
import { usePluginPerf } from "./perf.ts";
import { ask } from "./prompt.ts";
import type { PluginError } from "./rpc.ts";
import { startupPlugins, whenIdle } from "./startup.ts";
import { usePluginStatus } from "./status.ts";
import type { TrustStore } from "./trust.ts";
import { useTrusted, useTrustStore } from "./useTrust.ts";

// Wires plugins into the main window (never Quick Capture, which has no
// Shell): their manifest commands go into ⌘K, read from the manifests
// alone. The engine (host, sandbox, API) loads the first time a command
// runs, and a plugin's sandbox starts then too, not before (AC10).

interface Runtime {
  trust: TrustStore | null;
  qc: QueryClient;
  /** Loaded and made the first time a command runs; nothing runs before. */
  host?: Promise<PluginHost>;
  loaded?: PluginHost;
  /** Puts what running plugins show into the registry. */
  sink?: ReturnType<typeof createLiveSink>;
}

const runtimes = new WeakMap<NotesClient, Runtime>();

function runtime(client: NotesClient, qc: QueryClient): Runtime {
  let rt = runtimes.get(client);
  if (!rt) {
    rt = { trust: null, qc };
    runtimes.set(client, rt);
  }
  return rt;
}

const onScreen = () => currentPath(useUI.getState().route) ?? null;

function loadHost(client: NotesClient, rt: Runtime): Promise<PluginHost> {
  rt.host ??= import("./engine.ts").then(({ createEngine }) => {
    rt.loaded = createEngine(
      {
        client,
        written: (n) => {
          noteWritten(rt.qc, n);
          void rt.qc.invalidateQueries({ queryKey: keys.tree });
        },
        changed: () => void rt.qc.invalidateQueries({ queryKey: keys.tree }),
        open: (path) => useUI.getState().navigate({ kind: "note", path }),
        moved: (from, to) => useUI.getState().moved(from, to),
        toast: (text, p) => toast(text, { description: p.name }),
        prompt: (p, plugin) => ask(p, plugin.name),
        openNote,
        activeNote,
      },
      {
        client,
        trusted: (id) => rt.trust?.get(id),
        onLog: (id, level, text) => void pluginLog.add(id, level, text),
        onPerf: (id, snap) => usePluginPerf.getState().set(id, snap),
        // Running again: the row no longer says it stopped.
        onStart: (p) => usePluginStatus.getState().clear(p.id),
        onError: (p, message) => {
          usePluginStatus.getState().setError(p.id, message);
          toast.error(`${p.name} stopped`, { id: `plugin:${p.id}`, description: message });
        },
      },
      {
        sink: rt.sink,
        events: {
          changes: (fn) => client.subscribe(fn),
          sync: client.sync ? (fn) => client.sync!.subscribe(fn) : undefined,
          open: (fn) => {
            let cur = onScreen();
            return useUI.subscribe(() => {
              const p = onScreen();
              if (p !== cur) fn((cur = p));
            });
          },
          current: onScreen,
        },
      },
    );
    setRunningHost(client, rt.loaded);
    return rt.loaded;
  });
  return rt.host;
}

/** Runs an enabled plugin's command; failures are reported, never thrown. */
export async function runPluginCommand(
  client: NotesClient,
  qc: QueryClient,
  plugin: PluginInfo,
  command: string,
  notePath?: string,
) {
  const rt = runtime(client, qc);
  try {
    const host = await loadHost(client, rt);
    await host.run(plugin, command, { notePath });
  } catch (err) {
    const e = err as PluginError;
    if (e?.code === "NotEnabled" || e?.code === "Broken" || !e?.code)
      pluginLog.add(
        plugin.id,
        e?.code === "NotEnabled" ? "warn" : "error",
        e?.message ?? String(err),
      );
    if (e?.code === "NotEnabled") {
      // Its files changed since the list was read: the list catches up.
      toast.warning(e.message);
      void qc.invalidateQueries({ queryKey: keys.plugins });
    } else if (e?.code === "Broken" || !e?.code) {
      toast.error(`${plugin.name} could not run`, { description: e?.message ?? String(err) });
    }
    // Anything else the host has reported already.
  }
}

/**
 * Boots an enabled plugin whose manifest says `activation: "startup"`,
 * so its status bar items, decorations and panels show without running
 * a command first. Failures are reported by the host.
 */
async function activatePlugin(client: NotesClient, qc: QueryClient, plugin: PluginInfo) {
  try {
    await (await loadHost(client, runtime(client, qc))).activate(plugin);
  } catch {
    // The host has reported it (toast, Settings › Plugins).
  }
}

/** Mounted once in the main window, through PluginRuntimeGate. */
export function PluginRuntime() {
  const client = useClient();
  const qc = useQueryClient();
  const registry = useRegistry();
  const plugins = usePlugins().data;
  const trust = useTrustStore();
  const trusted = useTrusted(trust);
  const rt = runtime(client, qc);
  rt.trust = trust;
  rt.qc = qc;
  rt.sink ??= createLiveSink(registry);

  // A plugin whose files changed, or that was disabled (here or in
  // another window), stops right away, not only at its next boot.
  useEffect(() => {
    if (plugins) rt.loaded?.sync(plugins);
  }, [plugins, trusted, rt]);

  useEffect(() => {
    if (!plugins || !trust) return;
    return registerCommands(
      registry,
      pluginCommands(plugins, {
        state: (p) => trust.state(p),
        run: (p, command, ctx) => runPluginCommand(client, qc, p, command, ctx.notePath),
        enable: (p, then) => openEnable(p, then),
      }),
    );
  }, [registry, plugins, trust, trusted, client, qc]);

  // Plugins that start with the app, once it is idle. Only enabled ones:
  // with none, nothing loads (AC10). Reload starts them again.
  const reloads = usePluginStatus((s) => s.reloads);
  useEffect(() => {
    if (!plugins || !trust) return;
    const startup = startupPlugins(plugins, {
      state: (p) => trust.state(p),
      running: (id) => rt.loaded?.isRunning(id) ?? false,
      failed: (id) => id in usePluginStatus.getState().errors,
    });
    if (!startup.length) return;
    return whenIdle(() => {
      for (const p of startup) void activatePlugin(client, qc, p);
    });
  }, [plugins, trust, trusted, client, qc, rt, reloads]);

  return <EnableDialog />;
}
