import { type EditorView, type PreviewHandlers, imageSpecs, previewKind } from "@nota/editor";
import { htmlEmbeds } from "../lib/htmlTrust.ts";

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

const htmlOf = (path: string | undefined) =>
  current && path !== undefined && current.path === path
    ? htmlEmbeds(current.view.state.doc.toString())
    : [];

/** Whether the note open at `path` embeds an HTML file. */
export const hasNoteHtml = (path: string | undefined): boolean => htmlOf(path).length > 0;

/**
 * Opens an HTML file the note at `path` embeds full screen: `at` (the one
 * under the cursor) when it is one, else the first. False when there is none.
 */
export async function openNoteHtml(
  path: string | undefined,
  at?: { src: string; wiki: boolean } | null,
): Promise<boolean> {
  const h = current?.handlers;
  const pick = at && previewKind(at.src) === "html" ? at : htmlOf(path)[0];
  if (!h?.fileInfo || !h.onHtmlFullScreen || !pick) return false;
  const file = await h.fileInfo(pick.src, pick.wiki);
  if (!file) return false;
  h.onHtmlFullScreen(file.path);
  return true;
}
