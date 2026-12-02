import type { PluginInfo } from "@nota/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { createHeartbeat, STUCK_REASON, type VisibilitySource } from "../src/plugins/heartbeat.ts";
import { PluginHost, type SandboxFactory } from "../src/plugins/host.ts";
import { fakeSandboxes } from "./pluginSandbox.ts";

// The heartbeat (heartbeat.ts): every 5 s each running plugin is pinged;
// no answer within 3 s marks it busy, 15 s busy stops it.

function fakeDoc(state = "visible") {
  const fns = new Set<() => void>();
  const doc: VisibilitySource & { set(s: string): void; listeners(): number } = {
    visibilityState: state,
    addEventListener: (_t, fn) => void fns.add(fn),
    removeEventListener: (_t, fn) => void fns.delete(fn),
    set(s) {
      doc.visibilityState = s;
      for (const fn of Array.from(fns)) fn();
    },
    listeners: () => fns.size,
  };
  return doc;
}

function setup(answer: (id: string) => boolean, doc = fakeDoc()) {
  const events: string[] = [];
  const hb = createHeartbeat({
    ping: (id) => {
      events.push(`ping ${id}`);
      if (answer(id)) hb.pong(id);
    },
    onBusy: (id) => events.push(`busy ${id}`),
    onRecover: (id) => events.push(`recover ${id}`),
    onStuck: (id, reason) => events.push(`stuck ${id}: ${reason}`),
    doc,
  });
  return { hb, events, doc };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("heartbeat", () => {
  test("a plugin that answers is never flagged", () => {
    const t = setup(() => true);
    t.hb.add("a");
    vi.advanceTimersByTime(120_000);
    expect(t.events.filter((e) => e.startsWith("ping")).length).toBe(24);
    expect(t.events.some((e) => !e.startsWith("ping"))).toBe(false);
    expect(t.hb.isBusy("a")).toBe(false);
  });

  test("a busy loop is flagged once, then stopped 15 s after the ping it left unanswered", () => {
    const t = setup(() => false);
    t.hb.add("a");
    vi.advanceTimersByTime(7_999);
    expect(t.events).toEqual(["ping a"]);
    vi.advanceTimersByTime(1);
    expect(t.events).toEqual(["ping a", "busy a"]);
    expect(t.hb.isBusy("a")).toBe(true);
    vi.advanceTimersByTime(11_999); // the ping went out at 5 s
    expect(t.events.filter((e) => e.startsWith("stuck"))).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(t.events.filter((e) => !e.startsWith("ping"))).toEqual([
      "busy a",
      `stuck a: ${STUCK_REASON}`,
    ]);
    expect(STUCK_REASON).toBe("busy for 15 s without answering (stuck in a loop?)");
    // Gone: no more pings, no timers.
    vi.advanceTimersByTime(60_000);
    expect(t.events.filter((e) => e.startsWith("ping")).length).toBe(3);
    expect(t.hb.timers()).toBe(0);
  });

  test("a loop of 20 s with a gap between rounds is stopped in its first round", () => {
    // Rounds of 20 s from 6 s on, with 100 ms between them: a ping that
    // waits during a round is answered in the gap.
    const looping = (at: number) => at >= 6_000 && (at - 6_000) % 20_100 < 20_000;
    const queued: number[] = [];
    const events: string[] = [];
    let now = 0;
    const hb = createHeartbeat({
      ping: (id) => {
        if (looping(now)) queued.push(now);
        else hb.pong(id);
      },
      onBusy: (id) => events.push(`busy ${id} ${now}`),
      onRecover: (id) => events.push(`recover ${id} ${now}`),
      onStuck: (id) => events.push(`stuck ${id} ${now}`),
      now: () => now,
      doc: null,
    });
    hb.add("a");
    for (; now <= 60_000; now += 100) {
      vi.advanceTimersByTime(now === 0 ? 0 : 100);
      // The gap: what waited is answered.
      if (queued.length && !looping(now)) {
        queued.length = 0;
        hb.pong("a");
      }
      if (events.some((e) => e.startsWith("stuck"))) break;
    }
    expect(events).toEqual(["busy a 13000", "stuck a 25000"]);
  });

  test("an answer clears the busy mark, and the next episode warns again", () => {
    let answering = false;
    const t = setup(() => answering);
    t.hb.add("a");
    vi.advanceTimersByTime(8_000);
    expect(t.hb.isBusy("a")).toBe(true);
    answering = true;
    vi.advanceTimersByTime(5_000);
    expect(t.hb.isBusy("a")).toBe(false);
    expect(t.events.filter((e) => !e.startsWith("ping"))).toEqual(["busy a", "recover a"]);
    vi.advanceTimersByTime(60_000);
    expect(t.events.some((e) => e.startsWith("stuck"))).toBe(false);
    answering = false;
    vi.advanceTimersByTime(5_000);
    expect(t.events.filter((e) => !e.startsWith("ping"))).toEqual([
      "busy a",
      "recover a",
      "busy a",
    ]);
  });

  test("a hidden document is never pinged, and showing it starts afresh", () => {
    const doc = fakeDoc("hidden");
    const t = setup(() => false, doc);
    t.hb.add("a");
    expect(t.hb.timers()).toBe(0);
    vi.advanceTimersByTime(120_000);
    expect(t.events).toEqual([]);
    doc.set("visible");
    vi.advanceTimersByTime(7_000);
    expect(t.events).toEqual(["ping a"]);
    // Hidden mid-wait: the unanswered ping does not count.
    doc.set("hidden");
    vi.advanceTimersByTime(120_000);
    expect(t.events).toEqual(["ping a"]);
    expect(t.hb.isBusy("a")).toBe(false);
  });

  test("no plugin running means no timer and no listener", () => {
    const doc = fakeDoc();
    const t = setup(() => true, doc);
    expect(vi.getTimerCount()).toBe(0);
    expect(doc.listeners()).toBe(0);
    t.hb.add("a");
    t.hb.add("b");
    expect(vi.getTimerCount()).toBe(1);
    expect(doc.listeners()).toBe(1);
    vi.advanceTimersByTime(5_000);
    t.hb.remove("a");
    t.hb.remove("b");
    expect(vi.getTimerCount()).toBe(0);
    expect(t.hb.timers()).toBe(0);
    expect(doc.listeners()).toBe(0);
  });
});

// The host with the real bootstrap and RPC over a MessageChannel.

const H = "a".repeat(64);
const plugin = (id: string): PluginInfo => ({
  id,
  name: `Plugin ${id}`,
  apiVersion: 1,
  main: "main.js",
  permissions: [],
  activation: "startup",
  contributes: { themes: [], commands: [] },
  hash: H,
  dir: `.nota/plugins/${id}`,
});

/** A sandbox whose Worker never sees pings: a plugin stuck in a loop. */
function deaf(inner: SandboxFactory): SandboxFactory {
  return (code, opts, onFail) => {
    const sb = inner(code, opts, onFail);
    const port = sb.port;
    return {
      destroy: () => sb.destroy(),
      port: {
        postMessage: (m: unknown) => {
          if ((m as { t?: string })?.t !== "ping") port.postMessage(m);
        },
        get onmessage() {
          return port.onmessage;
        },
        set onmessage(fn) {
          port.onmessage = fn;
        },
        close: () => port.close?.(),
      },
    };
  };
}

/** One trip through the event loop, after the messages already queued. */
const turn = () =>
  new Promise<void>((r) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => {
      c.port1.close();
      r();
    };
    c.port2.postMessage(0);
  });

async function advance(ms: number) {
  for (let t = 0; t < ms; t += 500) {
    await vi.advanceTimersByTimeAsync(500);
    await turn();
    await turn();
  }
}

function hostWith(sandbox: SandboxFactory) {
  const log: string[] = [];
  const busy: string[] = [];
  const errors: string[] = [];
  const started: string[] = [];
  const host = new PluginHost({
    client: { pluginCode: async () => ({ hash: H, code: "" }) },
    trusted: () => H,
    handle: async () => null,
    onError: (p, m) => errors.push(`${p.id}: ${m}`),
    onLog: (id, level, text) => log.push(`${id} ${level} ${text}`),
    onBusy: (id, b) => busy.push(`${id} ${b}`),
    onStart: (p) => started.push(p.id),
    sandbox,
    visibility: null,
  });
  return { host, log, busy, errors, started };
}

describe("PluginHost heartbeat", () => {
  test("the real bootstrap answers pings: never busy", async () => {
    const t = hostWith(fakeSandboxes().factory);
    await t.host.activate(plugin("ok"));
    await advance(40_000);
    expect(t.host.isRunning("ok")).toBe(true);
    expect(t.busy).toEqual([]);
    t.host.stop("ok");
    expect(vi.getTimerCount()).toBe(0);
  });

  test("a plugin that never answers is marked busy, then stopped with the reason", async () => {
    const sbs = fakeSandboxes();
    const t = hostWith(deaf(sbs.factory));
    await t.host.activate(plugin("loop"));
    await advance(9_000);
    expect(t.host.isBusy("loop")).toBe(true);
    expect(t.log).toContain("loop warn Busy: did not answer for 3 s (stuck in a long loop?)");
    await advance(15_000);
    expect(t.host.isRunning("loop")).toBe(false);
    expect(sbs.alive).toBe(0);
    expect(t.errors).toEqual([`loop: ${STUCK_REASON}`]);
    expect(t.log).toContain(`loop error Stopped: ${STUCK_REASON}`);
    expect(t.busy).toEqual(["loop true", "loop false"]);
    expect(t.log.filter((l) => l.includes("Busy:")).length).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    // Started again (a command, Reload): the app hears it, to clear the old error.
    expect(t.started).toEqual(["loop"]);
    await t.host.activate(plugin("loop"));
    expect(t.started).toEqual(["loop", "loop"]);
    t.host.stop("loop");
  });
});
