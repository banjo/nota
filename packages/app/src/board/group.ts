import type { NoteInfo, ViewInfo } from "@nota/client";

// Groups a board view's notes into columns (docs/hooks.md#boards). Pure;
// internal/views/board.go (views.GroupBoard, used by `nota board`) is the
// same function, and both are tested against
// internal/views/testdata/board.json.

/** The layout value that shows a view as a board. */
export const LAYOUT_BOARD = "board";

/** The reserved value of the No status column (`hidden: [none]` hides it). */
export const NONE_VALUE = "none";

/** No status (notes without the key), one value, or the values without a column. */
export type BoardColumnKind = "none" | "value" | "other";

export interface GroupedColumn {
  kind: BoardColumnKind;
  /** The column's value (configured, or as its first note has it); "" for none and other. */
  value: string;
  /** The configured label, else the value, "No status" or "Other". */
  label: string;
  /** The column's notes, in the order they were given (the view's sort). */
  notes: NoteInfo[];
  /** Whether a card can be moved here: not Other, and not on a read-only board. */
  droppable: boolean;
}

export interface GroupedBoard {
  columns: GroupedColumn[];
  /** Notes left out because one of their values is in `hidden`. */
  hidden: number;
  /**
   * True when a note holds a list under `groupBy` (e.g. `tags`): moving a
   * card would rewrite the whole list, so the board takes no moves.
   */
  readOnly: boolean;
}

/** The view keys groupBoard reads. */
export type BoardView = Pick<ViewInfo, "groupBy" | "columns" | "hidden">;

/** Whether a view is shown as a board (it has `layout: board` and a key). */
export function isBoard(view: Pick<ViewInfo, "layout" | "groupBy">): boolean {
  return view.layout === LAYOUT_BOARD && !!view.groupBy;
}

/** How values compare: trimmed, NFC, ignoring case. */
export function foldValue(s: string): string {
  return s.trim().normalize("NFC").toLowerCase();
}

function scalar(x: unknown): string | undefined {
  if (typeof x === "string") return x;
  if (typeof x === "number" && Number.isFinite(x)) return String(x);
  if (typeof x === "boolean") return String(x);
  return undefined;
}

/**
 * A note's values under `key`: trimmed, NFC, empty ones left out (no value
 * at all = No status). `list` is true for a YAML list.
 */
export function groupValues(
  properties: Record<string, unknown>,
  key: string,
): { values: string[]; list: boolean } {
  const values: string[] = [];
  const add = (x: unknown) => {
    const s = scalar(x)?.trim().normalize("NFC");
    if (s) values.push(s);
  };
  const v = Object.hasOwn(properties, key) ? properties[key] : undefined;
  if (Array.isArray(v)) {
    v.forEach(add);
    return { values, list: true };
  }
  add(v);
  return { values, list: false };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Groups `notes` (already in the view's sort order, which each column
 * keeps) by `view.groupBy`. Columns: No status first (unless `hidden`
 * holds "none"), then `view.columns` in order — every one that is not
 * hidden, empty or not —
 * or, without columns, the values found A–Z ignoring case; then Other, only
 * when columns are configured and some note's value has none. A list value
 * goes to its first value that has a column (its first value without
 * configured columns); a note with any hidden value is left out and counted
 * in `hidden`.
 */
export function groupBoard(view: BoardView, notes: readonly NoteInfo[]): GroupedBoard {
  const key = view.groupBy ?? "";
  const hidden = new Set((view.hidden ?? []).map(foldValue));
  const none: GroupedColumn = {
    kind: "none",
    value: "",
    label: "No status",
    notes: [],
    droppable: true,
  };
  const other: GroupedColumn = {
    kind: "other",
    value: "",
    label: "Other",
    notes: [],
    droppable: false,
  };
  const cols: GroupedColumn[] = [];
  const byKey = new Map<string, GroupedColumn>();
  for (const c of view.columns ?? []) {
    const value = c.value.trim().normalize("NFC");
    const k = foldValue(value);
    if (!k || k === NONE_VALUE || hidden.has(k) || byKey.has(k)) continue;
    const col: GroupedColumn = {
      kind: "value",
      value,
      label: c.label || value,
      notes: [],
      droppable: true,
    };
    byKey.set(k, col);
    cols.push(col);
  }
  const configured = cols.length > 0;
  let hiddenCount = 0;
  let readOnly = false;
  for (const note of notes) {
    const { values, list } = groupValues(note.properties ?? {}, key);
    if (list) readOnly = true;
    if (values.length === 0) {
      if (hidden.has(NONE_VALUE)) hiddenCount++;
      else none.notes.push(note);
      continue;
    }
    if (values.some((v) => hidden.has(foldValue(v)))) {
      hiddenCount++;
      continue;
    }
    if (configured) {
      const into = values.map((v) => byKey.get(foldValue(v))).find((c) => c !== undefined);
      (into ?? other).notes.push(note);
      continue;
    }
    const first = values[0]!;
    const k = foldValue(first);
    let col = byKey.get(k);
    if (!col) {
      col = { kind: "value", value: first, label: first, notes: [], droppable: true };
      byKey.set(k, col);
      cols.push(col);
    }
    col.notes.push(note);
  }
  if (!configured)
    cols.sort((a, b) => cmp(foldValue(a.value), foldValue(b.value)) || cmp(a.value, b.value));
  const columns = [...(hidden.has(NONE_VALUE) ? [] : [none]), ...cols];
  if (configured && other.notes.length > 0) columns.push(other);
  for (const c of columns) c.droppable = c.kind !== "other" && !readOnly;
  return { columns, hidden: hiddenCount, readOnly };
}
