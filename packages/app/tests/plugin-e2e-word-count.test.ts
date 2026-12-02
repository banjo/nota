import type { NotesClient, PluginInfo } from "@nota/client";
import { describe, expect, test, vi } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { createMemoryClient } from "../../../scripts/perf/app/memory-client.ts";
import { createEngine } from "../src/plugins/engine.ts";
import { createLiveSink } from "../src/plugins/live.tsx";
import { startupPlugins } from "../src/plugins/startup.ts";
import { createRegistry } from "../src/registry.ts";
import { fakeSandboxes } from "./pluginSandbox.ts";

// The second example (examples/plugins/word-count) end to end, through
// the real host, RPC, bootstrap, API, events and registry on a memory
// client: it starts with the app, puts a word count in the status bar,
// a todo badge on notes in the tree and an "Open todos" panel, and keeps
// a setting in its storage. Only the sandbox's transport is in-process.

const dir = new URL("../../../examples/plugins/word-count/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8")) as Omit<
  PluginInfo,
  "id" | "dir"
>;
const code = readFileSync(new URL("main.js", dir), "utf8");
const HASH = "c".repeat(64);
const wc: PluginInfo = {
  ...manifest,
  contributes: { ...manifest.contributes, themes: [] },
  id: "word-count",
  dir: ".nota/plugins/word-count",
  hash: HASH,
};

function setup() {
  const client: NotesClient = {
    ...createMemoryClient([
      {
        path: "Projects/Plan.md",
        body: "# Plan\nWrite the plan.\n- [ ] Ask Ada\n- [ ] Book a room\n- [x] Done already\n",
      },
      { path: "Inbox/Idea.md", body: "# Idea\nOne two three four five.\n" },
    ]),
    plugins: async () => [wc],
    pluginCode: async () => ({ hash: HASH, code }),
  };
  const registry = createRegistry();
  let onOpen: ((p: string | null) => void) | null = null;
  let current: string | null = "Inbox/Idea.md";
  const toasts: string[] = [];
  const errors: string[] = [];
  const host = createEngine(
    {
      client,
      open: vi.fn(),
      toast: (t) => toasts.push(t),
      prompt: async () => null,
    },
    {
      client,
      trusted: () => HASH,
      onError: (p, m) => errors.push(`${p.id}: ${m}`),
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
  const open = (p: string) => onOpen?.((current = p));
  const decoration = (path: string) =>
    registry
      .get("treeDecorator")
      .map((d) => d.decorate({ kind: "folder", path, name: path, notes: 0 }))
      .find(Boolean);
  return { client, registry, host, open, toasts, errors, decoration };
}

describe("examples/plugins/word-count", () => {
  test("starts with the app when enabled, and only then", () => {
    expect(wc.activation).toBe("startup");
    const o = { running: () => false, failed: () => false };
    expect(startupPlugins([wc], { ...o, state: () => "on" })).toEqual([wc]);
    expect(startupPlugins([wc], { ...o, state: () => "off" })).toEqual([]);
  });

  test("status bar, tree badges and the todos panel, kept up to date", async () => {
    const t = setup();
    await t.host.activate(wc);

    // The note on screen: its word count, which runs the plugin's command.
    await vi.waitFor(() =>
      expect(t.registry.get("statusItem")).toEqual([
        expect.objectContaining({
          id: "plugin:word-count/words",
          text: "6 words",
          command: "plugin:word-count/count",
        }),
      ]),
    );
    // Open todos per note, as a badge with a warning dot.
    await vi.waitFor(() =>
      expect(t.decoration("Projects/Plan.md")).toEqual({
        badge: 2,
        dot: "var(--warning)",
        label: "2 open todos",
      }),
    );
    expect(t.decoration("Inbox/Idea.md")).toBeUndefined();
    const [panel] = t.registry.get("panel");
    expect(panel).toMatchObject({ id: "plugin:word-count/todos" });
    expect(panel!.order).toBeGreaterThan(100);

    // Another note opens: its count.
    t.open("Projects/Plan.md");
    await vi.waitFor(() => expect(t.registry.get("statusItem")[0]?.text).toBe("12 words"));

    // A todo added elsewhere shows up (through the change event).
    const idea = await t.client.get("Inbox/Idea.md");
    await t.client.save("Inbox/Idea.md", `${idea.body}- [ ] Try it\n`, {
      version: idea.version,
      hash: idea.hash,
    });
    await vi.waitFor(() => expect(t.decoration("Inbox/Idea.md")).toMatchObject({ badge: 1 }));
    expect(t.errors).toEqual([]);
  });

  test("the badges setting is kept in the plugin's storage", async () => {
    const t = setup();
    await t.host.activate(wc);
    await vi.waitFor(() => expect(t.decoration("Projects/Plan.md")).toBeTruthy());
    await t.host.run(wc, "badges", {});
    expect(t.toasts).toContain("Todo badges off");
    expect(await t.client.pluginData!("word-count")).toEqual({ badges: false });
    expect(t.registry.get("treeDecorator")).toEqual([]);

    // A new start reads it back.
    t.host.stopAll();
    expect(t.registry.get("statusItem")).toEqual([]);
    expect(t.registry.get("panel")).toEqual([]);
    await t.host.activate(wc);
    await vi.waitFor(() => expect(t.registry.get("panel").length).toBe(1));
    expect(t.registry.get("treeDecorator")).toEqual([]);

    await t.host.run(wc, "count", { notePath: "Inbox/Idea.md" });
    expect(t.toasts.at(-1)).toMatch(/^6 words, \d+ characters, about 1 min to read$/);
  });
});
