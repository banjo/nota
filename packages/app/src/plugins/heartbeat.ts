// The heartbeat (docs/plugins.md, "Keep your plugin light"): while a
// plugin runs, the host pings it every few seconds and the bootstrap
// answers by itself. A plugin that can't answer is stuck in its own
// code (a busy loop in an event handler or a setInterval): after a short
// wait it is marked busy, and when it stays busy it is stopped.
//
// Only while the window is visible, so a background tab or a sleeping
// laptop is never taken for a stuck plugin, and with no plugin running
// there is no timer and no listener at all.

/** The heartbeat's timings in ms; tests pass smaller ones. */
export const HEARTBEAT = {
  /** How often every running plugin is pinged. */
  interval: 5_000,
  /** No answer within this: the plugin is busy. */
  answerWithin: 3_000,
  /** A ping unanswered this long: the plugin is stopped. */
  stopAfter: 15_000,
};

export type HeartbeatConfig = typeof HEARTBEAT;

/** Why a stuck plugin is stopped (its log and Settings › Plugins say so). */
export const STUCK_REASON = "busy for 15 s without answering (stuck in a loop?)";

/** The part of `document` the heartbeat uses, so tests can fake it. */
export interface VisibilitySource {
  visibilityState: string;
  addEventListener(type: "visibilitychange", fn: () => void): void;
  removeEventListener(type: "visibilitychange", fn: () => void): void;
}

export interface HeartbeatOptions {
  /** Sends a ping to a running plugin. */
  ping(id: string): void;
  /** A plugin did not answer in time; once per busy episode. */
  onBusy(id: string): void;
  /** A busy plugin answered again. */
  onRecover(id: string): void;
  /** A plugin was busy for `stopAfter`: stop it with `reason`. */
  onStuck(id: string, reason: string): void;
  /** Every interval, after the pings (the measurements use it to age). */
  onTick?(): void;
  config?: Partial<HeartbeatConfig>;
  now?: () => number;
  /** Defaults to `document` where there is one. */
  doc?: VisibilitySource | null;
}

export interface Heartbeat {
  /** A plugin started running. */
  add(id: string): void;
  /** A plugin stopped. */
  remove(id: string): void;
  /** A plugin answered a ping. */
  pong(id: string): void;
  isBusy(id: string): boolean;
  /** Timers alive now (for tests: none with no plugin running). */
  timers(): number;
}

interface Beat {
  /** When the oldest unanswered ping went out. */
  sent: number | null;
  busy: boolean;
}

export function createHeartbeat(o: HeartbeatOptions): Heartbeat {
  const cfg = { ...HEARTBEAT, ...o.config };
  const now = o.now ?? Date.now;
  const doc =
    o.doc !== undefined
      ? o.doc
      : typeof document === "undefined"
        ? null
        : (document as VisibilitySource);
  const beats = new Map<string, Beat>();
  let interval: ReturnType<typeof setInterval> | null = null;
  const checks = new Set<ReturnType<typeof setTimeout>>();
  let listening = false;

  const visible = () => !doc || doc.visibilityState !== "hidden";

  const stopTimers = () => {
    if (interval) clearInterval(interval);
    interval = null;
    for (const c of checks) clearTimeout(c);
    checks.clear();
  };

  // Busy once a ping waits `answerWithin`; stuck once it waits
  // `stopAfter`. Checked after each ping's wait and at every ping, so a
  // loop that lets one answer through between rounds of 20 s is still
  // caught within its first round.
  const check = () => {
    const t = now();
    for (const [id, b] of beats) {
      if (b.sent === null || t - b.sent < cfg.answerWithin) continue;
      if (!b.busy) {
        b.busy = true;
        o.onBusy(id);
      }
      if (t - b.sent >= cfg.stopAfter && beats.get(id) === b) {
        // The stop path calls remove() itself; this covers any other.
        o.onStuck(id, STUCK_REASON);
        if (beats.get(id) === b) beats.delete(id);
      }
    }
    update();
  };

  const tick = () => {
    check();
    const t = now();
    for (const [id, b] of beats) {
      b.sent ??= t;
      o.ping(id);
    }
    if (!beats.size) return;
    const c = setTimeout(() => {
      checks.delete(c);
      check();
    }, cfg.answerWithin);
    checks.add(c);
    o.onTick?.();
  };

  // Hidden or shown again: nothing that happened meanwhile counts.
  const onVisibility = () => {
    stopTimers();
    for (const b of beats.values()) {
      b.sent = null;
    }
    update();
  };

  // Timers and the listener exist only while a plugin runs.
  function update() {
    if (beats.size && !listening && doc) {
      doc.addEventListener("visibilitychange", onVisibility);
      listening = true;
    } else if (!beats.size && listening && doc) {
      doc.removeEventListener("visibilitychange", onVisibility);
      listening = false;
    }
    if (beats.size && visible()) {
      interval ??= setInterval(tick, cfg.interval);
    } else stopTimers();
  }

  return {
    add(id) {
      if (!beats.has(id)) beats.set(id, { sent: null, busy: false });
      update();
    },
    remove(id) {
      if (beats.delete(id)) update();
    },
    pong(id) {
      const b = beats.get(id);
      if (!b) return;
      b.sent = null;
      if (b.busy) {
        b.busy = false;
        o.onRecover(id);
      }
    },
    isBusy: (id) => beats.get(id)?.busy ?? false,
    timers: () => (interval ? 1 : 0) + checks.size,
  };
}
