import type { NotesClient, PluginInfo } from "@nota/client";
import { QueryClient } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vite-plus/test";
import { registerBuiltins } from "../src/builtins/index.tsx";
import { createRegistry } from "../src/registry.ts";
import { reloadPlugins, setRunningHost } from "../src/plugins/control.ts";
import { enablePlugin } from "../src/plugins/enable.ts";
import { PluginLogView } from "../src/plugins/PluginLog.tsx";
import {
  PluginRow,
  type RowState,
  rowState,
  StartupSummary,
} from "../src/plugins/PluginsSection.tsx";
import { usePluginStatus } from "../src/plugins/status.ts";
import { createTrustStore } from "../src/plugins/trust.ts";

const H = "a".repeat(64);
const H2 = "b".repeat(64);

function plugin(over: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id: "daily",
    name: "Daily note",
    version: "0.1.0",
    description: "Today's journal note from a template.",
    apiVersion: 1,
    main: "main.js",
    permissions: ["notes:read", "notes:write"],
    contributes: { themes: [], commands: [{ id: "today", title: "Daily note" }] },
    hash: H,
    dir: ".nota/plugins/daily",
    ...over,
  };
}

const noop = { enable: vi.fn(), review: vi.fn(), disable: vi.fn(), reload: vi.fn() };
const row = (p: PluginInfo, state: RowState, error?: string) =>
  renderToStaticMarkup(<PluginRow plugin={p} state={state} error={error} actions={noop} />);

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  } as unknown as Storage;
}

describe("Settings › Plugins rows", () => {
  test("off: the permissions in words and Enable…", () => {
    const html = row(plugin(), "off");
    expect(html).toContain("Off");
    expect(html).toContain("Read your notes · Change your notes");
    expect(html).toContain("Enable…");
    expect(html).not.toContain("Disable");
  });

  test("startup plugins say so", () => {
    const html = row({ ...plugin(), activation: "startup" }, "on");
    expect(html).toContain("never delete) · Starts with the app");
  });

  test("on: Disable and Reload", () => {
    const html = row(plugin(), "on");
    expect(html).toContain(">On<");
    expect(html).toContain("Disable");
    expect(html).toContain("Reload");
    expect(html).not.toContain("Enable");
  });

  test("changed: says so, with Review / Enable", () => {
    const html = row(plugin(), "changed");
    expect(html).toContain("Changed since you enabled it.");
    expect(html).toContain("Review…");
    expect(html).toContain(">Enable<");
  });

  test("broken: the error from the manifest; stopped: the error from this window", () => {
    expect(row(plugin({ error: 'unknown permission "camera"' }), "broken")).toContain(
      "did not load: unknown permission &quot;camera&quot;",
    );
    expect(row(plugin(), "on", "today: boom")).toContain("Stopped: today: boom");
  });

  test("stopped with an error: the badge says Stopped, not On, in the Broken style", () => {
    expect(rowState(plugin(), "on", "busy for 15 s without answering (stuck in a loop?)")).toBe(
      "stopped",
    );
    expect(rowState(plugin(), "on")).toBe("on");
    expect(rowState(plugin(), "off", "boom")).toBe("off");
    const html = row(plugin(), "stopped", "busy for 15 s without answering (stuck in a loop?)");
    expect(html).toContain(">Stopped</span>");
    expect(html).toContain("bg-danger/12 text-danger");
    expect(html).not.toContain(">On</span>");
    expect(html).toContain("Stopped: busy for 15 s without answering (stuck in a loop?)");
    expect(html).toContain("Disable");
    expect(html).toContain("Reload");
  });

  test("how heavy it is: one warning line in the warning colour, or none", () => {
    const warn = (warnings: string[]) =>
      renderToStaticMarkup(
        <PluginRow plugin={plugin()} state="on" warnings={warnings} actions={noop} />,
      );
    expect(warn([])).not.toContain("data-perf-warnings");
    for (const w of [
      "Busy",
      "Slow to start (1.2 s)",
      "Commands take 3.1 s",
      "Very busy",
      "Slows down the app",
    ]) {
      const html = warn([w]);
      expect(html).toContain(w);
      expect(html).toMatch(/data-perf-warnings[^>]*>|text-warning[^>]*data-perf-warnings/);
      expect(html).toContain("text-warning");
      expect(html).toContain(">On</span>"); // the badge stays as it is
    }
    expect(warn(["Busy", "Slow to start (1.2 s)"])).toContain("Busy · Slow to start (1.2 s)");
  });

  test("the log's stats line, when the plugin has run", () => {
    const log = (summary?: string) =>
      renderToStaticMarkup(
        <PluginLogView
          entries={[]}
          summary={summary}
          open
          onToggle={vi.fn()}
          onCopy={vi.fn()}
          onClear={vi.fn()}
        />,
      );
    expect(log("Started in 84 ms · last command 120 ms · 12 calls/min")).toContain(
      "Started in 84 ms · last command 120 ms · 12 calls/min",
    );
    expect(log("")).not.toContain("data-perf-stats");
    expect(log(undefined)).not.toContain("data-perf-stats");
  });

  test("startup plugins: how long they took, above the list; nothing without any", () => {
    expect(renderToStaticMarkup(<StartupSummary ms={140} />)).toContain(
      "Plugins that start with the app took 140 ms",
    );
    expect(renderToStaticMarkup(<StartupSummary ms={1_234} />)).toContain("took 1.2 s");
    expect(renderToStaticMarkup(<StartupSummary ms={null} />)).toBe("");
  });

  test("themes-only plugins are listed, with nothing to enable", () => {
    const p = plugin({
      main: undefined,
      hash: undefined,
      permissions: undefined,
      contributes: { themes: [{ id: "x", name: "X" }] },
    });
    expect(rowState(p, "on")).toBe("themes");
    const html = row(p, "themes");
    expect(html).toContain("1 theme, no code");
    expect(html).not.toContain("<button");
  });
});

describe("enabling and reloading", () => {
  test("enable pins the hash read with the code; a change meanwhile shows the new version", async () => {
    const trust = createTrustStore("v", memStorage(), null);
    let hash = H;
    const client = {
      pluginCode: vi.fn(async () => ({ hash, code: "" })),
      plugins: vi.fn(async () => [plugin({ hash })]),
    } as unknown as NotesClient;
    const qc = new QueryClient();
    await expect(enablePlugin(client, qc, trust, plugin())).resolves.toEqual({ kind: "enabled" });
    expect(trust.get("daily")).toBe(H);
    trust.revoke("daily");
    hash = H2;
    const r = await enablePlugin(client, qc, trust, plugin());
    expect(r).toMatchObject({ kind: "changed", plugin: { hash: H2 } });
    expect(trust.get("daily")).toBeUndefined();
  });

  test("Plugins: Reload stops the running plugins, clears errors and rereads the list", async () => {
    const client = {} as NotesClient;
    const host = { stop: vi.fn(), stopAll: vi.fn() };
    setRunningHost(client, host);
    usePluginStatus.getState().setError("daily", "boom");
    const qc = new QueryClient();
    const inval = vi.spyOn(qc, "invalidateQueries");
    await reloadPlugins(client, qc);
    expect(host.stopAll).toHaveBeenCalled();
    expect(usePluginStatus.getState().errors).toEqual({});
    expect(inval).toHaveBeenCalledWith({ queryKey: ["plugins"] });
  });

  test("⌘K has Plugins: Manage… and Plugins: Reload", () => {
    const r = createRegistry();
    registerBuiltins(r);
    expect(r.command("plugins.manage")?.title).toBe("Plugins: Manage…");
    expect(r.command("plugins.reload")?.title).toBe("Plugins: Reload");
    expect(r.command("plugins.manage")?.shortcut).toBeUndefined();
  });
});
