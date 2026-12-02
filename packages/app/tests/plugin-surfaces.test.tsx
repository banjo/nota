import type { NotesClient, PluginInfo } from "@nota/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { createMemoryClient } from "../../../scripts/perf/app/memory-client.ts";
import { StatusBar } from "../src/components/StatusBar.tsx";
import { ClientContext } from "../src/context.ts";
import { createPluginApi } from "../src/plugins/api.ts";
import { createLiveSink } from "../src/plugins/live.tsx";
import { renderMarkdown } from "../src/plugins/markdown.tsx";
import { matchesWhere, PanelBlocks } from "../src/plugins/panels.tsx";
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

/** Every element in a rendered tree (no DOM in these tests). */
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const out = [node];
  // Function components render to find their children.
  if (typeof node.type === "function")
    return [...out, ...elements((node.type as (p: unknown) => ReactNode)(node.props))];
  return [...out, ...elements(node.props.children as ReactNode)];
}

const links = () => ({
  open: vi.fn(),
  resolve: (t: string) => (t.toLowerCase() === "plan" ? "Projects/Plan.md" : null),
});

describe("panels (AC16)", () => {
  test("set registers a panel under the built-ins; where limits it like a view", async () => {
    const { registry, call } = setup();
    await call("panels.set", {
      id: "todos",
      title: "Open todos",
      blocks: [{ type: "empty", text: "None" }],
      where: { status: "active" },
    });
    const [p] = registry.get("panel");
    expect(p).toMatchObject({ id: "plugin:wc/todos" });
    expect(p!.order).toBeGreaterThan(100);
    const note = (properties: Record<string, unknown>, tags: string[] = []) =>
      ({ properties, tags }) as never;
    expect(p!.when!(note({ status: "Active" }))).toBe(true);
    expect(p!.when!(note({ status: "draft" }))).toBe(false);
    expect(p!.when!(note({}))).toBe(false);
    expect(matchesWhere({ tags: "work" }, { properties: {}, tags: ["home", "work"] })).toBe(true);
    expect(matchesWhere({ kind: "a" }, { properties: { kind: ["A", "b"] }, tags: [] })).toBe(true);
    await call("panels.clear", "todos");
    expect(registry.get("panel")).toEqual([]);
  });

  test("at most 3 panels; bad blocks are refused; a stopped plugin's panels go", async () => {
    const { registry, surfaces, call } = setup();
    const empty = [{ type: "empty", text: "x" }];
    for (const id of ["a", "b", "c"]) await call("panels.set", { id, title: id, blocks: empty });
    await expect(call("panels.set", { id: "d", title: "d", blocks: empty })).rejects.toMatchObject({
      code: "TooMany",
    });
    for (const blocks of [
      [{ type: "html", text: "<b>x</b>" }],
      [{ type: "list", items: [{ text: "x", path: ".nota/hooks.toml" }] }],
      [{ type: "markdown" }],
      "nope",
    ])
      await expect(call("panels.set", { id: "a", title: "a", blocks })).rejects.toMatchObject({
        code: "InvalidArgument",
      });
    await expect(
      call("panels.set", { id: "a", title: "a", blocks: empty, where: { status: { $ne: 1 } } }),
    ).rejects.toMatchObject({ code: "InvalidArgument" });
    surfaces.drop("wc");
    expect(registry.get("panel")).toEqual([]);
  });

  test("markdown has no HTML: tags render as text", () => {
    const md = '<script>alert(1)</script>\n\n<img src=x onerror="alert(2)"> **bold** `code`';
    const html = renderToStaticMarkup(<>{renderMarkdown(md, links())}</>);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<code>code</code>");
  });

  test("note links navigate; https opens outside; other schemes stay text", () => {
    const l = links();
    const md =
      "See [[Plan]], [[Plan|the plan]], [ideas](Inbox/Ideas.md), [x](javascript:alert(1)), [site](https://example.com) and [[Missing]].\n- [ ] a task with [[Plan]]";
    const nodes = renderMarkdown(md, l);
    const buttons = elements(nodes).filter((e) => e.type === "button");
    expect(buttons.map((b) => b.props["data-path"])).toEqual([
      "Projects/Plan.md",
      "Projects/Plan.md",
      "Inbox/Ideas.md",
      "Projects/Plan.md",
    ]);
    (buttons[2]!.props.onClick as () => void)();
    expect(l.open).toHaveBeenCalledWith("Inbox/Ideas.md");
    const html = renderToStaticMarkup(<>{nodes}</>);
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Missing");
    expect(html).toContain("☐");
  });

  test("list items with a path open the note", () => {
    const l = links();
    const blocks = [
      {
        type: "list" as const,
        items: [{ text: "Buy milk", path: "Home/Shopping.md", badge: "2" }, { text: "No link" }],
      },
    ];
    const tree = <PanelBlocks blocks={blocks} links={l} />;
    const [button] = elements(tree).filter((e) => e.type === "button");
    (button!.props.onClick as () => void)();
    expect(l.open).toHaveBeenCalledWith("Home/Shopping.md");
    const html = renderToStaticMarkup(tree);
    expect(html).toContain("Buy milk");
    expect(html).toContain("No link");
  });
});
