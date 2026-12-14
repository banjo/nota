import type { NoteInfo, Tree } from "@nota/client";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import {
  hubHasContents,
  hubRows,
  hubTree,
  isFolderNote,
  isViewFolderKey,
  viewFolderKey,
} from "../src/lib/folderNotes.ts";
import { collapsedFolders } from "../src/lib/locate.ts";

// The same cases as views.IsFolderNote (internal/views/expand_test.go).
const cases = JSON.parse(
  readFileSync(
    new URL("../../../internal/views/testdata/folder-notes.json", import.meta.url),
    "utf8",
  ),
) as { path: string; folderNote: boolean; why: string }[];

describe("isFolderNote", () => {
  test("follows the shared rules (folder-notes.json)", () => {
    expect(cases.length).toBeGreaterThan(10);
    for (const c of cases) expect([c.path, isFolderNote(c.path)]).toEqual([c.path, c.folderNote]);
  });
});

describe("viewFolderKey", () => {
  test("is per view and apart from the folder tree's keys", () => {
    expect(viewFolderKey("hubs", "Projects/Garden")).toBe("view:hubs:folder:Projects/Garden");
    expect(viewFolderKey("hubs", "A")).not.toBe(viewFolderKey("other", "A"));
    expect(isViewFolderKey("view:hubs:folder:A")).toBe(true);
    expect(isViewFolderKey("view:hubs")).toBe(false);
    expect(isViewFolderKey("folder:A")).toBe(false);
  });
  test("Collapse all folders closes them, keeps the view itself open", () => {
    expect(
      collapsedFolders({
        "section:views": true,
        "view:hubs": true,
        "view:hubs:folder:Projects/Garden": true,
        "view:hubs:folder:Projects/Garden/Plans": true,
        "folder:Projects": true,
      }),
    ).toEqual({ "section:views": true, "view:hubs": true });
  });
});

const note = (path: string): NoteInfo =>
  ({
    path,
    folder: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
    title: path.split("/").pop()!.replace(/\.md$/, ""),
    tags: [],
    properties: {},
    modified: "2026-12-01T00:00:00Z",
    size: 1,
  }) as unknown as NoteInfo;

const tree = (paths: string[], folders: string[]): Tree => ({
  inbox: "Inbox",
  cursor: 1,
  folders: folders.map((path) => ({ path, name: path.split("/").pop()!, notes: 0 })),
  notes: paths.map(note),
});

const t = tree(
  [
    "Projects/Garden/Garden.md",
    "Projects/Garden/Seeds.md",
    "Projects/Garden/Plans/Spring - plan.md",
    "Projects/Garden/Lessons/Soil.md",
    "Projects/Garden.md",
    "Projects/Other.md",
    "Lonely/Lonely.md",
    "Health/Massage card.md",
    "Health/Doctor.md",
  ],
  [
    "Projects",
    "Projects/Garden",
    "Projects/Garden/Plans",
    "Projects/Garden/Lessons",
    "Projects/Garden/Empty",
    "Lonely",
    "Health",
  ],
);

const label = (r: ReturnType<typeof hubRows>[number]) =>
  `${"  ".repeat(r.depth)}${r.kind === "folder" ? `${r.node.name}/${r.open ? " (open)" : ""}` : r.note.title}`;

describe("hubRows", () => {
  test("the folder as the tree shows it, without the folder note", () => {
    const hub = "Projects/Garden/Garden.md";
    const rows = hubRows(hubTree(t, hub), hub, (p) => p === "Projects/Garden/Plans");
    expect(rows.map(label)).toEqual([
      "Empty/",
      "Lessons/",
      "Plans/ (open)",
      "  Spring - plan",
      "Seeds",
    ]);
  });
  test("does not take the folder's siblings or notes with a similar prefix", () => {
    const part = hubTree(t, "Projects/Garden/Garden.md");
    expect(part.notes.map((n) => n.path)).not.toContain("Projects/Garden.md");
    expect(part.notes.map((n) => n.path)).not.toContain("Projects/Garden/Garden.md");
  });
  test("a chevron only for a folder note with something in its folder", () => {
    expect(hubHasContents(t, "Projects/Garden/Garden.md")).toBe(true);
    expect(hubHasContents(t, "Lonely/Lonely.md")).toBe(false);
    // Not a folder note: never unfolds Health.
    expect(hubHasContents(t, "Health/Massage card.md")).toBe(false);
    expect(hubRows(hubTree(t, "Lonely/Lonely.md"), "Lonely/Lonely.md", () => true)).toEqual([]);
  });
  test("a part that did not change is equal, so the query keeps it", () => {
    const a = hubTree(t, "Projects/Garden/Garden.md");
    const b = hubTree(
      { ...t, notes: [...t.notes, note("Elsewhere/New.md")] },
      "Projects/Garden/Garden.md",
    );
    expect(b).toEqual(a);
  });
});
