import type { Note, NoteInfo, NotesClient, ViewInfo } from "@nota/client";
import type { QueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import {
  type ComponentType,
  createContext,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
  useContext,
} from "react";
import type { Route } from "../state.ts";
import type { CardColumn } from "./newCard.ts";

// What the lazy board chunk gets from the main chunk, handed over as one
// object (board/index.tsx builds it). The chunk imports nothing at run
// time from the app's own modules: when a lazy chunk does, Rolldown moves
// the modules it shares with the entry (React Query, tailwind-merge, the
// queries…) out of the entry into an extra up-front chunk, which costs
// ~2 kB gzip on every page load. Type imports are free.

/** The app's dropdown menu (packages/ui), already in the main chunk. */
export interface BoardMenu {
  Root: ComponentType<{
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    modal?: boolean;
    children?: ReactNode;
  }>;
  Trigger: ComponentType<
    HTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement>; children?: ReactNode }
  >;
  Content: ComponentType<
    HTMLAttributes<HTMLDivElement> & {
      align?: "start" | "center" | "end";
      side?: "top" | "right" | "bottom" | "left";
      onCloseAutoFocus?: (e: Event) => void;
      children?: ReactNode;
    }
  >;
  Item: ComponentType<
    Omit<HTMLAttributes<HTMLDivElement>, "onSelect"> & {
      onSelect?: (e: Event) => void;
      disabled?: boolean;
    }
  >;
  Label: ComponentType<HTMLAttributes<HTMLDivElement>>;
}

export interface BoardKit {
  client: NotesClient;
  queryClient: QueryClient;
  /** The view's notes (the list query, shared with the list page). */
  useNotes: (viewId: string) => { data?: NoteInfo[] };
  /** The list query's key, for optimistic moves. */
  listKey: (viewId: string) => readonly unknown[];
  navigate: (route: Route) => void;
  relativeTime: (iso: string | undefined) => string;
  TopBar: ComponentType<{ crumbs: { label: string }[]; right?: ReactNode }>;
  ViewNotice: ComponentType<{ view: Pick<ViewInfo, "file" | "warnings"> }>;
  /** Records a written note (cache + the base of its next checked write). */
  noteWritten: (note: Note) => void;
  /** A quiet message, or an error one with a description. */
  toast: (message: string, opts?: { description?: string; error?: boolean }) => void;
  icons: { Plus: LucideIcon; Move: LucideIcon; Left: LucideIcon; Right: LucideIcon };
  /** For a card's "Move to…" menu. */
  Menu: BoardMenu;
  /** "+" on a column: pick a folder in ⌘K, create the note for that column, open it. */
  newCard: (view: ViewInfo, column: CardColumn) => void;
}

export const KitContext = createContext<BoardKit | null>(null);

export function useKit(): BoardKit {
  const kit = useContext(KitContext);
  if (!kit) throw new Error("useKit outside <Board>");
  return kit;
}

/** `cn` without tailwind-merge: the board's classes never conflict. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}
