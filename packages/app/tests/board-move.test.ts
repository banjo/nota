import type { Note, NoteInfo, PropertyPatch, WriteResult } from "@nota/client";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test, vi } from "vite-plus/test";
import { CONFLICT_MESSAGE, moveCard, movePatch, type MoveDeps } from "../src/board/move.ts";

const KEY = ["list", { view: "plans" }] as const;

function info(path: string, properties: Record<string, unknown>): NoteInfo {
  return { path, folder: "", title: path, tags: [], properties, modified: "m0", size: 1 };
}

function full(n: NoteInfo, version = 3): Note {
  return {
    ...n,
    version,
    hash: `h${version}`,
    body: "Body\n",
    content: "",
    backlinks: [],
    links: [],
  };
}

/** A board's list in a real QueryClient, and a fake client around one note. */
function setup(server: NoteInfo, patch: (p: PropertyPatch) => Promise<WriteResult>) {
  const qc = new QueryClient();
  const shown = info("a.md", { status: "draft", type: "plan" });
  qc.setQueryData(KEY, [shown, info("b.md", { status: "done" })]);
  const toast = vi.fn();
  const noteWritten = vi.fn();
  const calls: { patch: PropertyPatch; base: unknown }[] = [];
  const deps: MoveDeps = {
    client: {
      get: vi.fn(async () => full(server)),
      patch: vi.fn(async (_path: string, p: PropertyPatch, base?: unknown) => {
        calls.push({ patch: p, base });
        return patch(p);
      }),
    },
    queryClient: qc,
    listKey: KEY,
    noteWritten,
    toast,
  };
  const status = () => qc.getQueryData<NoteInfo[]>(KEY)![0]!.properties.status;
  return { qc, deps, shown, toast, noteWritten, calls, status };
}

describe("movePatch", () => {
  test("a value column sets the key", () =>
    expect(movePatch("status", { kind: "value", value: "active" })).toEqual({
      set: { status: "active" },
    }));
  test("No status unsets it", () =>
    expect(movePatch("status", { kind: "none", value: "" })).toEqual({ unset: ["status"] }));
});

describe("moveCard", () => {
  test("moves the card at once, then keeps it after a checked write", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const s = setup(info("a.md", { status: "draft", type: "plan" }), async (p) => {
      await gate;
      return { conflict: false, note: full(info("a.md", { ...p.set, type: "plan" }), 4) };
    });
    const done = moveCard(s.deps, s.shown, "status", { kind: "value", value: "active" });
    await vi.waitFor(() => expect(s.calls.length).toBe(1));
    // Optimistic: the cache already has the new value while the write waits.
    expect(s.status()).toBe("active");
    release();
    await expect(done).resolves.toBe("moved");
    expect(s.status()).toBe("active");
    expect(s.calls[0]).toEqual({
      patch: { set: { status: "active" } },
      base: { version: 3, hash: "h3" },
    });
    expect(s.noteWritten).toHaveBeenCalledOnce();
    expect(s.toast).not.toHaveBeenCalled();
    // The other card and the rest of the note's properties are untouched.
    const list = s.qc.getQueryData<NoteInfo[]>(KEY)!;
    expect(list[0]!.properties).toEqual({ status: "active", type: "plan" });
    expect(list[1]!.properties).toEqual({ status: "done" });
  });

  test("a conflicting write rolls the card back with a toast", async () => {
    const s = setup(info("a.md", { status: "draft" }), async () => ({
      conflict: true,
      current: null,
    }));
    await expect(
      moveCard(s.deps, s.shown, "status", { kind: "value", value: "done" }),
    ).resolves.toBe("conflict");
    expect(s.status()).toBe("draft");
    expect(s.toast).toHaveBeenCalledWith(CONFLICT_MESSAGE);
  });

  test("a value changed elsewhere since the board showed it: no write, rollback", async () => {
    const s = setup(info("a.md", { status: "active" }), async () => {
      throw new Error("must not write");
    });
    await expect(
      moveCard(s.deps, s.shown, "status", { kind: "value", value: "done" }),
    ).resolves.toBe("conflict");
    expect(s.calls).toHaveLength(0);
    expect(s.status()).toBe("draft");
    expect(s.toast).toHaveBeenCalledWith(CONFLICT_MESSAGE);
  });

  test("values compare ignoring case, as the board groups them", async () => {
    const s = setup(info("a.md", { status: "Draft" }), async (p) => ({
      conflict: false,
      note: full(info("a.md", { ...p.set }), 4),
    }));
    await expect(
      moveCard(s.deps, s.shown, "status", { kind: "value", value: "done" }),
    ).resolves.toBe("moved");
  });

  test("an error rolls back and says why", async () => {
    const s = setup(info("a.md", { status: "draft" }), async () => {
      throw new Error("offline");
    });
    await expect(moveCard(s.deps, s.shown, "status", { kind: "none", value: "" })).resolves.toBe(
      "error",
    );
    expect(s.status()).toBe("draft");
    expect(s.toast).toHaveBeenCalledWith("Couldn't move the card", {
      error: true,
      description: "offline",
    });
  });

  test("No status removes the key in the cache", async () => {
    const s = setup(info("a.md", { status: "draft", type: "plan" }), async () => ({
      conflict: false,
      note: full(info("a.md", { type: "plan" }), 4),
    }));
    await moveCard(s.deps, s.shown, "status", { kind: "none", value: "" });
    expect(s.qc.getQueryData<NoteInfo[]>(KEY)![0]!.properties).toEqual({ type: "plan" });
    expect(s.calls[0]!.patch).toEqual({ unset: ["status"] });
  });
});
