import type { CreateInput, NotesClient, Properties, ViewInfo } from "@nota/client";
import type { QueryClient } from "@tanstack/react-query";
import { createNoteIn } from "../actions.ts";
import { useUI } from "../state.ts";

// "+" in a board column: a new note that lands in that column. The folder
// is picked with ⌘K's "New note in folder…" step (mode "noteIn"), which
// reads the pending request here for its suggestion and what to create.

/** What the noteIn step does for a board, instead of a plain new note. */
export interface NoteInRequest {
  /** Suggested first: the view's folder, else the inbox. */
  folder: string;
  reason: string;
  /** The step's group heading. */
  heading: string;
  create: (client: NotesClient, qc: QueryClient, folder: string) => Promise<unknown>;
}

let pending: NoteInRequest | null = null;

/** The request the open noteIn step serves, if a board opened it. */
export const noteInRequest = (): NoteInRequest | null => pending;

/** Opens ⌘K's folder step for `req`. */
export function openNoteIn(req: NoteInRequest) {
  pending = req;
  useUI.getState().openPalette("noteIn");
}

// The step closed or turned into another one: the request is over.
useUI.subscribe((s) => {
  if (pending && (!s.palette.open || s.palette.mode !== "noteIn")) pending = null;
});

/** A board column, as far as a new card needs it. */
export interface CardColumn {
  kind: "none" | "value" | "other";
  value: string;
  label: string;
}

/**
 * The frontmatter a new card in `column` gets: the view's `where` values,
 * the column's value under `group_by` (none for No status), and the
 * view's tag, so the note matches the view and lands in that column.
 */
export function cardInput(
  view: Pick<ViewInfo, "where" | "tag" | "groupBy">,
  column: Pick<CardColumn, "kind" | "value">,
): Pick<CreateInput, "properties" | "tags"> {
  const properties: Properties = {};
  for (const [k, v] of Object.entries(view.where ?? {})) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") properties[k] = v;
  }
  if (view.groupBy) {
    if (column.kind === "value") properties[view.groupBy] = column.value;
    else delete properties[view.groupBy];
  }
  const out: Pick<CreateInput, "properties" | "tags"> = {};
  if (Object.keys(properties).length) out.properties = properties;
  if (view.tag) out.tags = [view.tag];
  return out;
}

/** "+" on a column: pick the folder (the view's, else the inbox, first), then create and open. */
export function newCard(view: ViewInfo, column: CardColumn, inbox: string) {
  const input = cardInput(view, column);
  openNoteIn({
    folder: view.folder || inbox,
    reason: view.folder ? "The view's folder" : "Inbox",
    heading: `New note in ${column.label}`,
    create: (client, qc, folder) => createNoteIn(client, qc, folder, input),
  });
}
