import type { NoteInfo, Properties, Tree, ViewInfo, ViewSpec } from "@nota/client";
import { toast } from "@nota/ui/sonner";
import { Columns3, LayoutList, MoveRight, SquareKanban } from "lucide-react";
import { fail } from "../actions.ts";
import { ask } from "../plugins/prompt.ts";
import { keys, noteWritten } from "../queries.ts";
import type { CommandContext, Registry } from "../registry.ts";
import { isBoard } from "./layout.ts";

// ⌘K for boards: New board…, Show as board / Show as list on the open
// view, and Move to column… for the open note when it is a card on the
// board opened last. Registered from builtins/index.tsx. The grouping and
// the move itself load with the board chunk, on use.

const FROM = "Boards";

/** The board opened last (BoardPage records it), for Move to column…. */
let lastBoard: string | null = null;
export const rememberBoard = (id: string) => {
  lastBoard = id;
};

/** The saved view on screen, from the cached list of views. */
function openView(ctx: CommandContext): ViewInfo | undefined {
  const r = ctx.route;
  if (r.kind !== "list" || r.list.type !== "view") return undefined;
  const id = r.list.id;
  return ctx.queryClient.getQueryData<ViewInfo[]>(keys.views)?.find((v) => v.id === id);
}

/** The last board and its cached notes, when the open note is one of its cards. */
function cardOnLastBoard(ctx: CommandContext): { view: ViewInfo; notes: NoteInfo[] } | null {
  if (!ctx.notePath || !lastBoard) return null;
  const view = ctx.queryClient
    .getQueryData<ViewInfo[]>(keys.views)
    ?.find((v) => v.id === lastBoard && isBoard(v));
  const notes = ctx.queryClient.getQueryData<NoteInfo[]>(keys.list({ view: lastBoard }));
  return view && notes?.some((n) => n.path === ctx.notePath) ? { view, notes } : null;
}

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

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

async function treeNotes(ctx: CommandContext): Promise<NoteInfo[]> {
  const tree = await ctx.queryClient.ensureQueryData<Tree>({
    queryKey: keys.tree,
    queryFn: () => ctx.client.tree(),
  });
  return tree.notes;
}

/** Asks for the key a board's columns come from. */
async function askGroupBy(ctx: CommandContext): Promise<string | null> {
  const { keys: found } = propertyStats(await treeNotes(ctx));
  if (!found.length) {
    const typed = await ask(
      { kind: "input", placeholder: "Group by which property? e.g. status" },
      FROM,
    );
    return typed?.trim() || null;
  }
  return ask(
    {
      kind: "pick",
      placeholder: "Group by…",
      items: found.map((k) => ({ value: k.key, label: k.key, detail: plural(k.n, "note") })),
    },
    FROM,
  );
}

/** "key=value" → a where clause; null when it is not one. */
export function parseWhere(text: string): Properties | null {
  const at = text.indexOf("=");
  if (at <= 0) return null;
  const key = text.slice(0, at).trim();
  const value = text.slice(at + 1).trim();
  return key && value ? { [key]: value } : null;
}

const NO_FILTER = "\u0000all";
const TYPE_FILTER = "\u0000typed";

/** Which notes a new board holds: every note, a view's notes, or key=value. */
async function askFilter(
  ctx: CommandContext,
  groupBy: string,
): Promise<Pick<ViewSpec, "where" | "tag" | "folder" | "sort"> | null> {
  const views = (
    await ctx.queryClient.ensureQueryData<ViewInfo[]>({
      queryKey: keys.views,
      queryFn: () => ctx.client.views(),
    })
  ).filter((v) => v.where || v.tag || v.folder);
  const { pairs } = propertyStats(await treeNotes(ctx));
  const picked = await ask(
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
  const typed = await ask({ kind: "input", placeholder: "key=value, e.g. type=plan" }, FROM);
  if (typed === null) return null;
  const where = parseWhere(typed);
  if (!where) {
    toast("Type the filter as key=value, e.g. type=plan");
    return null;
  }
  return { where };
}

/** Puts a written view into the cached list of views and refetches it. */
function viewWritten(ctx: CommandContext, view: ViewInfo) {
  ctx.queryClient.setQueryData<ViewInfo[]>(keys.views, (vs) =>
    vs?.some((v) => v.id === view.id) ? vs.map((v) => (v.id === view.id ? view : v)) : vs,
  );
  void ctx.queryClient.invalidateQueries({ queryKey: keys.views });
}

async function newBoard(ctx: CommandContext) {
  const name = (await ask({ kind: "input", placeholder: "Board name, e.g. Plans" }, FROM))?.trim();
  if (!name) return;
  const groupBy = await askGroupBy(ctx);
  if (!groupBy) return;
  const filter = await askFilter(ctx, groupBy);
  if (!filter) return;
  try {
    const view = await ctx.client.createView!({
      name,
      ...filter,
      sort: filter.sort ?? "updated desc",
      layout: "board",
      groupBy,
    });
    await ctx.queryClient.invalidateQueries({ queryKey: keys.views });
    ctx.navigate({ kind: "list", list: { type: "view", id: view.id, name: view.name } });
  } catch (e) {
    fail("Couldn't create the board", e);
  }
}

async function setLayout(ctx: CommandContext, view: ViewInfo, layout: "board" | "list") {
  const groupBy = layout === "board" && !view.groupBy ? await askGroupBy(ctx) : undefined;
  if (groupBy === null) return;
  try {
    viewWritten(ctx, await ctx.client.setViewLayout!(view.id, layout, groupBy));
  } catch (e) {
    fail(
      layout === "board" ? "Couldn't show the view as a board" : "Couldn't show the view as a list",
      e,
    );
  }
}

async function moveToColumn(ctx: CommandContext) {
  const on = cardOnLastBoard(ctx);
  if (!on) return;
  const [{ groupBoard }, { moveCard }] = await Promise.all([
    import("./group.ts"),
    import("./move.ts"),
  ]);
  const board = groupBoard(on.view, on.notes);
  if (board.readOnly) {
    toast(`${on.view.name} is read-only: a note lists several values under ${on.view.groupBy}`);
    return;
  }
  const note = on.notes.find((n) => n.path === ctx.notePath)!;
  const from = board.columns.find((c) => c.notes.includes(note));
  const targets = board.columns.filter((c) => c.droppable && c !== from);
  const picked = await ask(
    {
      kind: "pick",
      placeholder: `Move “${note.title}” to…`,
      items: targets.map((c, i) => ({
        value: String(i),
        label: c.label,
        detail: plural(c.notes.length, "card"),
      })),
    },
    on.view.name,
  );
  const to = picked === null ? undefined : targets[Number(picked)];
  if (!to || to.kind === "other") return;
  const result = await moveCard(
    {
      client: ctx.client,
      queryClient: ctx.queryClient,
      listKey: keys.list({ view: on.view.id }),
      noteWritten: (n) => noteWritten(ctx.queryClient, n),
      toast: (message, opts) =>
        opts?.error
          ? toast.error(message, { description: opts.description })
          : toast(message, { description: opts?.description }),
    },
    note,
    on.view.groupBy!,
    { kind: to.kind, value: to.value },
  );
  if (result === "moved") {
    toast(`Moved to ${to.label}`);
    void ctx.queryClient.invalidateQueries({ queryKey: keys.note(note.path) });
  }
}

/** Registers the board commands; returns the disposer. */
export function registerBoardCommands(r: Registry): () => void {
  const off = [
    r.register("command", {
      id: "board.new",
      title: "New board…",
      group: "View",
      keywords: ["board", "kanban", "columns", "view", "status", "tavla"],
      icon: SquareKanban,
      when: (ctx) => !!ctx.client.createView,
      run: (ctx) => newBoard(ctx),
    }),
    r.register("command", {
      id: "board.show",
      title: "Show as board",
      group: "View",
      keywords: ["board", "kanban", "columns", "layout", "tavla"],
      icon: Columns3,
      when: (ctx) => {
        const v = openView(ctx);
        return !!v && !isBoard(v) && !!ctx.client.setViewLayout;
      },
      run: (ctx) => setLayout(ctx, openView(ctx)!, "board"),
    }),
    r.register("command", {
      id: "board.list",
      title: "Show as list",
      group: "View",
      keywords: ["list", "rows", "layout", "lista"],
      icon: LayoutList,
      when: (ctx) => {
        const v = openView(ctx);
        return !!v && isBoard(v) && !!ctx.client.setViewLayout;
      },
      run: (ctx) => setLayout(ctx, openView(ctx)!, "list"),
    }),
    r.register("command", {
      id: "board.moveTo",
      title: "Move to column…",
      group: "Notes",
      keywords: ["board", "status", "column", "card", "kanban", "flytta"],
      icon: MoveRight,
      when: (ctx) => cardOnLastBoard(ctx) !== null,
      run: (ctx) => moveToColumn(ctx),
    }),
  ];
  return () => off.forEach((f) => f());
}
