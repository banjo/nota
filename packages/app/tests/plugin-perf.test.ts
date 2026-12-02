import type { PluginInfo } from "@nota/client";
import { describe, expect, test, vi } from "vite-plus/test";
import { timed } from "../src/plugins/engine.ts";
import { PluginHost } from "../src/plugins/host.ts";
import { createMeter, p95, PERF, type PerfSnapshot } from "../src/plugins/meter.ts";
import { msText, startupMs, statsLine, warningTexts } from "../src/plugins/perf.ts";
import { PluginError } from "../src/plugins/rpc.ts";
import { fakeSandboxes } from "./pluginSandbox.ts";

// How heavy a plugin is (meter.ts): every threshold warns just above it
// and never at or below it, once per episode.

function meter(start = 0) {
  let t = start;
  const warns: string[] = [];
  const snaps = new Map<string, PerfSnapshot>();
  const m = createMeter({
    onChange: (id, s) => void snaps.set(id, s),
    onWarn: (id, text) => void warns.push(`${id}: ${text}`),
    now: () => t,
  });
  return {
    m,
    warns,
    snap: (id = "p") => snaps.get(id)!,
    advance: (ms: number) => void (t += ms),
  };
}

describe("thresholds", () => {
  test("the numbers are the documented ones", () => {
    expect(PERF).toMatchObject({
      bootMs: 500,
      commandP95Ms: 2_000,
      commandRuns: 20,
      callsPerMin: 600,
      applyFrameMs: 16,
      applyLongMax: 3,
      applySumMs: 50,
      applyWindowMs: 10_000,
    });
  });

  test("boot: 500 ms is fine, more is slow to start", () => {
    const t = meter();
    t.m.boot("p", 500, 450, { start: 0, end: 500 });
    expect(t.snap().warnings).toEqual([]);
    t.m.boot("p", 1_234, 1_100, { start: 0, end: 1_234 });
    expect(t.snap().warnings).toEqual(["slowStart"]);
    expect(t.snap().stats).toMatchObject({ bootMs: 1_234, mainMs: 1_100 });
    expect(t.warns).toEqual([
      "p: Slow to start: took 1.2 s (more than 500 ms), 1.1 s of it running its code",
    ]);
  });

  test("commands: the p95 of the last 20, not the slowest one", () => {
    const t = meter();
    for (let i = 0; i < 19; i++) t.m.command("p", 2_000);
    t.m.command("p", 9_000); // one slow run in 20 is under the p95
    expect(t.snap().stats.commandP95Ms).toBe(2_000);
    expect(t.snap().stats.lastCommandMs).toBe(9_000);
    expect(t.snap().warnings).toEqual([]);
    t.m.command("p", 9_000); // two are not
    expect(t.snap().warnings).toEqual(["slowCommands"]);
    expect(t.warns.length).toBe(1);
    t.m.command("p", 3_000);
    expect(t.warns.length).toBe(1); // once per episode
    // Fast again: the episode ends once the slow runs leave the window.
    for (let i = 0; i < 20; i++) t.m.command("p", 100);
    expect(t.snap().warnings).toEqual([]);
    for (let i = 0; i < 2; i++) t.m.command("p", 2_500);
    expect(t.snap().warnings).toEqual(["slowCommands"]);
    expect(t.warns.length).toBe(2);
  });

  test("p95 is nearest rank", () => {
    expect(p95([])).toBe(0);
    expect(p95([5])).toBe(5);
    expect(p95(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95);
  });

  test("calls: 600 a minute is fine, more for a full minute is very busy", () => {
    const t = meter();
    // 10 calls a second for two minutes: exactly 600 a minute.
    for (let s = 0; s < 120; s++) {
      for (let i = 0; i < 10; i++) t.m.call("p");
      t.advance(1_000);
    }
    expect(t.snap()?.warnings ?? []).toEqual([]);
    const u = meter();
    // 11 a second: over 600 a minute, but not before a full minute.
    for (let s = 0; s < 59; s++) {
      for (let i = 0; i < 11; i++) u.m.call("p");
      u.advance(1_000);
    }
    expect(u.warns).toEqual([]);
    for (let s = 0; s < 2; s++) {
      for (let i = 0; i < 11; i++) u.m.call("p");
      u.advance(1_000);
    }
    expect(u.snap().warnings).toEqual(["veryBusy"]);
    expect(u.warns).toEqual(["p: Very busy: 650 calls in the last minute (more than 600)"]);
    // Quiet: the heartbeat's tick ages the window and ends the episode.
    u.advance(61_000);
    u.m.tick();
    expect(u.snap().warnings).toEqual([]);
    expect(u.snap().stats.callsPerMin).toBe(0);
  });

  test("main thread: 3 long applies and 48 ms in 10 s are fine", () => {
    const t = meter();
    t.m.boot("p", 10, 1, { start: 0, end: 10 });
    for (let i = 0; i < 3; i++) t.m.apply("p", 16);
    t.m.apply("p", 0);
    expect(t.snap().warnings).toEqual([]);
    expect(t.snap().stats.applySumMs).toBe(48);
  });

  test("main thread: a sum over 50 ms in 10 s slows down the app", () => {
    const t = meter();
    for (let i = 0; i < 51; i++) t.m.apply("p", 1);
    expect(t.snap().warnings).toEqual(["slowsApp"]);
    expect(t.warns).toEqual(["p: Slows down the app: showing its items took 51 ms in 10 s"]);
    t.advance(10_000);
    t.m.tick();
    expect(t.snap().warnings).toEqual([]);
  });

  test("main thread: more than 3 applies over 16 ms in 10 s slows down the app", () => {
    const t = meter();
    for (let i = 0; i < 3; i++) {
      t.m.apply("p", 16.5);
      t.advance(2_000);
    }
    expect(t.snap().warnings).toEqual([]); // 3 times, 49.5 ms
    t.m.apply("p", 16.5);
    expect(t.warns).toEqual([
      "p: Slows down the app: showing its items took over 16 ms 4 times in 10 s",
    ]);
  });

  test("busy is a warning too, logged once per episode, and stopping clears it", () => {
    const t = meter();
    t.m.boot("p", 80, 10, { start: 0, end: 80 });
    t.m.busy("p", true);
    t.m.busy("p", true);
    expect(t.snap().warnings).toEqual(["busy"]);
    expect(t.warns).toEqual(["p: Busy: did not answer for 3 s (stuck in a long loop?)"]);
    t.m.stopped("p");
    expect(t.snap().warnings).toEqual([]);
    expect(t.snap().stats.bootMs).toBe(80); // the numbers stay for the row
  });
});

describe("words", () => {
  const snap = (warnings: PerfSnapshot["warnings"], stats = {}): PerfSnapshot => ({
    warnings,
    stats: { callsPerMin: 0, applySumMs: 0, busy: false, ...stats },
  });

  test("warnings in plain words", () => {
    expect(warningTexts(undefined)).toEqual([]);
    expect(
      warningTexts(
        snap(["slowsApp", "veryBusy", "slowCommands", "slowStart", "busy"], {
          bootMs: 1_200,
          commandP95Ms: 3_100,
        }),
      ),
    ).toEqual([
      "Busy",
      "Slow to start (1.2 s)",
      "Commands take 3.1 s",
      "Very busy",
      "Slows down the app",
    ]);
  });

  test("the stats line", () => {
    expect(statsLine(undefined)).toBe("");
    expect(statsLine(snap([], { bootMs: 84 }).stats)).toBe("Started in 84 ms · 0 calls/min");
    expect(statsLine(snap([], { bootMs: 84, lastCommandMs: 120, callsPerMin: 12 }).stats)).toBe(
      "Started in 84 ms · last command 120 ms · 12 calls/min",
    );
    expect(msText(84.4)).toBe("84 ms");
    expect(msText(1_000)).toBe("1.0 s");
  });

  test("startup plugins: first start to last ready, only enabled ones", () => {
    const p = (id: string, activation?: "startup"): PluginInfo => ({
      id,
      name: id,
      contributes: { themes: [] },
      dir: id,
      ...(activation ? { activation } : {}),
    });
    const perf = {
      a: snap([], { bootStart: 1_000, bootEnd: 1_090 }),
      b: snap([], { bootStart: 1_010, bootEnd: 1_140 }),
      c: snap([], { bootStart: 0, bootEnd: 5_000 }),
    };
    const all = [p("a", "startup"), p("b", "startup"), p("c"), p("d", "startup")];
    expect(startupMs(all, () => true, perf)).toBe(140);
    expect(startupMs(all, (x) => x.id !== "b", perf)).toBe(90);
    expect(startupMs([p("c")], () => true, perf)).toBeNull();
  });
});

describe("the host measures", () => {
  const H = "a".repeat(64);
  const plugin: PluginInfo = {
    id: "w",
    name: "W",
    apiVersion: 1,
    main: "main.js",
    permissions: [],
    contributes: { themes: [], commands: [{ id: "go", title: "Go" }] },
    hash: H,
    dir: ".nota/plugins/w",
  };

  test("boot, command time without the user's pick, calls", async () => {
    const snaps: PerfSnapshot[] = [];
    let resolvePick!: (v: unknown) => void;
    const host = new PluginHost({
      client: {
        pluginCode: async () => ({
          hash: H,
          code: `nota.command("go", async () => { await nota.notes.get("A.md"); return nota.ui.pick({ items: [] }); });`,
        }),
      },
      trusted: () => H,
      handle: (_p, m) => {
        if (m === "ui.pick") return new Promise((r) => (resolvePick = r));
        if (m === "notes.get") return Promise.resolve({});
        return Promise.reject(new PluginError("UnknownMethod", m));
      },
      onError: () => {},
      onPerf: (_id, s) => void snaps.push(s),
      sandbox: fakeSandboxes().factory,
      visibility: null,
    });
    const run = host.run(plugin, "go", {});
    await vi.waitFor(() => expect(resolvePick).toBeTypeOf("function"));
    expect(snaps[0]!.stats.bootMs).toBeGreaterThanOrEqual(0);
    await new Promise((r) => setTimeout(r, 300)); // the user looks at the pick
    resolvePick("x");
    await expect(run).resolves.toBe("x");
    const last = host.perf("w")!;
    expect(last.stats.lastCommandMs).toBeLessThan(250);
    expect(last.stats.callsPerMin).toBe(2);
    host.stop("w");
  });

  test("the sink is timed per plugin", () => {
    const report = vi.fn();
    const sink = timed({ status: () => {}, decorations: () => {}, panels: () => {} }, report);
    sink.status(plugin, []);
    sink.decorations(plugin, null);
    sink.panels(plugin, []);
    expect(report).toHaveBeenCalledTimes(3);
    expect(report.mock.calls.every(([id, ms]) => id === "w" && ms >= 0)).toBe(true);
  });
});
