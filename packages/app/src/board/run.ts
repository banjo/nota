import type { Note, NoteInfo, Properties, Tree, ViewInfo, ViewSpec } from "@nota/client";
import type { QueryClient } from "@tanstack/react-query";
import type { Prompt } from "../plugins/api.ts";
import type { keys as Keys } from "../queries.ts";
import type { CommandContext } from "../registry.ts";
import { groupBoard } from "./group.ts";
import { moveCard } from "./move.ts";

// What the board commands (commands.ts) do, loaded on first use. Like the
// board chunk, it takes the app's helpers as `deps` instead of importing
// them, so it moves nothing out of the entry chunk (kit.ts says why).

export interface RunDeps {
  ask: (p: Prompt, from: string) => Promise<string | null>;
  toast: (message: string, opts?: { description?: string; error?: boolean }) => void;
  fail: (action: string, e: unknown) => void;
  keys: typeof Keys;
  noteWritten: (qc: QueryClient, note: Note) => void;
}

const FROM = "Boards";

/** Keys that are not something a board groups by. */
const NOT_GROUPS = new Set(["tags", "aliases", "created", "updated", "pinned", "title", "icon"]);

const scalar = (v: unknown): v is string | number | boolean =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean";

/** Frontmatter keys with scalar values, most used first, and the common key=value pairs. */
export function propertyStats(notes: readonly Pick<NoteInfo, "properties">[]) {
  const keyCount = new Map<string, number>();
  const pairCount = new Map<string, { key: string; value: string | number | boolean; n: number }>();
  for (const n of notes)
    for (const [k, v] of Object.entries(n.properties ?? {})) {
      if (NOT_GROUPS.has(k) || !scalar(v)) continue;
      keyCount.set(k, (keyCount.get(k) ?? 0) + 1);
      const id = `${k}=${String(v)}`;
      const p = pairCount.get(id) ?? { key: k, value: v, n: 0 };
      p.n++;
      pairCount.set(id, p);
    }
  const byCount = <T extends { n: number }>(a: T, b: T) => b.n - a.n;
  return {
    keys: [...keyCount]
      .map(([key, n]) => ({ key, n }))
      .sort((a, b) => byCount(a, b) || (a.key < b.key ? -1 : 1)),
    pairs: [...pairCount.values()].sort(byCount),
  };
}

/** "key=value" → a where clause; null when it is not one. */
export function parseWhere(text: string): Properties | null {
  const at = text.indexOf("=");
  if (at <= 0) return null;
  const key = text.slice(0, at).trim();
  const value = text.slice(at + 1).trim();
  return key && value ? { [key]: value } : null;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

async function treeNotes(ctx: CommandContext, d: RunDeps): Promise<NoteInfo[]> {
  const tree = await ctx.queryClient.ensureQueryData<Tree>({
    queryKey: d.keys.tree,
    queryFn: () => ctx.client.tree(),
  });
  return tree.notes;
}

/** Asks for the key a board's columns come from. */
async function askGroupBy(ctx: CommandContext, d: RunDeps): Promise<string | null> {
  const { keys: found } = propertyStats(await treeNotes(ctx, d));
  if (!found.length) {
    const typed = await d.ask(
      { kind: "input", placeholder: "Group by which property? e.g. status" },
      FROM,
    );
    return typed?.trim() || null;
  }
  return d.ask(
    {
      kind: "pick",
      placeholder: "Group by…",
      items: found.map((k) => ({ value: k.key, label: k.key, detail: plural(k.n, "note") })),
    },
    FROM,
  );
}

const NO_FILTER = "\u0000all";
const TYPE_FILTER = "\u0000typed";

/** Which notes a new board holds: a common key=value, a view's notes, a typed key=value, or every note. */
async function askFilter(
  ctx: CommandContext,
  d: RunDeps,
  groupBy: string,
): Promise<Pick<ViewSpec, "where" | "tag" | "folder" | "sort"> | null> {
  const views = (
    await ctx.queryClient.ensureQueryData<ViewInfo[]>({
      queryKey: d.keys.views,
      queryFn: () => ctx.client.views(),
    })
  ).filter((v) => v.where || v.tag || v.folder);
  const { pairs } = propertyStats(await treeNotes(ctx, d));
  const picked = await d.ask(
    {
      kind: "pick",
      placeholder: "Which notes are cards?",
      items: [
        ...pairs
          .filter((p) => p.key !== groupBy)
          .slice(0, 6)
          .map((p) => ({
            value: `pair:${p.key}=${String(p.value)}`,
            label: `${p.key} = ${String(p.value)}`,
            detail: plural(p.n, "note"),
          })),
        ...views.map((v) => ({
          value: `view:${v.id}`,
          label: `Notes in ${v.name}`,
          detail: "View",
        })),
        { value: TYPE_FILTER, label: "Type key=value…" },
        { value: NO_FILTER, label: "Every note", detail: "No filter" },
      ],
    },
    FROM,
  );
  if (picked === null) return null;
  if (picked === NO_FILTER) return {};
  if (picked.startsWith("view:")) {
    const v = views.find((x) => `view:${x.id}` === picked)!;
    return { where: v.where, tag: v.tag, folder: v.folder, sort: v.sort };
  }
  if (picked.startsWith("pair:")) {
    const p = pairs.find((x) => `pair:${x.key}=${String(x.value)}` === picked)!;
    return { where: { [p.key]: p.value } };
  }
  const typed = await d.ask({ kind: "input", placeholder: "key=value, e.g. type=plan" }, FROM);
  if (typed === null) return null;
  const where = parseWhere(typed);
  if (!where) {
    d.toast("Type the filter as key=value, e.g. type=plan");
    return null;
  }
  return { where };
}

/** ⌘K "New board…": name → group-by key → which notes; writes the view and opens it. */
export async function newBoard(ctx: CommandContext, d: RunDeps) {
  const name = (
    await d.ask({ kind: "input", placeholder: "Board name, e.g. Plans" }, FROM)
  )?.trim();
  if (!name) return;
  const groupBy = await askGroupBy(ctx, d);
  if (!groupBy) return;
  const filter = await askFilter(ctx, d, groupBy);
  if (!filter) return;
  try {
    const view = await ctx.client.createView!({
      name,
      ...filter,
      sort: filter.sort ?? "updated desc",
      layout: "board",
      groupBy,
    });
    await ctx.queryClient.invalidateQueries({ queryKey: d.keys.views });
    ctx.navigate({ kind: "list", list: { type: "view", id: view.id, name: view.name } });
  } catch (e) {
    d.fail("Couldn't create the board", e);
  }
}

/** ⌘K "Show as board" / "Show as list" on the open view (a board without a key asks for one). */
export async function setLayout(
  ctx: CommandContext,
  d: RunDeps,
  view: ViewInfo,
  layout: "board" | "list",
) {
  const groupBy = layout === "board" && !view.groupBy ? await askGroupBy(ctx, d) : undefined;
  if (groupBy === null) return;
  try {
    const next = await ctx.client.setViewLayout!(view.id, layout, groupBy);
    ctx.queryClient.setQueryData<ViewInfo[]>(d.keys.views, (vs) =>
      vs?.map((v) => (v.id === next.id ? next : v)),
    );
    void ctx.queryClient.invalidateQueries({ queryKey: d.keys.views });
  } catch (e) {
    d.fail(
      layout === "board" ? "Couldn't show the view as a board" : "Couldn't show the view as a list",
      e,
    );
  }
}

/** ⌘K "Move to column…" for the open note, a card on `view` (its cached `notes`). */
export async function moveToColumn(
  ctx: CommandContext,
  d: RunDeps,
  view: ViewInfo,
  notes: NoteInfo[],
) {
  const board = groupBoard(view, notes);
  if (board.readOnly) {
    d.toast(`${view.name} is read-only: a note lists several values under ${view.groupBy}`);
    return;
  }
  const note = notes.find((n) => n.path === ctx.notePath);
  if (!note) return;
  const from = board.columns.find((c) => c.notes.includes(note));
  const targets = board.columns.filter((c) => c.droppable && c !== from);
  const picked = await d.ask(
    {
      kind: "pick",
      placeholder: `Move “${note.title}” to…`,
      items: targets.map((c, i) => ({
        value: String(i),
        label: c.label,
        detail: plural(c.notes.length, "card"),
      })),
    },
    view.name,
  );
  const to = picked === null ? undefined : targets[Number(picked)];
  if (!to || to.kind === "other") return;
  const result = await moveCard(
    {
      client: ctx.client,
      queryClient: ctx.queryClient,
      listKey: d.keys.list({ view: view.id }),
      noteWritten: (n) => d.noteWritten(ctx.queryClient, n),
      toast: d.toast,
    },
    note,
    view.groupBy!,
    { kind: to.kind, value: to.value },
  );
  if (result === "moved") {
    d.toast(`Moved to ${to.label}`);
    void ctx.queryClient.invalidateQueries({ queryKey: d.keys.note(note.path) });
  }
}
