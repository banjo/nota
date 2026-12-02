import { useSyncExternalStore } from "react";

// Each plugin's log in this window (docs/plugins.md, "Seeing logs and
// errors"): what it wrote with nota.log or console.*, its uncaught
// errors, calls the app refused, and why it stopped. A ring buffer per
// plugin, in memory only: it is never synced and never written to the
// vault. The engine writes to it through a callback (runtime.tsx), so it
// stays out of the engine's lazy chunk.

export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  /** ms since the epoch. */
  time: number;
  level: LogLevel;
  text: string;
}

/** Lines kept per plugin. */
export const LOG_MAX = 200;
/** Characters per line. */
export const LOG_LINE_MAX = 2048;
/** Lines per second per plugin; more are dropped and counted. */
export const LOG_RATE = 50;

const LEVELS: readonly LogLevel[] = ["info", "warn", "error"];

interface Bucket {
  entries: LogEntry[];
  /** Errors among `entries`. */
  errors: number;
  windowStart: number;
  inWindow: number;
  dropped: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface PluginLog {
  /** Adds a line; returns false when the rate limit dropped it. */
  add(id: string, level: string, text: unknown): boolean;
  entries(id: string): readonly LogEntry[];
  errors(id: string): number;
  clear(id: string): void;
  subscribe: (fn: () => void) => () => void;
  /** Changes with every add or clear, for useSyncExternalStore. */
  version: () => number;
}

export interface PluginLogOptions {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (t: ReturnType<typeof setTimeout>) => void;
}

export function createPluginLog(o: PluginLogOptions = {}): PluginLog {
  const now = o.now ?? Date.now;
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((t) => clearTimeout(t));
  const buckets = new Map<string, Bucket>();
  const subs = new Set<() => void>();
  let v = 0;
  const changed = () => {
    v++;
    for (const fn of Array.from(subs)) fn();
  };

  const bucket = (id: string) => {
    let b = buckets.get(id);
    if (!b) {
      b = { entries: [], errors: 0, windowStart: now(), inWindow: 0, dropped: 0, timer: null };
      buckets.set(id, b);
    }
    return b;
  };

  const push = (b: Bucket, e: LogEntry) => {
    b.entries.push(e);
    if (e.level === "error") b.errors++;
    while (b.entries.length > LOG_MAX) {
      if (b.entries.shift()!.level === "error") b.errors--;
    }
  };

  // The "N messages dropped" line, once the second they fell in is over.
  const flush = (b: Bucket) => {
    if (b.timer) clearTimer(b.timer);
    b.timer = null;
    if (!b.dropped) return;
    const n = b.dropped;
    b.dropped = 0;
    push(b, {
      time: now(),
      level: "warn",
      text: `${n} message${n === 1 ? "" : "s"} dropped (more than ${LOG_RATE} a second)`,
    });
    changed();
  };

  return {
    add(id, level, text) {
      const b = bucket(id);
      const t = now();
      if (t - b.windowStart >= 1000) {
        flush(b);
        b.windowStart = t;
        b.inWindow = 0;
      }
      if (++b.inWindow > LOG_RATE) {
        b.dropped++;
        b.timer ??= setTimer(() => flush(b), Math.max(0, 1000 - (t - b.windowStart)));
        return false;
      }
      let s = typeof text === "string" ? text : String(text);
      if (s.length > LOG_LINE_MAX) s = `${s.slice(0, LOG_LINE_MAX - 1)}…`;
      const lv = LEVELS.includes(level as LogLevel) ? (level as LogLevel) : "info";
      push(b, { time: t, level: lv, text: s });
      changed();
      return true;
    },
    entries: (id) => buckets.get(id)?.entries ?? [],
    errors: (id) => buckets.get(id)?.errors ?? 0,
    clear(id) {
      const b = buckets.get(id);
      if (!b) return;
      if (b.timer) clearTimer(b.timer);
      buckets.delete(id);
      changed();
    },
    subscribe: (fn) => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    version: () => v,
  };
}

/** The log of every plugin in this window. */
export const pluginLog = createPluginLog();

/** Re-renders on every change of any plugin's log. */
export function usePluginLogVersion(log: PluginLog = pluginLog): number {
  return useSyncExternalStore(log.subscribe, log.version, log.version);
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** "14:03:07" in local time. */
export function logTime(t: number): string {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** The log as plain text, one line per entry, for Copy. */
export function logText(entries: readonly LogEntry[]): string {
  return entries.map((e) => `${logTime(e.time)} ${e.level.padEnd(5)} ${e.text}`).join("\n");
}
