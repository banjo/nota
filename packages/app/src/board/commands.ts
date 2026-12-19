import type { NoteInfo, ViewInfo } from "@nota/client";
import { toast } from "@nota/ui/sonner";
import { Columns3, LayoutList, MoveRight, SquareKanban } from "lucide-react";
import { fail } from "../actions.ts";
import { ask } from "../plugins/prompt.ts";
import { keys, noteWritten } from "../queries.ts";
import type { CommandContext, Registry } from "../registry.ts";
import { isBoard } from "./layout.ts";
import type { RunDeps } from "./run.ts";

// ⌘K for boards: New board…, Show as board / Show as list on the open
// view, and Move to column… for the open note when it is a card on the
// board opened last. Registered from builtins/index.tsx. Only the
// registrations and their `when` live in the main chunk; what they do
// (run.ts, with the grouping and the move) loads on first use.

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

const deps: RunDeps = {
  ask,
  fail,
  keys,
  noteWritten,
  toast: (message, opts) =>
    opts?.error
      ? toast.error(message, { description: opts.description })
      : toast(message, { description: opts?.description }),
};
const load = () => import("./run.ts");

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
      run: async (ctx) => (await load()).newBoard(ctx, deps),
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
      run: async (ctx) => (await load()).setLayout(ctx, deps, openView(ctx)!, "board"),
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
      run: async (ctx) => (await load()).setLayout(ctx, deps, openView(ctx)!, "list"),
    }),
    r.register("command", {
      id: "board.moveTo",
      title: "Move to column…",
      group: "Notes",
      keywords: ["board", "status", "column", "card", "kanban", "flytta"],
      icon: MoveRight,
      when: (ctx) => cardOnLastBoard(ctx) !== null,
      run: async (ctx) => {
        const on = cardOnLastBoard(ctx);
        if (on) await (await load()).moveToColumn(ctx, deps, on.view, on.notes);
      },
    }),
  ];
  return () => off.forEach((f) => f());
}
