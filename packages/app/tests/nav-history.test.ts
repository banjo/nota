import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { connectHistory, type NavEntry, type NavHistory, showNav } from "../src/lib/history.ts";
import { routeToPath } from "../src/lib/routeUrl.ts";
import { type Route, useUI } from "../src/state.ts";

/** A browser history in memory: entries, the one shown, and popstate. */
function fakeHistory(start: NavEntry | null = null) {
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
    subscribe: (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    paths: () => entries.map((e) => (e ? `${routeToPath(e.route)} ${e.pane}` : "-")),
  };
  return h;
}

const note = (path: string): Route => ({ kind: "note", path });
const ui = () => useUI.getState();

let disconnect: (() => void) | null = null;
const connect = (h: NavHistory) => {
  disconnect = connectHistory(h, useUI);
};

beforeEach(() => {
  useUI.setState({ route: { kind: "home" }, pane: "nav" });
});
afterEach(() => {
  disconnect?.();
  disconnect = null;
});

describe("screens in the browser's history", () => {
  test("a bare start keeps the stored screen and names it in the URL", () => {
    useUI.setState({ route: { kind: "inbox" }, pane: "nav" });
    const h = fakeHistory();
    connect(h);
    expect(h.calls).toEqual(["replace /inbox nav 0"]);
    expect(ui().route).toEqual({ kind: "inbox" });
  });

  test("a screen in the URL wins over the stored one", () => {
    useUI.setState({ route: { kind: "inbox" } });
    const h = fakeHistory({ route: note("a/b.md"), pane: "main", index: 0 });
    connect(h);
    expect(ui().route).toEqual(note("a/b.md"));
    expect(ui().pane).toBe("main");
    expect(h.calls).toEqual([]);
    // Its folder opens in the tree.
    expect(ui().expanded["folder:a"]).toBe(true);
  });

  test("each navigation pushes one entry", () => {
    const h = fakeHistory();
    connect(h);
    ui().navigate(note("a.md"));
    ui().navigate({ kind: "trash" });
    expect(h.paths()).toEqual(["/ nav", "/n/a main", "/trash main"]);
    expect(h.calls.slice(1)).toEqual(["push /n/a main 1", "push /trash main 2"]);
  });

  test("the same screen again replaces instead of piling up", () => {
    const h = fakeHistory();
    connect(h);
    ui().navigate(note("a.md"));
    ui().navigate({ kind: "note", path: "a.md", anchor: "Mål" });
    expect(h.paths()).toEqual(["/ nav", "/n/a main"]);
  });

  test("a phone: sidebar → note → Back is the sidebar, Back again leaves", () => {
    const h = fakeHistory();
    connect(h);
    ui().navigate(note("a.md"));
    expect(ui().pane).toBe("main");
    ui().back(); // the page's back arrow
    expect(h.calls.at(-1)).toBe("back");
    expect(ui().pane).toBe("nav");
    expect(h.at()).toBe(0);
    // Nothing of ours below: Back shows the sidebar in place, the
    // browser's own Back then leaves.
    ui().back();
    expect(h.calls.at(-1)).toBe("replace / nav 0");
    expect(h.at()).toBe(0);
  });

  test("Back and Forward apply screen and pane without pushing", () => {
    const h = fakeHistory();
    connect(h);
    ui().navigate(note("a.md"));
    ui().navigate(note("b.md"));
    const before = h.calls.length;
    h.back();
    expect(ui().route).toEqual(note("a.md"));
    expect(ui().pane).toBe("main");
    h.forward();
    expect(ui().route).toEqual(note("b.md"));
    h.back();
    h.back();
    expect(ui().route).toEqual({ kind: "home" });
    expect(ui().pane).toBe("nav");
    // Only the test's own Back presses: applying an entry pushes nothing.
    expect(h.calls.slice(before)).toEqual(["back", "back", "back"]);
  });

  test("a navigation made while Back is applied does not push (no echo)", () => {
    const h = fakeHistory();
    connect(h);
    ui().navigate(note("a.md"));
    const off = useUI.subscribe((s) => {
      if (s.route.kind === "home") s.navigate(note("z.md"));
    });
    h.back();
    off();
    expect(h.paths()).toEqual(["/ nav", "/n/a main"]);
    expect(h.calls.filter((c) => c.startsWith("push"))).toEqual(["push /n/a main 1"]);
  });

  test("a moved note replaces its entry: Back skips the old path", () => {
    const h = fakeHistory();
    connect(h);
    ui().navigate(note("a.md"));
    ui().navigate(note("old.md"));
    ui().moved("old.md", "new.md");
    expect(ui().route).toEqual(note("new.md"));
    expect(h.paths()).toEqual(["/ nav", "/n/a main", "/n/new main"]);
    h.back();
    expect(ui().route).toEqual(note("a.md"));
  });

  test("navigate with replace swaps the entry", () => {
    const h = fakeHistory();
    connect(h);
    ui().navigate(note("a.md"));
    ui().navigate({ kind: "home" }, { replace: true });
    expect(h.paths()).toEqual(["/ nav", "/ main"]);
  });

  test("the sidebar in place (a rename in the tree) keeps the entry", () => {
    const h = fakeHistory();
    connect(h);
    ui().navigate(note("a.md"));
    expect(showNav()).toBe(true);
    expect(ui().pane).toBe("nav");
    expect(ui().route).toEqual(note("a.md"));
    expect(h.paths()).toEqual(["/ nav", "/n/a nav"]);
  });

  test("an entry that names no screen leaves the screen alone", () => {
    const h = fakeHistory();
    connect(h);
    ui().navigate(note("a.md"));
    h.entries.splice(0, 1, null);
    h.back();
    expect(ui().route).toEqual(note("a.md"));
  });
});

describe("without history (the desktop app)", () => {
  test("navigate and back only change the store", () => {
    expect(showNav()).toBe(false);
    ui().navigate(note("a.md"));
    expect(ui().pane).toBe("main");
    ui().back();
    expect(ui().pane).toBe("nav");
    expect(ui().route).toEqual(note("a.md"));
    ui().moved("a.md", "b.md");
    expect(ui().route).toEqual(note("b.md"));
  });

  test("a disconnected history hears nothing more", () => {
    const h = fakeHistory();
    connect(h);
    disconnect!();
    disconnect = null;
    ui().navigate(note("a.md"));
    expect(h.calls).toEqual(["replace / nav 0"]);
  });
});
