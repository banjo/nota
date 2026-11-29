import type { Route } from "../state.ts";
import { routeToPath } from "./routeUrl.ts";

// Browser history for the screens, on the web only: the web app hands
// NotaApp an adapter over pushState/popstate, the desktop app none (and
// then nothing here does anything). Each screen is one entry; on a phone
// the pane rides along, so Back from a note opened in the sidebar shows
// the sidebar again.

export type Pane = "nav" | "main";

/** One history entry: the screen, the phone's pane, its place in the stack. */
export interface NavEntry {
  route: Route;
  pane: Pane;
  /** 0 for the first entry of ours; Back is ours to take only above it. */
  index: number;
}

/** What the platform gives the app (createHistoryAdapter in apps/web). */
export interface NavHistory {
  /** The entry the browser is on, or null when its URL names no screen. */
  read(): NavEntry | null;
  push(entry: NavEntry): void;
  replace(entry: NavEntry): void;
  back(): void;
  /** Back/Forward moved to another entry (null: one naming no screen). */
  subscribe(cb: (entry: NavEntry | null) => void): () => void;
}

/** The store's side: what history.ts reads and sets. */
export interface NavStore {
  getState(): { route: Route; pane: Pane; reveal(path: string): void };
  setState(s: { route?: Route; pane?: Pane }): void;
}

let bound: {
  history: NavHistory;
  store: NavStore;
  /** The entry the browser is on: its place, its screen's path, its pane. */
  index: number;
  path: string;
  pane: Pane;
} | null = null;
/** Set while a Back/Forward is being applied: navigations then don't push. */
let applying = false;

const apply = (store: NavStore, e: NavEntry) => {
  applying = true;
  try {
    store.setState({ route: e.route, pane: e.pane });
    if (e.route.kind === "note") store.getState().reveal(e.route.path);
  } finally {
    applying = false;
  }
};

/**
 * Ties the store to `history` until the returned function is called. A
 * screen in the URL wins over the one kept from the last run; an entry
 * of ours that is only "/" (a bare /app/) keeps the stored one.
 */
export function connectHistory(history: NavHistory, store: NavStore): () => void {
  const e = history.read();
  const at = (x: NavEntry) => ({ index: x.index, path: routeToPath(x.route), pane: x.pane });
  if (e) {
    bound = { history, store, ...at(e) };
    apply(store, e);
  } else {
    const s = store.getState();
    const first = { route: s.route, pane: s.pane, index: 0 };
    bound = { history, store, ...at(first) };
    history.replace(first);
  }
  const off = history.subscribe((entry) => {
    if (!entry || !bound) return;
    Object.assign(bound, at(entry));
    apply(store, entry);
  });
  const me = bound;
  return () => {
    off();
    if (bound === me) bound = null;
  };
}

/**
 * After the store moved to `route` with `pane`: a new entry, or the same
 * one when asked to (rename, delete, restore at start) or when the screen
 * is the one already on (another heading of the same note).
 */
export function recordNavigation(route: Route, pane: Pane, opts: { replace?: boolean } = {}) {
  if (!bound || applying) return;
  const path = routeToPath(route);
  const same = bound.path === path && bound.pane === pane;
  bound.path = path;
  bound.pane = pane;
  if (opts.replace || same) {
    bound.history.replace({ route, pane, index: bound.index });
  } else {
    bound.index += 1;
    bound.history.push({ route, pane, index: bound.index });
  }
}

/**
 * The in-app back arrow: the browser's Back when the entry below is
 * ours, else the sidebar in place of the page. False without history.
 */
export function historyBack(): boolean {
  if (!bound) return false;
  if (bound.index > 0) {
    bound.history.back();
    return true;
  }
  return showNav();
}

/**
 * The sidebar instead of the page, in the same entry (a rename happens
 * in the tree; Back afterwards should not go to a name that is gone).
 */
export function showNav(): boolean {
  if (!bound) return false;
  const { store, history } = bound;
  store.setState({ pane: "nav" });
  bound.pane = "nav";
  if (!applying)
    history.replace({ route: store.getState().route, pane: "nav", index: bound.index });
  return true;
}

/** Whether the app runs with browser history (the web). */
export const hasHistory = () => bound !== null;

/** The default pane for an entry the browser has no state for. */
export const paneFor = (route: Route): Pane => (route.kind === "home" ? "nav" : "main");
