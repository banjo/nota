import type { NotesClient, PluginInfo } from "@nota/client";
import { toast } from "@nota/ui/sonner";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useClient } from "../context.ts";
import { keys, noteWritten, usePlugins } from "../queries.ts";
import { useRegistry } from "../registry.ts";
import { useUI } from "../state.ts";
import { pluginCommands, registerCommands } from "./commands.ts";
import { EnableDialog, openEnable } from "./EnableDialog.tsx";
import type { PluginHost } from "./host.ts";
import { openNote } from "./openNote.ts";
import { ask } from "./prompt.ts";
import type { PluginError } from "./rpc.ts";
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
      },
      {
        client,
        trusted: (id) => rt.trust?.get(id),
        onError: (p, message) => {
          usePluginStatus.getState().setError(p.id, message);
          toast.error(`${p.name} stopped`, { id: `plugin:${p.id}`, description: message });
        },
      },
    );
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

/** Stops every running plugin and reads the plugins again (⌘K "Plugins: Reload"). */
export function reloadPlugins(client: NotesClient, qc: QueryClient, id?: string) {
  const host = runtimes.get(client)?.loaded;
  if (id) host?.stop(id, "reloaded");
  else host?.stopAll("reloaded");
  usePluginStatus.getState().clear(id);
  return qc.invalidateQueries({ queryKey: keys.plugins });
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

  return <EnableDialog />;
}
