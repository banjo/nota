import type { Base, Note, NoteInfo, NotesClient, PropertyPatch } from "@nota/client";
import type { QueryClient } from "@tanstack/react-query";
import { foldValue, groupValues } from "./group.ts";

// Moving a card: one checked frontmatter patch of the view's group_by key,
// shown at once in the list cache and taken back when the write fails.

/** Where a card goes: No status (the key is removed) or a value column. */
export interface MoveTarget {
  kind: "none" | "value";
  value: string;
}

export interface MoveDeps {
  client: Pick<NotesClient, "get" | "patch">;
  queryClient: QueryClient;
  /** The board's list query (the view's notes). */
  listKey: readonly unknown[];
  noteWritten: (note: Note) => void;
  toast: (message: string, opts?: { description?: string; error?: boolean }) => void;
}

export type MoveResult = "moved" | "conflict" | "error";

/** The message a move that lost a race shows. */
export const CONFLICT_MESSAGE = "Changed elsewhere, try again";

/** The frontmatter edit that puts a note in `to`. */
export function movePatch(groupBy: string, to: MoveTarget): PropertyPatch {
  return to.kind === "none" ? { unset: [groupBy] } : { set: { [groupBy]: to.value } };
}

/** The note as it will be after the move, for the optimistic list. */
export function moved(note: NoteInfo, groupBy: string, to: MoveTarget): NoteInfo {
  const { [groupBy]: _, ...rest } = note.properties;
  return { ...note, properties: to.kind === "none" ? rest : { ...rest, [groupBy]: to.value } };
}

const shownValue = (n: Pick<NoteInfo, "properties">, key: string) =>
  groupValues(n.properties ?? {}, key)
    .values.map(foldValue)
    .join("\n");

/** Replaces the list entry at `path` (other entries stay as they are now). */
function putEntry(qc: QueryClient, key: readonly unknown[], path: string, next: NoteInfo) {
  qc.setQueryData<NoteInfo[]>(key, (list) => list?.map((n) => (n.path === path ? next : n)));
}

/** A written note as a list entry: what lists carry, no content. */
function info(n: Note, prev: NoteInfo): NoteInfo {
  return {
    ...prev,
    properties: n.properties,
    tags: n.tags,
    updated: n.updated,
    modified: n.modified,
    size: n.size,
  };
}

/**
 * Moves `note` to `to` on a board grouped by `groupBy`. The card moves in
 * the list cache at once; then the note is read for its base, and the
 * patch is checked against it. When the note no longer has the value the
 * board showed, or the patch finds it changed since, nothing is written,
 * the card goes back and a toast says so. Other frontmatter lines and
 * the body are not touched (a patch edits one line).
 */
export async function moveCard(
  deps: MoveDeps,
  note: NoteInfo,
  groupBy: string,
  to: MoveTarget,
): Promise<MoveResult> {
  const { client, queryClient: qc, listKey } = deps;
  await qc.cancelQueries({ queryKey: listKey });
  putEntry(qc, listKey, note.path, moved(note, groupBy, to));
  const rollback = () => putEntry(qc, listKey, note.path, note);
  try {
    const cur = await client.get(note.path);
    let result: Awaited<ReturnType<NotesClient["patch"]>> | null = null;
    if (shownValue(cur, groupBy) === shownValue(note, groupBy)) {
      const base: Base = { version: cur.version, hash: cur.hash };
      result = await client.patch(note.path, movePatch(groupBy, to), base);
    }
    if (!result || result.conflict) {
      rollback();
      deps.toast(CONFLICT_MESSAGE);
      void qc.invalidateQueries({ queryKey: listKey });
      return "conflict";
    }
    deps.noteWritten(result.note);
    putEntry(qc, listKey, note.path, info(result.note, moved(note, groupBy, to)));
    void qc.invalidateQueries({ queryKey: listKey });
    return "moved";
  } catch (e) {
    rollback();
    deps.toast("Couldn't move the card", {
      error: true,
      description: e instanceof Error ? e.message : String(e),
    });
    void qc.invalidateQueries({ queryKey: listKey });
    return "error";
  }
}
