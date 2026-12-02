// The note open in the editor, as plugins may write it (docs/plugins.md).
//
// A write to the open note must go through the editor: NoteEditor saves
// one write at a time against the version it started from, so a save
// behind its back would make its next autosave report "This note
// changed somewhere else". NoteEditor attaches a handle while a note is
// open; the plugin API uses it for that note and NotesClient for others.

export interface OpenNote {
  path: string;
  /** Puts `body` in the editor and resolves once it is saved; rejects on a conflict. */
  write(body: string): Promise<void>;
  /** Saves pending edits now. */
  flush(): Promise<void>;
  /**
   * The editor's text API (nota.editor), null in Reading mode. Edits are
   * typing as far as the editor is concerned: they save themselves.
   */
  text(): {
    selection(): { text: string; from: number; to: number };
    /** One change, one undo step; after the selection or in place of it. */
    edit(text: string, replace: boolean): void;
  } | null;
}

let current: OpenNote | null = null;

/** Called by NoteEditor; returns the detach. */
export function attachOpenNote(handle: OpenNote): () => void {
  current = handle;
  return () => {
    if (current === handle) current = null;
  };
}

/** The note open in the editor, if any. */
export const activeNote = (): OpenNote | null => current;

/** The editor's handle when `path` is the note open in it. */
export function openNote(path: string): OpenNote | null {
  return current && current.path === path ? current : null;
}
