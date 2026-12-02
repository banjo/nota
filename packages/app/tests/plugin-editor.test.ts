import type { PluginInfo, PluginPermission } from "@nota/client";
import { describe, expect, test, vi } from "vite-plus/test";
import { createMemoryClient } from "../../../scripts/perf/app/memory-client.ts";
import { createPluginApi } from "../src/plugins/api.ts";
import { activeNote, attachOpenNote } from "../src/plugins/openNote.ts";
import { fakeEditor } from "./pluginEditor.ts";

// AC12: nota.editor acts on the note open in the editor, through the
// handle NoteEditor attaches (the undo step itself is tested in
// packages/editor/tests/text.test.ts), and rejects with NoEditor
// outside a note and in Reading mode.

const plugin = (permissions: PluginPermission[]): PluginInfo => ({
  id: "p",
  name: "P",
  apiVersion: 1,
  main: "main.js",
  permissions,
  contributes: { themes: [] },
  hash: "a".repeat(64),
  dir: ".nota/plugins/p",
});

function api() {
  return createPluginApi({
    client: createMemoryClient([]),
    open: vi.fn(),
    toast: vi.fn(),
    prompt: vi.fn(async () => null),
    activeNote,
  });
}

const RW = plugin(["notes:read", "notes:write"]);
const CALL = { active: false };

describe("plugin editor API", () => {
  test("selection, insert and replaceSelection act on the open note", async () => {
    const ed = fakeEditor("Notes/A.md", "Hello world");
    ed.state.from = 6;
    ed.state.to = 11;
    const off = attachOpenNote(ed);
    const call = api();
    await expect(call(RW, "editor.selection", [], CALL)).resolves.toEqual({
      path: "Notes/A.md",
      text: "world",
      from: 6,
      to: 11,
    });
    await call(RW, "editor.replaceSelection", ["there"], CALL);
    expect(ed.state.doc).toBe("Hello there");
    await call(RW, "editor.insert", ["!"], CALL);
    expect(ed.state.doc).toBe("Hello there!");
    off();
  });

  test("outside a note, and in Reading mode, they reject with NoEditor", async () => {
    const call = api();
    for (const m of ["editor.selection", "editor.insert", "editor.replaceSelection"])
      await expect(call(RW, m, m === "editor.selection" ? [] : ["x"], CALL)).rejects.toMatchObject({
        code: "NoEditor",
      });
    const off = attachOpenNote(fakeEditor("Notes/A.md", "Hi", "reading"));
    await expect(call(RW, "editor.insert", ["x"], CALL)).rejects.toMatchObject({
      code: "NoEditor",
      message: "the note is in Reading mode",
    });
    off();
    expect(activeNote()).toBeNull();
  });

  test("edits need notes:write, the selection notes:read", async () => {
    const off = attachOpenNote(fakeEditor());
    const call = api();
    await expect(call(plugin(["notes:read"]), "editor.insert", ["x"], CALL)).rejects.toMatchObject({
      code: "PermissionDenied",
    });
    await expect(call(plugin([]), "editor.selection", [], CALL)).rejects.toMatchObject({
      code: "PermissionDenied",
    });
    await expect(call(RW, "editor.insert", [42], CALL)).rejects.toMatchObject({
      code: "InvalidArgument",
    });
    off();
  });
});
