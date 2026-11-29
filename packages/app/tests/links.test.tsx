import type { NoteInfo, Tree } from "@nota/client";
import { QueryClient } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { connectHistory, isPlainClick } from "../src/lib/history.ts";
import { keys } from "../src/queries.ts";
import { useUI } from "../src/state.ts";
import { fakeHistory } from "./fakeHistory.ts";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock("@nota/ui/sonner", () => ({ toast }));

const { openWikilinkInTab } = await import("../src/actions.ts");
const { Row } = await import("../src/components/Row.tsx");
const { wikilinkNewTab } = await import("@nota/editor");

// Tree rows and wikilinks are links on the web: a plain click stays in
// the app, a modified one goes to the browser (a new tab).

let off: (() => void) | null = null;
afterEach(() => {
  off?.();
  off = null;
});

const click = (over: Partial<Parameters<typeof isPlainClick>[0]> = {}) => ({
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...over,
});

describe("which clicks the app keeps", () => {
  test("a plain click is the app's; modifiers and other buttons the browser's", () => {
    expect(isPlainClick(click())).toBe(true);
    expect(isPlainClick(click({ metaKey: true }))).toBe(false);
    expect(isPlainClick(click({ ctrlKey: true }))).toBe(false);
    expect(isPlainClick(click({ shiftKey: true }))).toBe(false);
    expect(isPlainClick(click({ altKey: true }))).toBe(false);
    expect(isPlainClick(click({ button: 1 }))).toBe(false);
  });

  test("a wikilink asks for a new tab on ⌘/Ctrl or the middle button, not on its source line", () => {
    expect(wikilinkNewTab(click(), false)).toBe(false);
    expect(wikilinkNewTab(click({ metaKey: true }), false)).toBe(true);
    expect(wikilinkNewTab(click({ ctrlKey: true }), false)).toBe(true);
    expect(wikilinkNewTab(click({ button: 1 }), false)).toBe(true);
    // On the line being edited ⌘-click is how a link opens at all.
    expect(wikilinkNewTab(click({ metaKey: true }), true)).toBe(false);
  });
});

describe("rows", () => {
  test("with an href a row is a link, without one a button", () => {
    const a = renderToStaticMarkup(<Row label="Plan" href="/app/n/Plan" />);
    expect(a).toMatch(/^<a href="\/app\/n\/Plan" draggable="false"/);
    const b = renderToStaticMarkup(<Row label="Plan" />);
    expect(b).toMatch(/^<button type="button"/);
  });
});

describe("a wikilink in a new tab", () => {
  const tree = {
    notes: [{ path: "Projekt/Möte v1.2.md", title: "Möte v1.2", folder: "Projekt" } as NoteInfo],
    folders: [],
  } as unknown as Tree;

  test("opens the note's URL when there is history and the note exists", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.tree, tree);
    off = connectHistory(fakeHistory(), useUI);
    const open = vi.fn();
    expect(openWikilinkInTab(qc, "Möte v1.2", "Inbox/a.md", open)).toBe(true);
    expect(open).toHaveBeenCalledWith("/app/n/Projekt/M%C3%B6te%20v1.2");
  });

  test("stays in the app without history (desktop) or for a note not yet made", () => {
    const qc = new QueryClient();
    qc.setQueryData(keys.tree, tree);
    const open = vi.fn();
    expect(openWikilinkInTab(qc, "Möte v1.2", undefined, open)).toBe(false);
    off = connectHistory(fakeHistory(), useUI);
    expect(openWikilinkInTab(qc, "Nowhere", undefined, open)).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});
