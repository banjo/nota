// How heavy each running plugin is (docs/plugins.md, "Keep your plugin
// light"), in memory only: boot time, command times, calls per minute
// and the main-thread time the app spends showing what it sets. Every
// warning is logged once per episode and goes to the store (perf.ts)
// that Settings › Plugins reads. Loaded with the engine, so it imports
// nothing from the rest of the app; perf.ts imports only its types.

/** When a plugin counts as heavy; each one is documented in docs/plugin-api.md. */
export const PERF = {
  /** Sandbox to ready, over this: "Slow to start". */
  bootMs: 500,
  /** The p95 of the last `commandRuns` commands, over this: "Commands are slow". */
  commandP95Ms: 2_000,
  commandRuns: 20,
  /** API calls in the last minute (a full one), over this: "Very busy". */
  callsPerMin: 600,
  /**
   * Main-thread time showing a plugin's items: over `applyFrameMs` more
   * than `applyLongMax` times, or a sum over `applySumMs`, within
   * `applyWindowMs`: "Slows down the app".
   */
  applyFrameMs: 16,
  applyLongMax: 3,
  applySumMs: 50,
  applyWindowMs: 10_000,
};

export type PerfWarning = "busy" | "slowStart" | "slowCommands" | "veryBusy" | "slowsApp";

export interface PluginStats {
  /** Sandbox creation to ready, ms. */
  bootMs?: number;
  /** Of that, running main.js (the plugin's top-level code), ms. */
  mainMs?: number;
  /** performance.now() at the start and end of the boot. */
  bootStart?: number;
  bootEnd?: number;
  lastCommandMs?: number;
  /** Over the last 20 commands. */
  commandP95Ms?: number;
  /** API calls in the last 60 s. */
  callsPerMin: number;
  lastApplyMs?: number;
  /** Main-thread time showing its items in the last 10 s. */
  applySumMs: number;
  busy: boolean;
}

export interface PerfSnapshot {
  stats: PluginStats;
  warnings: PerfWarning[];
}

/** "84 ms", "1.2 s". */
export function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export interface MeterOptions {
  /** Every change of a plugin's numbers or warnings. */
  onChange(id: string, snap: PerfSnapshot): void;
  /** A warning started: one line for the plugin's log. */
  onWarn(id: string, text: string): void;
  now?: () => number;
}

export interface Meter {
  /** Started: sandbox to ready, and the time main.js took to run. */
  boot(
    id: string,
    bootMs: number,
    mainMs: number | undefined,
    at: { start: number; end: number },
  ): void;
  /** A command finished; `ms` leaves out the time it waited on the user. */
  command(id: string, ms: number): void;
  /** The plugin made an API call. */
  call(id: string): void;
  /** The app spent `ms` on the main thread showing what the plugin set. */
  apply(id: string, ms: number): void;
  /** The heartbeat found it busy, or answering again. */
  busy(id: string, busy: boolean): void;
  /** Re-checks the rolling windows (the heartbeat calls it every interval). */
  tick(): void;
  /** It stopped: what only makes sense while it runs is cleared. */
  stopped(id: string): void;
  snapshot(id: string): PerfSnapshot | undefined;
}

interface Track {
  stats: PluginStats;
  warnings: Set<PerfWarning>;
  commands: number[];
  /** Calls per second, oldest first: [second, count]. */
  calls: [number, number][];
  /** Since when calls were counted (the minute must be full). */
  since: number;
  applies: [number, number][];
}

/** The p95 of a list (nearest rank). */
export function p95(xs: readonly number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(0.95 * s.length) - 1)]!;
}

export function createMeter(o: MeterOptions): Meter {
  const now = o.now ?? Date.now;
  const tracks = new Map<string, Track>();

  const track = (id: string) => {
    let t = tracks.get(id);
    if (!t) {
      t = {
        stats: { callsPerMin: 0, applySumMs: 0, busy: false },
        warnings: new Set(),
        commands: [],
        calls: [],
        since: now(),
        applies: [],
      };
      tracks.set(id, t);
    }
    return t;
  };

  const emit = (id: string, t: Track) =>
    o.onChange(id, { stats: { ...t.stats }, warnings: [...t.warnings] });

  /** Turns a warning on or off; logs when an episode starts. */
  const flag = (id: string, t: Track, w: PerfWarning, on: boolean, text: () => string) => {
    if (on === t.warnings.has(w)) return false;
    if (on) {
      t.warnings.add(w);
      o.onWarn(id, text());
    } else t.warnings.delete(w);
    return true;
  };

  /** Ages the windows and re-checks the warnings that depend on them. */
  const roll = (id: string, t: Track) => {
    const at = now();
    const sec = Math.floor(at / 1000);
    while (t.calls.length && t.calls[0]![0] <= sec - 60) t.calls.shift();
    t.stats.callsPerMin = t.calls.reduce((n, c) => n + c[1], 0);
    while (t.applies.length && t.applies[0]![0] <= at - PERF.applyWindowMs) t.applies.shift();
    t.stats.applySumMs = t.applies.reduce((n, a) => n + a[1], 0);
    const long = t.applies.filter((a) => a[1] > PERF.applyFrameMs).length;
    const full = at - t.since >= 60_000;
    const veryBusy = full && t.stats.callsPerMin > PERF.callsPerMin;
    const slows = long > PERF.applyLongMax || t.stats.applySumMs > PERF.applySumMs;
    const a = flag(
      id,
      t,
      "veryBusy",
      veryBusy,
      () =>
        `Very busy: ${t.stats.callsPerMin} calls in the last minute (more than ${PERF.callsPerMin})`,
    );
    const b = flag(id, t, "slowsApp", slows, () =>
      long > PERF.applyLongMax
        ? `Slows down the app: showing its items took over ${PERF.applyFrameMs} ms ${long} times in 10 s`
        : `Slows down the app: showing its items took ${formatMs(t.stats.applySumMs)} in 10 s`,
    );
    return a || b;
  };

  return {
    boot(id, bootMs, mainMs, at) {
      tracks.delete(id); // a new start is a new episode
      const t = track(id);
      t.stats.bootMs = bootMs;
      t.stats.mainMs = mainMs;
      t.stats.bootStart = at.start;
      t.stats.bootEnd = at.end;
      flag(
        id,
        t,
        "slowStart",
        bootMs > PERF.bootMs,
        () =>
          `Slow to start: took ${formatMs(bootMs)} (more than ${formatMs(PERF.bootMs)})` +
          (mainMs !== undefined ? `, ${formatMs(mainMs)} of it running its code` : ""),
      );
      emit(id, t);
    },
    command(id, ms) {
      const t = track(id);
      t.commands.push(ms);
      if (t.commands.length > PERF.commandRuns) t.commands.shift();
      t.stats.lastCommandMs = ms;
      t.stats.commandP95Ms = p95(t.commands);
      flag(
        id,
        t,
        "slowCommands",
        t.stats.commandP95Ms > PERF.commandP95Ms,
        () =>
          `Commands are slow: 95% of the last ${t.commands.length} took up to ${formatMs(t.stats.commandP95Ms!)} (more than ${formatMs(PERF.commandP95Ms)})`,
      );
      emit(id, t);
    },
    call(id) {
      const t = track(id);
      const sec = Math.floor(now() / 1000);
      const last = t.calls[t.calls.length - 1];
      if (last && last[0] === sec) last[1]++;
      else t.calls.push([sec, 1]);
      // Cheap per call; the store only hears about a new warning.
      if (roll(id, t)) emit(id, t);
    },
    apply(id, ms) {
      const t = track(id);
      t.applies.push([now(), ms]);
      t.stats.lastApplyMs = ms;
      roll(id, t);
      emit(id, t);
    },
    busy(id, busy) {
      const t = track(id);
      t.stats.busy = busy;
      flag(id, t, "busy", busy, () => "Busy: did not answer for 3 s (stuck in a long loop?)");
      emit(id, t);
    },
    tick() {
      for (const [id, t] of tracks) {
        const before = t.stats.callsPerMin;
        if (roll(id, t) || before !== t.stats.callsPerMin) emit(id, t);
      }
    },
    stopped(id) {
      const t = tracks.get(id);
      if (!t) return;
      t.stats.busy = false;
      t.stats.callsPerMin = 0;
      t.stats.applySumMs = 0;
      t.calls = [];
      t.applies = [];
      for (const w of ["busy", "veryBusy", "slowsApp"] as const) t.warnings.delete(w);
      emit(id, t);
      tracks.delete(id);
    },
    snapshot(id) {
      const t = tracks.get(id);
      return t ? { stats: { ...t.stats }, warnings: [...t.warnings] } : undefined;
    },
  };
}
