// The web app's own tiny router. The desktop app has no URLs, so this
// lives in apps/web: /app/signup, /app/connect and /app/devices are pages
// around the app; everything else under /app is the app, where each
// screen has a path of its own (routeToPath in @nota/app) and Back and
// Forward move between screens (createHistoryAdapter).

import { type NavEntry, type NavHistory, paneFor, pathToRoute, routeToPath } from "@nota/app";
import { useSyncExternalStore } from "react";

export const BASE = "/app";

const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

/** The path inside /app, always starting with a slash. */
export function readPath(pathname = window.location.pathname): string {
  let p = pathname;
  if (p === BASE) return "/";
  if (p.startsWith(`${BASE}/`)) p = p.slice(BASE.length);
  return p.startsWith("/") ? p : `/${p}`;
}

export type Page = "app" | "signup" | "connect" | "devices";

/** The page a path is: one of the account pages, or the app. */
export function pageOf(path: string): Page {
  return path === "/signup" || path === "/connect" || path === "/devices"
    ? (path.slice(1) as Page)
    : "app";
}

/** The page on screen; moving between the app's screens does not change it. */
export function usePage(): Page {
  return useSyncExternalStore(
    subscribe,
    () => pageOf(readPath()),
    () => "app",
  );
}

export function href(to: string): string {
  return `${BASE}${to === "/" ? "/" : to}`;
}

/**
 * Goes to a page. `to` carries its own query if it needs one: the invite
 * code belongs on /signup only, so the current query is not copied.
 */
export function navigate(to: string, replace = false): void {
  const url = href(to);
  if (replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
  emit();
  window.scrollTo(0, 0);
}

/** What the adapter needs of the window (a fake one in tests). */
export type HistoryWindow = Pick<Window, "addEventListener" | "removeEventListener"> & {
  location: Pick<Location, "pathname">;
  history: Pick<History, "state" | "pushState" | "replaceState" | "back">;
};

/** What an entry of ours keeps in history.state; the URL has the screen. */
interface EntryState {
  nota: 1;
  pane: NavEntry["pane"];
  index: number;
}

const isEntryState = (s: unknown): s is EntryState => {
  if (typeof s !== "object" || s === null) return false;
  const e = s as Partial<EntryState>;
  return e.nota === 1 && (e.pane === "nav" || e.pane === "main") && Number.isInteger(e.index);
};

/**
 * The browser's history for NotaApp: the URL names the screen, the
 * entry's state holds the phone's pane and the entry's place in the
 * stack. A bare /app/ opened from outside names no screen, so the app
 * keeps the one it had last time.
 */
export function createHistoryAdapter(win: HistoryWindow = window): NavHistory {
  const read = (): NavEntry | null => {
    const route = pathToRoute(readPath(win.location.pathname));
    if (!route) return null;
    const state: unknown = win.history.state;
    if (isEntryState(state)) return { route, pane: state.pane, index: state.index };
    if (route.kind === "home") return null;
    return { route, pane: paneFor(route), index: 0 };
  };
  const write = (how: "pushState" | "replaceState", e: NavEntry) => {
    const state: EntryState = { nota: 1, pane: e.pane, index: e.index };
    win.history[how](state, "", href(routeToPath(e.route)));
    // The page follows the path: the first entry leaves /signup for the app.
    emit();
  };
  return {
    read,
    push: (e) => write("pushState", e),
    replace: (e) => write("replaceState", e),
    back: () => win.history.back(),
    href: (route) => href(routeToPath(route)),
    subscribe(cb) {
      const onPop = () => cb(read());
      win.addEventListener("popstate", onPop);
      return () => win.removeEventListener("popstate", onPop);
    },
  };
}
