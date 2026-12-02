import { isolateHistory } from "@codemirror/commands";
import type { EditorState, TransactionSpec } from "@codemirror/state";

// Text edits from outside the keyboard (UI plugins, docs/plugins.md):
// each is one transaction that is its own undo step, never merged with
// the typing around it.

export interface EditorSelectionText {
  /** The selected text; empty for a cursor. */
  text: string;
  /** Offsets in the editor's text. */
  from: number;
  to: number;
}

/** The main selection and its text. */
export function selectionText(state: EditorState): EditorSelectionText {
  const r = state.selection.main;
  return { text: state.sliceDoc(r.from, r.to), from: r.from, to: r.to };
}

/**
 * Inserts `text` after the selection (`replace` false) or in place of it,
 * and puts the cursor after it: one change, one undo step.
 */
export function textEdit(state: EditorState, text: string, replace: boolean): TransactionSpec {
  const r = state.selection.main;
  const from = replace ? r.from : r.to;
  return {
    changes: { from, to: r.to, insert: text },
    selection: { anchor: from + text.length },
    userEvent: replace ? "input.replace" : "input.paste",
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
  };
}
