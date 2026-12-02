import type { PluginInfo } from "@nota/client";
import type { PluginState } from "./trust.ts";

// Plugins whose manifest says `activation: "startup"` boot once the app
// is idle, so what they show (status bar, decorations, panels) is there
// without running a command first. Every other plugin boots the first
// time one of its commands runs. Nothing boots that is not enabled on
// this device, so with no enabled plugin nothing loads (AC10).

/** The plugins to boot now: enabled, starting with the app, not running, not failed. */
export function startupPlugins(
  plugins: PluginInfo[],
  o: {
    state(p: PluginInfo): PluginState;
    running(id: string): boolean;
    /** Stopped with an error: it waits for Reload, not for the next list. */
    failed(id: string): boolean;
  },
): PluginInfo[] {
  return plugins.filter(
    (p) =>
      p.activation === "startup" &&
      !!p.main &&
      !p.error &&
      o.state(p) === "on" &&
      !o.running(p.id) &&
      !o.failed(p.id),
  );
}

/** Runs fn once the app is idle (after first paint and the first fetches). */
export function whenIdle(fn: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(fn, { timeout: 3000 });
    return () => cancelIdleCallback(id);
  }
  const t = setTimeout(fn, 500);
  return () => clearTimeout(t);
}
