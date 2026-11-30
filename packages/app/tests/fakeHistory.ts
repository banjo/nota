import type { NavEntry, NavHistory } from "../src/lib/history.ts";
import { routeToPath } from "../src/lib/routeUrl.ts";

/** A browser history in memory: entries, the one shown, and popstate. */
export function fakeHistory(start: NavEntry | null = null) {
  const entries: (NavEntry | null)[] = [start];
  let at = 0;
  const subs = new Set<(e: NavEntry | null) => void>();
  const calls: string[] = [];
  const go = (d: number) => {
    at += d;
    for (const cb of subs) cb(entries[at] ?? null);
  };
  const h: NavHistory & {
    entries: (NavEntry | null)[];
    calls: string[];
    at: () => number;
    forward: () => void;
    paths: () => string[];
  } = {
    entries,
    calls,
    at: () => at,
    read: () => entries[at] ?? null,
    push: (e) => {
      calls.push(`push ${routeToPath(e.route)} ${e.pane} ${e.index}`);
      entries.splice(at + 1);
      entries.push(e);
      at++;
    },
    replace: (e) => {
      calls.push(`replace ${routeToPath(e.route)} ${e.pane} ${e.index}`);
      entries[at] = e;
    },
    back: () => {
      calls.push("back");
      // The browser leaves the app when there is nothing below.
      if (at > 0) go(-1);
    },
    forward: () => go(1),
    href: (r) => `/app${routeToPath(r)}`,
    subscribe: (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    paths: () => entries.map((e) => (e ? `${routeToPath(e.route)} ${e.pane}` : "-")),
  };
  return h;
}
