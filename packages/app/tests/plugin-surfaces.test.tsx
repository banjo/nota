import type { NotesClient, PluginInfo } from "@nota/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { createMemoryClient } from "../../../scripts/perf/app/memory-client.ts";
import { StatusBar } from "../src/components/StatusBar.tsx";
import { ClientContext } from "../src/context.ts";
import { createPluginApi } from "../src/plugins/api.ts";
import { createLiveSink } from "../src/plugins/live.tsx";
import { createSurfaces } from "../src/plugins/surfaces.ts";
import { createRegistry, type Registry, RegistryContext } from "../src/registry.ts";

// What running plugins show in the app (AC14-AC16), through the API's
// checks (surfaces.ts) into the registry (live.tsx).

const plugin = (over: Partial<PluginInfo> = {}): PluginInfo => ({
  id: "wc",
  name: "Word count",
  apiVersion: 1,
  main: "main.js",
  permissions: [],
  contributes: { themes: [], commands: [{ id: "count", title: "Count words" }] },
  hash: "a".repeat(64),
  dir: ".nota/plugins/wc",
  ...over,
});

function setup() {
  const registry = createRegistry();
  const sink = createLiveSink(registry);
  const surfaces = createSurfaces(sink);
  const api = createPluginApi({
    client: createMemoryClient([]),
    open: vi.fn(),
    toast: vi.fn(),
    prompt: vi.fn(async () => null),
    surfaces,
  });
  const call = (m: string, ...a: unknown[]) => api(plugin(), m, a, { active: false });
  return { registry, sink, surfaces, call };
}

function wrap(registry: Registry, node: ReactNode) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ClientContext.Provider value={createMemoryClient([]) as NotesClient}>
        <RegistryContext.Provider value={registry}>{node}</RegistryContext.Provider>
      </ClientContext.Provider>
    </QueryClientProvider>,
  );
}

describe("status bar (AC14)", () => {
  test("items go into the registry, namespaced, with the command's registry id", async () => {
    const { registry, call } = setup();
    await call("statusBar.set", { id: "words", text: "120 words", command: "count" });
    expect(registry.get("statusItem")).toEqual([
      expect.objectContaining({
        id: "plugin:wc/words",
        text: "120 words",
        command: "plugin:wc/count",
        source: "Word count",
      }),
    ]);
    // The same id replaces the item.
    await call("statusBar.set", { id: "words", text: "121 words" });
    expect(registry.get("statusItem").map((i) => i.text)).toEqual(["121 words"]);
    await call("statusBar.clear", "words");
    expect(registry.get("statusItem")).toEqual([]);
  });

  test("at most 3 items per plugin, text up to 40 characters, own commands only", async () => {
    const { call } = setup();
    for (const id of ["a", "b", "c"]) await call("statusBar.set", { id, text: id });
    await expect(call("statusBar.set", { id: "d", text: "d" })).rejects.toMatchObject({
      code: "TooMany",
    });
    await call("statusBar.set", { id: "c", text: "x".repeat(40) });
    await expect(call("statusBar.set", { id: "c", text: "x".repeat(41) })).rejects.toMatchObject({
      code: "InvalidArgument",
    });
    await expect(
      call("statusBar.set", { id: "c", text: "x", command: "settings.open" }),
    ).rejects.toMatchObject({ code: "InvalidArgument" });
    await expect(call("statusBar.set", { id: "Bad id", text: "x" })).rejects.toMatchObject({
      code: "InvalidArgument",
    });
  });

  test("a stopped plugin's items go", async () => {
    const { registry, surfaces, call } = setup();
    await call("statusBar.set", { id: "a", text: "a" });
    surfaces.drop("wc");
    expect(registry.get("statusItem")).toEqual([]);
  });

  test("StatusBar renders the items, hidden in the narrow layout, and nothing without them", () => {
    const registry = createRegistry();
    expect(wrap(registry, <StatusBar />)).toBe("");
    registry.register("statusItem", { id: "x", text: "120 words", command: "plugin:wc/count" });
    registry.register("statusItem", { id: "y", text: "Synced", tooltip: "Sync" });
    const html = wrap(registry, <StatusBar />);
    expect(html).toContain("120 words");
    expect(html).toContain("<button");
    expect(html).toContain('title="Sync"');
    expect(html).toContain("max-[720px]:hidden");
  });

  test("the note page shows the status bar", () => {
    const src = readFileSync(new URL("../src/components/NotePage.tsx", import.meta.url), "utf8");
    expect(src).toContain("<StatusBar />");
  });
});

describe("tree decorations (AC15)", () => {
  const decorate = (registry: Registry, path: string) =>
    registry
      .get("treeDecorator")
      .map((d) => d.decorate({ kind: "folder", path, name: path, notes: 0 }))
      .filter(Boolean);

  test("decorate replaces the plugin's earlier decorations; dots become theme tokens", async () => {
    const { registry, call } = setup();
    await call("tree.decorate", {
      "A.md": { badge: 2, dot: "warning", label: "2 open todos" },
      Projects: { badge: "new" },
    });
    expect(decorate(registry, "A.md")).toEqual([
      { badge: 2, dot: "var(--warning)", label: "2 open todos" },
    ]);
    expect(decorate(registry, "Projects")).toEqual([{ badge: "new", label: "Word count" }]);
    await call("tree.decorate", { "B.md": { badge: 1 } });
    expect(decorate(registry, "A.md")).toEqual([]);
    expect(decorate(registry, "B.md")).toEqual([{ badge: 1, label: "Word count" }]);
    expect(registry.get("treeDecorator").map((d) => d.id)).toEqual(["plugin:wc"]);
    await call("tree.decorate", {});
    expect(registry.get("treeDecorator")).toEqual([]);
  });

  test("free colours, hidden paths and long badges are refused", async () => {
    const { call } = setup();
    for (const bad of [
      { "A.md": { dot: "#ff0000" } },
      { "A.md": { dot: "red" } },
      { "A.md": { dot: "var(--ink)" } },
      { ".nota/x.md": { badge: 1 } },
      { "A.md": { badge: "x".repeat(13) } },
      { "A.md": { badge: Number.NaN } },
    ])
      await expect(call("tree.decorate", bad)).rejects.toMatchObject({ code: "InvalidArgument" });
  });

  test("a stopped plugin's decorations go", async () => {
    const { registry, surfaces, call } = setup();
    await call("tree.decorate", { "A.md": { badge: 1 } });
    surfaces.drop("wc");
    expect(registry.get("treeDecorator")).toEqual([]);
  });
});
