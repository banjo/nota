import type { Tree, ViewInfo } from "@nota/client";
import { toast } from "@nota/ui/sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@nota/ui/dropdown-menu";
import { ArrowRightLeft, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo } from "react";
import { TopBar } from "../components/TopBar.tsx";
import { useClient } from "../context.ts";
import { relativeTime } from "../lib/format.ts";
import { keys, noteWritten, useList } from "../queries.ts";
import { useUI } from "../state.ts";
import { rememberBoard } from "./commands.ts";
import type { BoardKit } from "./kit.ts";
import { newCard } from "./newCard.ts";
import { ViewNotice } from "./notice.tsx";

// The board's entry in the main chunk: what the list page needs to hand a
// board view over, and the kit (kit.ts) the lazy chunk gets everything
// from. Board.tsx, the grouping and dnd-kit load as their own chunk the
// first time a board opens.

export { isBoard } from "./layout.ts";
export { ViewNotice } from "./notice.tsx";

const loadBoard = () => import("./Board.tsx");
const LazyBoard = lazy(() => loadBoard().then((m) => ({ default: m.Board })));

const useNotes = (id: string) => useList({ view: id });

/** A view shown as a board, once its chunk is in. */
export function BoardPage(props: { view: ViewInfo; title: string }) {
  const client = useClient();
  const queryClient = useQueryClient();
  const navigate = useUI((s) => s.navigate);
  // ⌘K "Move to column…" works on the cards of the board opened last.
  const id = props.view.id;
  useEffect(() => rememberBoard(id), [id]);
  const kit = useMemo<BoardKit>(
    () => ({
      client,
      queryClient,
      useNotes,
      listKey: (id) => keys.list({ view: id }),
      navigate,
      relativeTime,
      TopBar,
      ViewNotice,
      noteWritten: (note) => noteWritten(queryClient, note),
      toast: (message, opts) =>
        opts?.error
          ? toast.error(message, { description: opts.description })
          : toast(message, { description: opts?.description }),
      icons: { Plus, Move: ArrowRightLeft, Left: ChevronLeft, Right: ChevronRight },
      Menu: {
        Root: DropdownMenu,
        Trigger: DropdownMenuTrigger,
        Content: DropdownMenuContent,
        Item: DropdownMenuItem,
        Label: DropdownMenuLabel,
      },
      newCard: (view, column) =>
        newCard(view, column, queryClient.getQueryData<Tree>(keys.tree)?.inbox ?? "Inbox"),
    }),
    [client, queryClient, navigate],
  );
  return (
    <Suspense fallback={<div className="h-full bg-background" />}>
      <LazyBoard {...props} kit={kit} />
    </Suspense>
  );
}
