import type { NoteInfo, ViewInfo } from "@nota/client";
import type { HTMLAttributes, Ref } from "react";
import { cx as cn, useKit } from "./kit.ts";

/** What a card shows when the view has no `card` key (views.DefaultCard). */
export const DEFAULT_CARD = ["parent", "progress", "tags", "updated"];

/** One note on a board: its title, then the view's `card` items in order. */
export function Card({
  note,
  view,
  dragging,
  overlay,
  cardRef,
  handle,
}: {
  note: NoteInfo;
  view: Pick<ViewInfo, "card">;
  /** The card is being dragged: this is the place it left. */
  dragging?: boolean;
  /** The copy under the pointer while dragging. */
  overlay?: boolean;
  cardRef?: Ref<HTMLDivElement>;
  /** Drag listeners and attributes (Board.tsx). */
  handle?: HTMLAttributes<HTMLDivElement>;
}) {
  const { navigate } = useKit();
  const open = () => navigate({ kind: "note", path: note.path });
  const items = (view.card?.length ? view.card : DEFAULT_CARD).map((item) => (
    <CardItem key={item} item={item} note={note} />
  ));
  return (
    <div
      ref={cardRef}
      role="button"
      tabIndex={0}
      aria-roledescription="card"
      data-card={note.path}
      {...handle}
      onClick={open}
      onKeyDown={(e) => {
        // Enter opens, unless it is putting a dragged card down.
        if (e.key === "Enter" && !dragging && !e.defaultPrevented) {
          e.preventDefault();
          open();
        }
        handle?.onKeyDown?.(e);
      }}
      className={cn(
        "group/card relative cursor-default touch-manipulation rounded-lg bg-surface px-3 pt-2.5 pb-2.5 text-left shadow-card outline-none select-none",
        "transition-[box-shadow,opacity] duration-150 ease-out",
        "hover:shadow-[0_0_0_1px_var(--hairline),0_2px_8px_rgba(0,0,0,0.06)] focus-visible:shadow-[0_0_0_1px_var(--ink),0_0_0_4px_var(--ink-soft)]",
        dragging && "opacity-40",
        overlay &&
          "cursor-grabbing shadow-[0_0_0_1px_var(--hairline),0_10px_28px_rgba(0,0,0,0.14)] dark:shadow-[0_0_0_1px_var(--hairline),0_10px_28px_rgba(0,0,0,0.45)]",
      )}
    >
      <div className="line-clamp-3 text-[13.5px] leading-[1.35] font-medium text-foreground [overflow-wrap:anywhere]">
        {note.title}
      </div>
      <div className="mt-1.5 flex min-w-0 items-center gap-2.5 text-small text-faint empty:hidden">
        {items}
      </div>
    </div>
  );
}

/** One `card` item; nothing when the note has nothing for it. */
function CardItem({ item, note }: { item: string; note: NoteInfo }) {
  const { navigate, relativeTime } = useKit();
  switch (item) {
    case "parent": {
      const p = note.parent;
      if (!p) return null;
      return (
        <button
          type="button"
          title={`Open ${p.title}`}
          // A click on the chip opens the parent, not the card, and never
          // starts a drag.
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            navigate({ kind: "note", path: p.path });
          }}
          className="max-w-[50%] shrink-0 truncate rounded-xs bg-chip px-1.5 py-px text-micro text-chip-foreground outline-none hover:text-foreground focus-visible:shadow-[0_0_0_1px_var(--ink)]"
        >
          {p.title}
        </button>
      );
    }
    case "progress": {
      const t = note.tasks;
      const total = t ? t.open + t.done : 0;
      if (!t || total === 0) return null;
      return (
        <span
          className="inline-flex shrink-0 items-center gap-1 tabular-nums"
          title={`${t.done} of ${total} done`}
        >
          <Ring done={t.done} total={total} />
          {t.done}/{total}
        </span>
      );
    }
    case "tags":
      return note.tags.length ? (
        <span className="min-w-0 truncate text-muted-foreground">
          {note.tags.map((t) => `#${t}`).join(" ")}
        </span>
      ) : null;
    case "updated":
    case "created": {
      const at = item === "updated" ? (note.updated ?? note.modified) : note.created;
      return at ? (
        <span className="ml-auto shrink-0" title={item === "updated" ? "Updated" : "Created"}>
          {relativeTime(at)}
        </span>
      ) : null;
    }
    default: {
      const v = note.properties[item];
      const text = propertyText(v);
      return text ? (
        <span className="min-w-0 truncate">
          {item}: <span className="text-muted-foreground">{text}</span>
        </span>
      ) : null;
    }
  }
}

function propertyText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map(propertyText).filter(Boolean).join(", ");
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

/** A small progress ring in the ink colour: done of total. */
function Ring({ done, total }: { done: number; total: number }) {
  const r = 5;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 14 14" className="size-3 -rotate-90" aria-hidden>
      <circle cx="7" cy="7" r={r} fill="none" stroke="var(--hairline)" strokeWidth="2" />
      <circle
        cx="7"
        cy="7"
        r={r}
        fill="none"
        stroke="var(--ink)"
        strokeWidth="2"
        strokeDasharray={`${(done / total) * c} ${c}`}
        strokeLinecap={done > 0 && done < total ? "round" : "butt"}
      />
    </svg>
  );
}
