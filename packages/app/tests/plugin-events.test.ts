import type { ChangeEvent, NotesClient, PluginInfo, PluginPermission } from "@nota/client";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { createMemoryClient } from "../../../scripts/perf/app/memory-client.ts";
import { createEngine } from "../src/plugins/engine.ts";
import { createEventHub, type EventName } from "../src/plugins/events.ts";
import { fakeSandboxes } from "./pluginSandbox.ts";

// AC13: change and sync events, at most 4 a second per plugin, and only
// to plugins with notes:read.

function source() {
  const changes = new Set<(e: ChangeEvent) => void>();
  return {
    changes,
    emit: (paths: string[]) => {
      for (const fn of changes) fn({ paths });
    },
    subscribe: (fn: (e: ChangeEvent) => void) => {
      changes.add(fn);
      return () => void changes.delete(fn);
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("event hub", () => {
  test("20 changes in a second reach a plugin at most 4 times, merged", () => {
    vi.useFakeTimers();
    const src = source();
    const got: { t: number; name: EventName; data: unknown }[] = [];
    const t0 = Date.now();
    const hub = createEventHub({
      sources: { changes: src.subscribe },
      deliver: (_id, name, data) => got.push({ t: Date.now() - t0, name, data }),
    });
    hub.subscribe("p", "change");
    for (let i = 0; i < 20; i++) {
      src.emit([`Notes/${i}.md`]);
      vi.advanceTimersByTime(50);
    }
    vi.advanceTimersByTime(1000);
    // In any one second, at most 4.
    for (const a of got)
      expect(got.filter((b) => b.t >= a.t && b.t < a.t + 1000).length).toBeLessThanOrEqual(4);
    expect(got.length).toBeGreaterThanOrEqual(4);
    // Nothing is lost: every path arrives in some event.
    const paths = new Set(got.flatMap((g) => (g.data as { paths: string[] }).paths));
    expect(paths.size).toBe(20);
  });

  test("hidden paths never reach a plugin; an empty list means anything", () => {
    vi.useFakeTimers();
    const src = source();
    const got: unknown[] = [];
    const hub = createEventHub({
      sources: { changes: src.subscribe },
      deliver: (_id, _n, d) => got.push(d),
    });
    hub.subscribe("p", "change");
    src.emit([".nota/plugins/x/data.json"]);
    vi.advanceTimersByTime(300);
    expect(got).toEqual([]);
    src.emit([".nota/views/a.yaml", "A.md"]);
    vi.advanceTimersByTime(300);
    src.emit([]);
    vi.advanceTimersByTime(300);
    expect(got).toEqual([{ paths: ["A.md"] }, { paths: [] }]);
  });

  test("sync and open events; a dropped plugin gets nothing and the sources close", () => {
    vi.useFakeTimers();
    const src = source();
    const syncs = new Set<(s: never) => void>();
    let open: ((p: string | null) => void) | null = null;
    const got: [string, EventName, unknown][] = [];
    const hub = createEventHub({
      sources: {
        changes: src.subscribe,
        sync: (fn) => (syncs.add(fn as never), () => void syncs.delete(fn as never)),
        open: (fn) => ((open = fn), () => (open = null)),
        current: () => "A.md",
      },
      deliver: (id, n, d) => got.push([id, n, d]),
    });
    hub.subscribe("p", "sync");
    hub.subscribe("p", "open");
    vi.advanceTimersByTime(300);
    expect(got).toEqual([["p", "open", { path: "A.md" }]]);
    for (const fn of syncs)
      fn({
        state: "synced",
        cursor: 3,
        changed: true,
        conflicts: ["x"],
        time: "2026-12-02T10:00:00Z",
      } as never);
    open!("B.md");
    vi.advanceTimersByTime(600);
    expect(got.slice(1)).toEqual([
      ["p", "sync", { state: "synced", time: "2026-12-02T10:00:00Z", conflicts: 1 }],
      ["p", "open", { path: "B.md" }],
    ]);
    hub.drop("p");
    expect(src.changes.size).toBe(0);
    expect(syncs.size).toBe(0);
    expect(open).toBeNull();
  });
});

const H = "e".repeat(64);
const plugin = (id: string, permissions: PluginPermission[]): PluginInfo => ({
  id,
  name: id,
  apiVersion: 1,
  main: "main.js",
  permissions,
  contributes: { themes: [], commands: [{ id: "go", title: "Go" }] },
  hash: H,
  dir: `.nota/plugins/${id}`,
});

const CODE = `
const seen = [];
nota.events.on("change", (e) => seen.push(e.paths));
nota.command("go", async () => {
  await new Promise((r) => setTimeout(r, 30));
  return { seen };
});
`;

describe("events through the host", () => {
  test("a plugin with notes:read gets changes; one without is refused and gets none", async () => {
    const src = source();
    const client: NotesClient = {
      ...createMemoryClient([]),
      subscribe: src.subscribe,
      pluginCode: async () => ({ hash: H, code: CODE }),
    };
    const sandboxes = fakeSandboxes();
    const errors: string[] = [];
    const host = createEngine(
      { client, open: vi.fn(), toast: vi.fn(), prompt: vi.fn(async () => null) },
      {
        client,
        trusted: () => H,
        onError: (_p, m) => errors.push(m),
        sandbox: sandboxes.factory,
      },
      { events: { changes: src.subscribe } },
    );
    const reader = plugin("reader", ["notes:read"]);
    const blind = plugin("blind", []);
    await host.run(reader, "go", {});
    await host.run(blind, "go", {});
    src.emit(["A.md"]);
    await new Promise((r) => setTimeout(r, 300));
    src.emit(["B.md"]);
    const a = (await host.run(reader, "go", {})) as { seen: string[][] };
    const b = (await host.run(blind, "go", {})) as { seen: string[][] };
    expect(a.seen.flat()).toContain("A.md");
    expect(b.seen).toEqual([]);
    expect(errors).toEqual([]);
    // Stopping the plugin unsubscribes it.
    host.stopAll();
    expect(src.changes.size).toBe(0);
  });
});
