import type { PluginInfo } from "@nota/client";
import { create } from "zustand";
import type { PerfSnapshot, PerfWarning, PluginStats } from "./meter.ts";

// What Settings › Plugins shows about how heavy each plugin is: the
// engine's meter (meter.ts, lazy) reports here through a callback, so
// this file holds only the numbers and their words. In memory only.

interface PluginPerf {
  perf: Readonly<Record<string, PerfSnapshot>>;
  set(id: string, snap: PerfSnapshot): void;
}

export const usePluginPerf = create<PluginPerf>()((set) => ({
  perf: {},
  set: (id, snap) => set((s) => ({ perf: { ...s.perf, [id]: snap } })),
}));

/** "84 ms", "1.2 s". */
export function msText(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

const ORDER: readonly PerfWarning[] = ["busy", "slowStart", "slowCommands", "veryBusy", "slowsApp"];

/** The warnings in plain words, for the row: "Busy", "Slow to start (1.2 s)", … */
export function warningTexts(snap: PerfSnapshot | undefined): string[] {
  if (!snap) return [];
  const s = snap.stats;
  const text: Record<PerfWarning, string> = {
    busy: "Busy",
    slowStart: s.bootMs === undefined ? "Slow to start" : `Slow to start (${msText(s.bootMs)})`,
    slowCommands:
      s.commandP95Ms === undefined
        ? "Commands are slow"
        : `Commands take ${msText(s.commandP95Ms)}`,
    veryBusy: "Very busy",
    slowsApp: "Slows down the app",
  };
  return ORDER.filter((w) => snap.warnings.includes(w)).map((w) => text[w]);
}

/** "Started in 84 ms · last command 120 ms · 12 calls/min", or "" before it ran. */
export function statsLine(stats: PluginStats | undefined): string {
  if (!stats) return "";
  const parts: string[] = [];
  if (stats.bootMs !== undefined) parts.push(`Started in ${msText(stats.bootMs)}`);
  if (stats.lastCommandMs !== undefined) parts.push(`last command ${msText(stats.lastCommandMs)}`);
  if (parts.length)
    parts.push(`${stats.callsPerMin} call${stats.callsPerMin === 1 ? "" : "s"}/min`);
  return parts.join(" · ");
}

/**
 * How long the plugins that start with the app took, first start to
 * last ready (they start side by side), or null when none is enabled
 * and measured.
 */
export function startupMs(
  plugins: readonly PluginInfo[],
  enabled: (p: PluginInfo) => boolean,
  perf: Readonly<Record<string, PerfSnapshot>>,
): number | null {
  let start = Infinity;
  let end = -Infinity;
  for (const p of plugins) {
    if (p.activation !== "startup" || !enabled(p)) continue;
    const s = perf[p.id]?.stats;
    if (s?.bootStart === undefined || s.bootEnd === undefined) continue;
    start = Math.min(start, s.bootStart);
    end = Math.max(end, s.bootEnd);
  }
  return end >= start ? end - start : null;
}
