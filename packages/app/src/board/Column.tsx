import type { ViewInfo } from "@nota/client";
import { type ReactNode, useState } from "react";
import type { GroupedColumn } from "./group.ts";
import { cx as cn } from "./kit.ts";

/** Cards past this many wait behind "Show all" (no virtualisation in v1). */
export const COLUMN_CAP = 200;

/**
 * One board column: its label and count, then its cards in the view's
 * sort. `renderCard` draws each card (plain, or draggable on a board
 * that takes moves); `header` adds controls after the count.
 */
export function Column({
  column,
  view,
  renderCard,
  header,
  over,
  dimmed,
  bodyRef,
}: {
  column: GroupedColumn;
  view: Pick<ViewInfo, "id">;
  renderCard: (note: GroupedColumn["notes"][number]) => ReactNode;
  header?: ReactNode;
  /** A dragged card is over this column, and may land here. */
  over?: boolean;
  /** A card is being dragged and cannot land here. */
  dimmed?: boolean;
  bodyRef?: (el: HTMLElement | null) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? column.notes : column.notes.slice(0, COLUMN_CAP);
  const labelId = `board-${view.id}-${column.kind}-${column.value}`;
  return (
    <section
      aria-labelledby={labelId}
      data-column={column.kind === "value" ? column.value : column.kind}
      className={cn(
        "flex w-[272px] shrink-0 flex-col transition-opacity duration-150 ease-out max-[720px]:w-[85vw] max-[720px]:snap-start",
        dimmed && "opacity-55",
      )}
    >
      <header className="flex h-8 items-center gap-2 pr-1 pl-2">
        <h2
          id={labelId}
          className={cn(
            "min-w-0 truncate text-ui font-medium",
            column.kind === "value" ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {column.label}
        </h2>
        <span
          className="text-small text-faint tabular-nums"
          aria-label={`${column.notes.length} notes`}
        >
          {column.notes.length}
        </span>
        <div className="ml-auto flex items-center">{header}</div>
      </header>
      <div
        ref={bodyRef}
        className={cn(
          "flex min-h-[88px] flex-1 flex-col gap-2 rounded-xl bg-sidebar p-1.5 transition-[background-color,box-shadow] duration-150 ease-out",
          over && "bg-ink-soft shadow-[inset_0_0_0_1px_var(--ink)]",
        )}
      >
        {shown.map(renderCard)}
        {!all && column.notes.length > COLUMN_CAP ? (
          <button
            type="button"
            onClick={() => setAll(true)}
            className="rounded-md px-2 py-1.5 text-small text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:bg-hover"
          >
            Show all {column.notes.length}
          </button>
        ) : null}
      </div>
    </section>
  );
}
