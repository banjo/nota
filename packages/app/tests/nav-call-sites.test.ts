import type { NotesClient } from "@nota/client";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { connectHistory } from "../src/lib/history.ts";
import { useUI } from "../src/state.ts";
import { fakeHistory } from "./fakeHistory.ts";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }));
vi.mock("@nota/ui/sonner", () => ({ toast }));

const { deleteNote, moveNote, renameNote, restoreFromTrash } = await import("../src/actions.ts");
const { startRename } = await import("../src/components/Rename.tsx");

// Renames, moves and deletes replace the entry of the note on screen, so
// Back never lands on a path that is gone (AC5).

let off: (() => void) | null = null;
const ui = () => useUI.getState();

function setup() {
  const h = fakeHistory();
  off = connectHistory(h, useUI);
  ui().navigate({ kind: "inbox" });
  ui().navigate({ kind: "note", path: "Projekt/Plan.md" });
  return h;
}

beforeEach(() => {
  vi.clearAllMocks();
  useUI.setState({ route: { kind: "home" }, pane: "nav" });
});
afterEach(() => {
  off?.();
  off = null;
});

describe("history after changes to the open note", () => {
  test("a rename replaces the entry; Back goes to the screen before", async () => {
    const h = setup();
    const client = {
      kind: "web",
      get: vi.fn(async () => ({
        path: "Projekt/Plan.md",
        body: "# Plan\n",
        version: 1,
        hash: "h",
      })),
      save: vi.fn(async (_p: string, body: string) => ({
        note: { path: "Projekt/Plan.md", body, version: 2, hash: "h2" },
      })),
      rename: vi.fn(async () => ({ from: "Projekt/Plan.md", path: "Projekt/Mål v2.md" })),
    } as unknown as NotesClient;
    await renameNote(client, new QueryClient(), "Projekt/Plan.md", "Mål v2");
    expect(ui().route).toEqual({ kind: "note", path: "Projekt/Mål v2.md" });
    expect(h.paths()).toEqual(["/ nav", "/inbox main", "/n/Projekt/M%C3%A5l%20v2 main"]);
    h.back();
    expect(ui().route).toEqual({ kind: "inbox" });
  });

  test("a move replaces the entry", async () => {
    const h = setup();
    const client = {
      kind: "web",
      move: vi.fn(async () => ({ from: "Projekt/Plan.md", path: "Arkiv/Plan.md" })),
    } as unknown as NotesClient;
    await moveNote(client, new QueryClient(), "Projekt/Plan.md", "Arkiv", { quiet: true });
    expect(h.paths()).toEqual(["/ nav", "/inbox main", "/n/Arkiv/Plan main"]);
  });

  test("deleting the open note replaces it with home; Undo puts it back in place", async () => {
    const h = setup();
    const client = {
      kind: "web",
      remove: vi.fn(async () => "t1"),
      restoreTrash: vi.fn(async () => "Projekt/Plan.md"),
    } as unknown as NotesClient;
    await deleteNote(client, new QueryClient(), "Projekt/Plan.md");
    expect(h.paths()).toEqual(["/ nav", "/inbox main", "/ main"]);
    await restoreFromTrash(client, new QueryClient(), "t1", { reopen: true, quiet: true });
    expect(h.paths()).toEqual(["/ nav", "/inbox main", "/n/Projekt/Plan main"]);
  });

  test("a rename on a phone shows the tree in the same entry", () => {
    const h = setup();
    expect(ui().pane).toBe("main");
    startRename({ kind: "note", path: "Projekt/Plan.md" });
    expect(ui().pane).toBe("nav");
    expect(ui().route).toEqual({ kind: "note", path: "Projekt/Plan.md" });
    expect(h.paths()).toEqual(["/ nav", "/inbox main", "/n/Projekt/Plan nav"]);
  });
});
