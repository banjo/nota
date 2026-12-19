import { toViewInfo, type NoteInfo, type RawViewInfo } from "@nota/client";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { groupBoard, isBoard } from "../src/board/group.ts";

// The same cases as views.GroupBoard (internal/views/board_test.go).
const cases = JSON.parse(
  readFileSync(new URL("../../../internal/views/testdata/board.json", import.meta.url), "utf8"),
) as {
  why: string;
  view: Omit<RawViewInfo, "id" | "name" | "file" | "count">;
  notes: { path: string; properties: Record<string, unknown> }[];
  want: {
    columns: { kind: string; value: string; label: string; notes: string[]; droppable: boolean }[];
    hidden: number;
    readOnly: boolean;
  };
}[];

function note(path: string, properties: Record<string, unknown>): NoteInfo {
  return { path, folder: "", title: path, tags: [], properties, modified: "", size: 0 };
}

describe("groupBoard", () => {
  test("has cases", () => expect(cases.length).toBeGreaterThan(5));
  for (const c of cases) {
    test(c.why, () => {
      const view = toViewInfo({ id: "v", name: "V", file: "", count: 0, ...c.view });
      const got = groupBoard(
        view,
        c.notes.map((n) => note(n.path, n.properties)),
      );
      expect({
        columns: got.columns.map((col) => ({ ...col, notes: col.notes.map((n) => n.path) })),
        hidden: got.hidden,
        readOnly: got.readOnly,
      }).toEqual(c.want);
    });
  }

  test("keeps the note objects", () => {
    const n = note("a.md", { status: "x" });
    expect(groupBoard({ groupBy: "status" }, [n]).columns[1]!.notes[0]).toBe(n);
  });
});

describe("isBoard", () => {
  test("needs layout board and a group_by key", () => {
    expect(isBoard({ layout: "board", groupBy: "status" })).toBe(true);
    expect(isBoard({ layout: "board" })).toBe(false);
    expect(isBoard({ layout: "list", groupBy: "status" })).toBe(false);
    expect(isBoard({})).toBe(false);
  });
});
