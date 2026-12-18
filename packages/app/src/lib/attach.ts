import { attachFiles, type EditorView, type PreviewHandlers, toggleFileEmbed } from "@nota/editor";
import { fileLinkAt } from "./notes.ts";

// "Attach file…" and "Show attachment in folder" from outside the editor
// (⌘K, the note's "…" menu, the phone's sheet): the note on screen picks
// the files, or names the file under its cursor.

const ATTACH_EVENT = "nota:attach";
const CURSOR_FILE_EVENT = "nota:cursor-file";
const TOGGLE_EMBED_EVENT = "nota:toggle-embed";

type CursorFileDetail = { reply?: (file: { src: string; wiki: boolean } | null) => void };

/**
 * Opens a file picker for the note on screen; the picked files are saved
 * and linked at its cursor. Call it from a click or key press (a picker
 * needs a user gesture). False when no note editor is on screen.
 */
export function requestAttach(): boolean {
  const e = new CustomEvent(ATTACH_EVENT, { cancelable: true });
  document.dispatchEvent(e);
  return e.defaultPrevented;
}

/** Opens a picker for several files of any type; calls onPick with the files picked. */
export function pickFiles(onPick: (files: File[]) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.hidden = true;
  // In the page: iOS Safari only opens the picker of an input it holds.
  document.body.append(input);
  const done = () => input.remove();
  input.addEventListener(
    "change",
    () => {
      const files = [...(input.files ?? [])];
      done();
      if (files.length) onPick(files);
    },
    { once: true },
  );
  input.addEventListener("cancel", done, { once: true });
  input.click();
}

/**
 * Turns the file link or embed under the cursor of the note on screen
 * into the other (a preview card <-> a chip). False when there is none.
 */
export function requestToggleEmbed(): boolean {
  const e = new CustomEvent(TOGGLE_EMBED_EVENT, { cancelable: true });
  document.dispatchEvent(e);
  return e.defaultPrevented;
}

/** The file link or embed under the cursor of the note on screen, if any. */
export function cursorFile(): { src: string; wiki: boolean } | null {
  if (typeof document === "undefined") return null;
  let out: { src: string; wiki: boolean } | null = null;
  const detail: CursorFileDetail = { reply: (f) => (out = f) };
  document.dispatchEvent(new CustomEvent(CURSOR_FILE_EVENT, { detail }));
  return out;
}

/** Lets requestAttach and cursorFile reach this editor; returns the disposer. */
export function listenAttach(view: EditorView, handlers: PreviewHandlers): () => void {
  const onAttach = (e: Event) => {
    if (!handlers.onAttach) return;
    e.preventDefault();
    pickFiles((files) => {
      if (view.dom.isConnected) attachFiles(view, files, handlers);
    });
  };
  const onCursor = (e: Event) => {
    const { head } = view.state.selection.main;
    const line = view.state.doc.lineAt(head);
    (e as CustomEvent<CursorFileDetail>).detail.reply?.(fileLinkAt(line.text, head - line.from));
  };
  const onToggle = (e: Event) => {
    if (toggleFileEmbed(view)) e.preventDefault();
  };
  document.addEventListener(ATTACH_EVENT, onAttach);
  document.addEventListener(CURSOR_FILE_EVENT, onCursor);
  document.addEventListener(TOGGLE_EMBED_EVENT, onToggle);
  return () => {
    document.removeEventListener(ATTACH_EVENT, onAttach);
    document.removeEventListener(CURSOR_FILE_EVENT, onCursor);
    document.removeEventListener(TOGGLE_EMBED_EVENT, onToggle);
  };
}
