import type { NotesClient, PluginInfo } from "@nota/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { createMemoryClient } from "../../../scripts/perf/app/memory-client.ts";
import { pluginCommands } from "../src/plugins/commands.ts";
import { createEngine } from "../src/plugins/engine.ts";
import { answer, usePluginPrompt, ask } from "../src/plugins/prompt.ts";
import { createTrustStore } from "../src/plugins/trust.ts";
import { useUI } from "../src/state.ts";
import { fakeSandboxes } from "./pluginSandbox.ts";

// The example plugin (examples/plugins/daily-note) end to end: its real
// manifest and main.js, through ⌘K's command, the enable step, the host,
// the RPC, the bootstrap and the notes API, on a memory client. Only the
// sandbox's transport is in-process (node has no sandboxed frames).

const dir = new URL("../../../examples/plugins/daily-note/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8")) as Omit<
  PluginInfo,
  "id" | "dir"
>;
const code = readFileSync(new URL("main.js", dir), "utf8");
const HASH = "d".repeat(64);
const daily: PluginInfo = {
  ...manifest,
  contributes: { ...manifest.contributes, themes: manifest.contributes.themes ?? [] },
  id: "daily-note",
  dir: ".nota/plugins/daily-note",
  hash: HASH,
};

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  } as unknown as Storage;
}

function setup() {
  const client: NotesClient = {
    ...createMemoryClient([
      { path: "Templates/Morning.md", body: "# Morning\n## {{date}}\n- [ ] Plan the day\n" },
      { path: "Templates/Review.md", body: "# Review\nWhat went well?\n" },
    ]),
    plugins: async () => [daily],
    pluginCode: async () => ({ hash: HASH, code }),
  };
  const trust = createTrustStore("memory", memStorage(), null);
  const sandboxes = fakeSandboxes();
  const opened: string[] = [];
  const toasts: string[] = [];
  const errors: string[] = [];
  const host = createEngine(
    {
      client,
      open: (p) => opened.push(p),
      toast: (t) => toasts.push(t),
      prompt: (p, plugin) => ask(p, plugin.name),
    },
    {
      client,
      trusted: (id) => trust.get(id),
      onError: (p, m) => errors.push(`${p.id}: ${m}`),
      sandbox: sandboxes.factory,
    },
  );
  const enable = vi.fn((p: PluginInfo, then: () => void) => {
    trust.trust(p.id, HASH);
    then();
  });
  let running: Promise<unknown> = Promise.resolve();
  const [command] = pluginCommands([daily], {
    state: (p) => trust.state(p),
    run: (p, cmd, ctx) => {
      running = host.run(p, cmd, { notePath: ctx.notePath });
      return running.then(() => {});
    },
    enable,
  });
  return {
    client,
    trust,
    sandboxes,
    opened,
    toasts,
    errors,
    enable,
    command: command!,
    done: () => running,
  };
}

const ctx = {} as Parameters<ReturnType<typeof setup>["command"]["run"]>[0];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 1, 9, 30));
  useUI.setState({ palette: { open: false, mode: "all" } });
});
afterEach(() => {
  answer(null);
  vi.useRealTimers();
});

describe("examples/plugins/daily-note", () => {
  test("off until enabled; then pick a template → today's note in Journal/, opened", async () => {
    const t = setup();
    expect(t.command.title).toBe("Daily note · Enable Daily note…");
    expect(t.sandboxes.made).toBe(0);

    void t.command.run(ctx);
    expect(t.enable).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(usePluginPrompt.getState().prompt).not.toBeNull());
    const step = usePluginPrompt.getState().prompt!;
    expect(step).toMatchObject({ kind: "pick", from: "Daily note" });
    expect(step.kind === "pick" && step.items.map((i) => i.label)).toEqual([
      "Morning",
      "Review",
      "Blank note",
    ]);
    expect(useUI.getState().palette).toMatchObject({ open: true, mode: "plugin" });

    answer("Templates/Morning.md");
    await t.done();
    const note = await t.client.get("Journal/2026-12-01.md");
    expect(note.body).toBe("# 2026-12-01\n## 2026-12-01\n- [ ] Plan the day\n");
    expect(t.opened).toEqual(["Journal/2026-12-01.md"]);
    expect(t.toasts).toEqual(["Created Journal/2026-12-01.md"]);
    expect(t.errors).toEqual([]);
    expect(t.sandboxes.made).toBe(1);
  });

  test("run again the same day: opens the note instead of making another", async () => {
    const t = setup();
    t.trust.trust("daily-note", HASH);
    void t.command.run(ctx);
    await vi.waitFor(() => expect(usePluginPrompt.getState().prompt).not.toBeNull());
    answer("");
    await t.done();
    expect((await t.client.get("Journal/2026-12-01.md")).body).toBe("# 2026-12-01\n");
    void t.command.run(ctx);
    await t.done();
    expect(t.opened).toEqual(["Journal/2026-12-01.md", "Journal/2026-12-01.md"]);
    expect((await t.client.list({ folder: "Journal" })).length).toBe(1);
  });

  test("Esc at the pick creates nothing", async () => {
    const t = setup();
    t.trust.trust("daily-note", HASH);
    void t.command.run(ctx);
    await vi.waitFor(() => expect(usePluginPrompt.getState().prompt).not.toBeNull());
    useUI.getState().closePalette();
    await t.done();
    expect(await t.client.list({ folder: "Journal" })).toEqual([]);
    expect(t.opened).toEqual([]);
  });

  test("a changed plugin doesn't run until it is enabled again", async () => {
    const t = setup();
    t.trust.trust("daily-note", "e".repeat(64));
    expect(t.trust.state(daily)).toBe("changed");
    void t.command.run(ctx);
    expect(t.enable).toHaveBeenCalledOnce();
  });
});
