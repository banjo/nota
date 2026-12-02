import { history, undo, redo } from "@codemirror/commands";
import {
  EditorSelection,
  EditorState,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { describe, expect, test } from "vite-plus/test";
import {
  extensions,
  modeExtensions,
  selectionText,
  textEdit,
  type EditorMode,
} from "../src/index.ts";
import { modeCompartment } from "../src/mode.ts";

// Plugin edits (docs/plugins.md, editor API): insert and replaceSelection
// are one change each, and one undo step, in Live and Source mode.

// Live mode holds the body below the title; Source mode the whole body.
const DOCS: Record<Exclude<EditorMode, "reading">, string> = {
  live: "Some text here.\n- [ ] a task",
  source: "# Title\nSome text here.\n- [ ] a task",
};

function editor(mode: EditorMode, doc: string, from: number, to = from) {
  let state = EditorState.create({
    doc,
    selection: EditorSelection.range(from, to),
    extensions: [history(), extensions, modeCompartment.of(modeExtensions(mode, {}))],
  });
  const target = {
    get state() {
      return state;
    },
    dispatch: (tr: Transaction) => {
      state = tr.state;
    },
  };
  return {
    target,
    apply: (spec: TransactionSpec) => (state = state.update(spec).state),
    // Typing right before and after, which history would otherwise group.
    type: (text: string) =>
      (state = state.update({
        changes: { from: state.selection.main.head, insert: text },
        selection: { anchor: state.selection.main.head + text.length },
        userEvent: "input.type",
      }).state),
  };
}

describe("plugin text edits", () => {
  for (const mode of ["live", "source"] as const) {
    const doc = DOCS[mode];
    const at = doc.indexOf("text");

    test(`${mode}: selection is the selected text`, () => {
      const e = editor(mode, doc, at, at + 4);
      expect(selectionText(e.target.state)).toEqual({ text: "text", from: at, to: at + 4 });
      expect(selectionText(editor(mode, doc, 3).target.state).text).toBe("");
    });

    test(`${mode}: insert goes after the selection, one undo step`, () => {
      const e = editor(mode, doc, at, at + 4);
      e.apply(textEdit(e.target.state, " (added)", false));
      const s = e.target.state.doc.toString();
      expect(s).toBe(doc.replace("text", "text (added)"));
      expect(e.target.state.selection.main.head).toBe(at + 4 + " (added)".length);
      expect(undo(e.target)).toBe(true);
      expect(e.target.state.doc.toString()).toBe(doc);
      expect(redo(e.target)).toBe(true);
      expect(e.target.state.doc.toString()).toBe(s);
    });

    test(`${mode}: replaceSelection replaces it, one undo step between typing`, () => {
      const e = editor(mode, doc, at, at + 4);
      e.apply(textEdit(e.target.state, "words", true));
      e.type("!");
      expect(e.target.state.doc.toString()).toBe(doc.replace("text", "words!"));
      // The typing is undone first, then the plugin's edit as a whole.
      undo(e.target);
      expect(e.target.state.doc.toString()).toBe(doc.replace("text", "words"));
      undo(e.target);
      expect(e.target.state.doc.toString()).toBe(doc);
    });

    test(`${mode}: a cursor inserts at the cursor`, () => {
      const e = editor(mode, doc, doc.length);
      e.apply(textEdit(e.target.state, "\nmore", true));
      expect(e.target.state.doc.toString()).toBe(`${doc}\nmore`);
      undo(e.target);
      expect(e.target.state.doc.toString()).toBe(doc);
    });
  }
});
