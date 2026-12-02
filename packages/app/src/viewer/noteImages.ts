import { type EditorView, type PreviewHandlers, imageSpecs } from "@nota/editor";

// The note open in the editor, for ⌘K: "Preview images in this note" needs
// to know whether it has images and where they are. Like plugins/openNote.ts
// NoteEditor attaches a handle while a note is open.

interface Handle {
  path: string;
  view: EditorView;
  handlers: PreviewHandlers;
}

let current: Handle | null = null;

/** Called by NoteEditor; returns the detach. */
export function attachNoteImages(
  path: string,
  view: EditorView,
  handlers: PreviewHandlers,
): () => void {
  const handle = { path, view, handlers };
  current = handle;
  return () => {
    if (current === handle) current = null;
  };
}

const imagesOf = (path: string | undefined) =>
  current && path !== undefined && current.path === path ? imageSpecs(current.view.state) : [];

/** Whether the note open at `path` has images (from its text, not from what is on screen). */
export const hasNoteImages = (path: string | undefined): boolean => imagesOf(path).length > 0;

/** Opens the viewer on the first image of the note open at `path`; false when there is none. */
export function previewNoteImages(path: string | undefined): boolean {
  const images = imagesOf(path);
  const first = images[0];
  if (!current || !first || !current.handlers.onImageOpen) return false;
  current.handlers.onImageOpen(first.src, first.wiki, {
    images: images.map(({ src, wiki, alt }) => ({ src, wiki, alt })),
    index: 0,
  });
  return true;
}
