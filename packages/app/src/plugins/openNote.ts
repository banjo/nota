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
}

let current: OpenNote | null = null;

/** Called by NoteEditor; returns the detach. */
export function attachOpenNote(handle: OpenNote): () => void {
  current = handle;
  return () => {
    if (current === handle) current = null;
  };
}

/** The editor's handle when `path` is the note open in it. */
export function openNote(path: string): OpenNote | null {
  return current && current.path === path ? current : null;
}
