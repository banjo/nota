import type { NotesClient, PluginInfo } from "@nota/client";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { createMemoryClient } from "../../../scripts/perf/app/memory-client.ts";
import { createEngine } from "../src/plugins/engine.ts";
import { createLiveSink } from "../src/plugins/live.tsx";
import type { OpenNote } from "../src/plugins/openNote.ts";
import { createRegistry } from "../src/registry.ts";
import { fakeEditor } from "./pluginEditor.ts";
import { fakeSandboxes } from "./pluginSandbox.ts";

// The guide's recipes (docs/plugins.md, Recipes) as they ship in
// examples/plugins/recipes, run through the real host, RPC, bootstrap,
// API and registry on a memory client. The guide's snippets are pieces
// of that file (checked below), so nothing in the Recipes section is
// untested.

const dir = new URL("../../../examples/plugins/recipes/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8")) as Omit<
  PluginInfo,
  "id" | "dir"
>;
const code = readFileSync(new URL("main.js", dir), "utf8");
const HASH = "d".repeat(64);
const recipes: PluginInfo = {
  ...manifest,
  contributes: { ...manifest.contributes, themes: [] },
  id: "recipes",
  dir: ".nota/plugins/recipes",
  hash: HASH,
};

function setup(answers: (string | null)[] = []) {
  const client: NotesClient = {
    ...createMemoryClient([
      { path: "Projects/Plan.md", body: "# Plan\n#work #q3\n" },
      { path: "Projects/Budget.md", body: "# Budget\n#work\n" },
      { path: "Inbox/Idea.md", body: "# Idea\nNo tags.\n" },
    ]),
    plugins: async () => [recipes],
    pluginCode: async () => ({ hash: HASH, code }),
  };
  const registry = createRegistry();
  let onOpen: ((p: string | null) => void) | null = null;
  let current: string | null = null;
  let editor: OpenNote | null = null;
  const toasts: string[] = [];
  const opened: string[] = [];
  const errors: string[] = [];
  const log: string[] = [];
  const prompts: unknown[] = [];
  const host = createEngine(
    {
      client,
      open: (p) => opened.push(p),
      toast: (t) => toasts.push(t),
      prompt: async (p) => {
        prompts.push(p);
        return answers.shift() ?? null;
      },
      activeNote: () => editor,
      openNote: (p) => (editor?.path === p ? editor : null),
    },
    {
      client,
      trusted: () => HASH,
      onError: (p, m) => errors.push(`${p.id}: ${m}`),
      onLog: (_id, level, text) => log.push(`${level} ${text}`),
      sandbox: fakeSandboxes().factory,
    },
    {
      sink: createLiveSink(registry),
      events: {
        changes: (fn) => client.subscribe(fn),
        open: (fn) => ((onOpen = fn), () => (onOpen = null)),
        current: () => current,
      },
    },
  );
  return {
    client,
    registry,
    host,
    toasts,
    opened,
    errors,
    log,
    prompts,
    open: (p: string | null) => onOpen?.((current = p)),
    /** The plugin listens for "open" (the hub subscribed to the source). */
    listening: () => onOpen !== null,
    setEditor: (e: OpenNote | null) => (editor = e),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("examples/plugins/recipes", () => {
  test("a command with a pick: opens the newest note with the chosen tag", async () => {
    const t = setup(["q3"]);
    await t.host.run(recipes, "open-tagged", {});
    expect(t.prompts[0]).toMatchObject({
      kind: "pick",
      items: expect.arrayContaining([{ value: "work", label: "#work", detail: "2 notes" }]),
    });
    expect(t.opened).toEqual(["Projects/Plan.md"]);
    // Esc: nothing opens.
    await t.host.run(recipes, "open-tagged", {});
    expect(t.opened).toHaveLength(1);
  });

  test("writing to the open note: today's date at the cursor, or a toast without an editor", async () => {
    const t = setup();
    const ed = fakeEditor("Inbox/Idea.md", "Due: ");
    ed.state.from = ed.state.to = 5;
    t.setEditor(ed);
    await t.host.run(recipes, "insert-date", { notePath: "Inbox/Idea.md" });
    expect(ed.state.doc).toMatch(/^Due: \d{4}-\d{2}-\d{2}$/);
    t.setEditor(null);
    await t.host.run(recipes, "insert-date", {});
    expect(t.toasts).toEqual(["Open a note in Live or Source mode first"]);
    expect(t.log.some((l) => l.startsWith("warn insert-date: NoEditor"))).toBe(true);
  });

  test("a status bar item and a panel follow the note on screen", async () => {
    const t = setup();
    await t.host.activate(recipes);
    await vi.waitFor(() => expect(t.listening()).toBe(true));
    t.open("Projects/Plan.md");
    await vi.waitFor(() => expect(t.registry.get("statusItem")[0]?.text).toBe("2 tags"));
    await vi.waitFor(() => expect(t.registry.get("panel")).toHaveLength(1));
    t.open("Inbox/Idea.md");
    await vi.waitFor(() => expect(t.registry.get("statusItem")[0]?.text).toBe("0 tags"));
    await vi.waitFor(() => expect(t.registry.get("panel")).toHaveLength(0));
    t.open(null);
    await vi.waitFor(() => expect(t.registry.get("statusItem")).toEqual([]));
    expect(t.errors).toEqual([]);
  });

  test("storing a setting: kept in the plugin's data, offered next time", async () => {
    const t = setup(["Hi", null]);
    await t.host.run(recipes, "greeting", {});
    expect(await t.client.pluginData!("recipes")).toEqual({ greeting: "Hi" });
    expect(t.toasts).toEqual(["Saved. Hi!"]);
    await t.host.run(recipes, "greeting", {});
    expect(t.prompts[1]).toMatchObject({ kind: "input", value: "Hi" });
  });

  test("calling an https API: the answer as a toast, an error status logged", async () => {
    const t = setup();
    const fetch = vi.fn(async () => new Response("Keep it logically awesome."));
    vi.stubGlobal("fetch", fetch);
    await t.host.run(recipes, "zen", {});
    expect(fetch).toHaveBeenCalledWith("https://api.github.com/zen");
    expect(t.toasts).toEqual(["Keep it logically awesome."]);
    vi.stubGlobal("fetch", async () => new Response("slow down", { status: 403 }));
    await t.host.run(recipes, "zen", {});
    expect(t.toasts.at(-1)).toBe("GitHub answered 403");
    expect(t.log).toContain("error GitHub answered 403 slow down");
  });
});

describe("docs/plugins.md", () => {
  const guide = readFileSync(new URL("../../../docs/plugins.md", import.meta.url), "utf8");
  const tested = [
    code,
    readFileSync(new URL("../../../internal/plugins/scaffold/main.js", import.meta.url), "utf8"),
  ];

  test("every JavaScript snippet is a piece of a tested plugin", () => {
    const blocks = [...guide.matchAll(/```js\n([\s\S]*?)```/g)].map((m) => m[1]!.trim());
    expect(blocks.length).toBeGreaterThanOrEqual(7);
    for (const b of blocks) {
      // A snippet may start with a comment naming its file.
      const body = b.replace(/^\/\/ \.nota\/plugins\/\S+\n/, "");
      expect(
        tested.some((f) => f.includes(body)),
        `not in examples/plugins/recipes or the scaffold:\n${body}`,
      ).toBe(true);
    }
  });
});
