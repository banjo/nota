import { describe, expect, test } from "vite-plus/test";
import { createHistoryAdapter, type HistoryWindow, pageOf, readPath } from "./router.ts";

/** A window with a session history in memory, enough for the adapter. */
function fakeWindow(url: string, state: unknown = null) {
  const stack: { url: string; state: unknown }[] = [{ url, state }];
  let at = 0;
  const pops = new Set<() => void>();
  const win: HistoryWindow & { stack: typeof stack; go: (d: number) => void } = {
    stack,
    location: {
      get pathname() {
        return new URL(stack[at]!.url, "https://nota.test").pathname;
      },
    },
    history: {
      get state() {
        return stack[at]!.state;
      },
      pushState(s: unknown, _: string, u?: string | URL | null) {
        stack.splice(at + 1);
        stack.push({ url: String(u), state: s });
        at++;
      },
      replaceState(s: unknown, _: string, u?: string | URL | null) {
        stack[at] = { url: String(u), state: s };
      },
      back() {
        win.go(-1);
      },
    } as HistoryWindow["history"],
    go(d: number) {
      at += d;
      for (const p of pops) p();
    },
    addEventListener: ((type: string, l: () => void) => {
      if (type === "popstate") pops.add(l);
    }) as Window["addEventListener"],
    removeEventListener: ((type: string, l: () => void) => {
      if (type === "popstate") pops.delete(l);
    }) as Window["removeEventListener"],
  };
  return win;
}

describe("the web app's pages", () => {
  test("account pages are their own, everything else is the app", () => {
    expect(pageOf(readPath("/app/signup"))).toBe("signup");
    expect(pageOf(readPath("/app/connect"))).toBe("connect");
    expect(pageOf(readPath("/app/devices"))).toBe("devices");
    expect(pageOf(readPath("/app"))).toBe("app");
    expect(pageOf(readPath("/app/"))).toBe("app");
    expect(pageOf(readPath("/app/n/Plan"))).toBe("app");
  });
});

describe("the history adapter", () => {
  test("a deep link names its screen; a note shows the page, not the sidebar", () => {
    const h = createHistoryAdapter(fakeWindow("/app/n/Projekt/M%C3%B6te%20v1.2"));
    expect(h.read()).toEqual({
      route: { kind: "note", path: "Projekt/Möte v1.2.md" },
      pane: "main",
      index: 0,
    });
  });

  test("a bare /app/ from outside, /signup and unknown paths name no screen", () => {
    expect(createHistoryAdapter(fakeWindow("/app/")).read()).toBeNull();
    expect(createHistoryAdapter(fakeWindow("/app")).read()).toBeNull();
    expect(createHistoryAdapter(fakeWindow("/app/signup?invite=x")).read()).toBeNull();
    expect(createHistoryAdapter(fakeWindow("/app/n/../x")).read()).toBeNull();
  });

  test("an entry of ours keeps its pane and place, also on / (a reload)", () => {
    const h = createHistoryAdapter(fakeWindow("/app/", { nota: 1, pane: "nav", index: 3 }));
    expect(h.read()).toEqual({ route: { kind: "home" }, pane: "nav", index: 3 });
  });

  test("push and replace write the URL and the entry's state, with no query", () => {
    const win = fakeWindow("/app/signup?invite=abc");
    const h = createHistoryAdapter(win);
    h.replace({ route: { kind: "inbox" }, pane: "nav", index: 0 });
    h.push({ route: { kind: "note", path: "C# 100% ?.md" }, pane: "main", index: 1 });
    expect(win.stack).toEqual([
      { url: "/app/inbox", state: { nota: 1, pane: "nav", index: 0 } },
      { url: "/app/n/C%23%20100%25%20%3F", state: { nota: 1, pane: "main", index: 1 } },
    ]);
    expect(h.read()?.route).toEqual({ kind: "note", path: "C# 100% ?.md" });
  });

  test("Back is heard with the entry it lands on, until unsubscribed", () => {
    const win = fakeWindow("/app/inbox", { nota: 1, pane: "nav", index: 0 });
    const h = createHistoryAdapter(win);
    h.push({ route: { kind: "trash" }, pane: "main", index: 1 });
    const heard: unknown[] = [];
    const off = h.subscribe((e) => heard.push(e));
    h.back();
    expect(heard).toEqual([{ route: { kind: "inbox" }, pane: "nav", index: 0 }]);
    off();
    win.go(1);
    expect(heard).toHaveLength(1);
  });
});
