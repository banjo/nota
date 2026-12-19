import type { NoteInfo, ViewInfo } from "@nota/client";
import {
  type Announcements,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { Card, type MoveMenu } from "./Card.tsx";
import { Column } from "./Column.tsx";
import { type GroupedColumn, groupBoard } from "./group.ts";
import { type BoardKit, cx, KitContext, useKit } from "./kit.ts";
import { moveCard } from "./move.ts";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const columnId = (c: Pick<GroupedColumn, "kind" | "value">) => `${c.kind}:${c.value}`;

/**
 * A saved view as a board (layout: board): a column per value of the
 * view's group_by key, the view's notes as cards in its sort. Cards move
 * between columns by drag (pointer, or Space then the arrow keys), which
 * writes the key (move.ts). Loaded as its own chunk (board/index.tsx),
 * which hands it `kit`.
 */
export function Board({ view, title, kit }: { view: ViewInfo; title: string; kit: BoardKit }) {
  return (
    <KitContext value={kit}>
      <BoardView view={view} title={title} kit={kit} />
    </KitContext>
  );
}

/**
 * Mouse and pen drag cards; touch scrolls the board (columns snap on a
 * phone) and moves cards with the card's "Move to…" menu instead.
 */
class NoTouchPointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent: e }: { nativeEvent: PointerEvent }) =>
        e.pointerType !== "touch" && e.isPrimary && e.button === 0,
    },
  ];
}

/** Pointer: the column under it. Keyboard (no pointer): the one the card overlaps most. */
const collisions: CollisionDetection = (args) => {
  const hits = args.pointerCoordinates ? pointerWithin(args) : [];
  return hits.length ? hits : rectIntersection(args);
};

/** Left and right jump a card a whole column (columns that take it only). */
const columnKeys: KeyboardCoordinateGetter = (event, { context }) => {
  const { collisionRect, droppableRects, droppableContainers } = context;
  if (!collisionRect || (event.code !== "ArrowRight" && event.code !== "ArrowLeft")) return;
  event.preventDefault();
  const rects = droppableContainers
    .getEnabled()
    .map((c) => droppableRects.get(c.id))
    .filter((r) => r !== undefined)
    .sort((a, b) => a.left - b.left);
  const mid = collisionRect.left + collisionRect.width / 2;
  const to =
    event.code === "ArrowRight"
      ? rects.find((r) => r.left > mid)
      : rects.reverse().find((r) => r.left + r.width < mid);
  if (!to) return;
  return { x: to.left + (to.width - collisionRect.width) / 2, y: to.top + 6 };
};

function BoardView({ view, title, kit }: { view: ViewInfo; title: string; kit: BoardKit }) {
  const notes = kit.useNotes(view.id);
  const board = useMemo(() => groupBoard(view, notes.data ?? []), [view, notes.data]);
  const shown = (notes.data?.length ?? 0) - board.hidden;
  const { TopBar, ViewNotice } = kit;
  const [active, setActive] = useState<NoteInfo | null>(null);
  const sensors = useSensors(
    useSensor(NoTouchPointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: columnKeys,
      // Enter opens a card; Space picks it up and puts it down.
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );
  const byId = useMemo(() => new Map(board.columns.map((c) => [columnId(c), c])), [board]);
  const fromOf = (path: string) => board.columns.find((c) => c.notes.some((n) => n.path === path));
  const label = (id: unknown) => byId.get(String(id))?.label ?? "";
  const titleOf = (id: unknown) =>
    notes.data?.find((n) => n.path === String(id))?.title ?? String(id);
  const announcements: Announcements = {
    onDragStart: ({ active: a }) => `Picked up ${titleOf(a.id)}. Left and right move it.`,
    onDragOver: ({ active: a, over }) =>
      over ? `${titleOf(a.id)} is over ${label(over.id)}.` : `${titleOf(a.id)} is over no column.`,
    onDragEnd: ({ active: a, over }) =>
      over ? `${titleOf(a.id)} moved to ${label(over.id)}.` : `${titleOf(a.id)} was put back.`,
    onDragCancel: ({ active: a }) => `${titleOf(a.id)} was put back.`,
  };

  const onDragStart = ({ active: a }: DragStartEvent) =>
    setActive(notes.data?.find((n) => n.path === String(a.id)) ?? null);
  const move = (note: NoteInfo, to: GroupedColumn) => {
    if (!to.droppable || to.kind === "other") return Promise.resolve("error" as const);
    return moveCard(
      {
        client: kit.client,
        queryClient: kit.queryClient,
        listKey: kit.listKey(view.id),
        noteWritten: kit.noteWritten,
        toast: kit.toast,
      },
      note,
      view.groupBy!,
      { kind: to.kind, value: to.value },
    );
  };
  const onDragEnd = ({ active: a, over }: DragEndEvent) => {
    setActive(null);
    const note = notes.data?.find((n) => n.path === String(a.id));
    const to = over ? byId.get(String(over.id)) : undefined;
    const from = fromOf(String(a.id));
    if (!note || !to || to === from) return;
    void move(note, to);
  };
  /** "Move to…" on a card: every column that takes it, but its own. */
  const moveTo = (note: NoteInfo, from: GroupedColumn): MoveMenu | undefined => {
    if (board.readOnly) return undefined;
    const targets = board.columns.filter((c) => c.droppable && c !== from);
    if (!targets.length) return undefined;
    return {
      targets: targets.map((c) => ({ id: columnId(c), label: c.label, count: c.notes.length })),
      onMove: (id) => {
        const to = byId.get(id);
        if (!to) return;
        void move(note, to).then((r) => {
          if (r === "moved") kit.toast(`Moved to ${to.label}`);
        });
      },
    };
  };
  const scroller = useOverflow();

  return (
    <div className="h-full overflow-y-auto" data-board={view.id}>
      <TopBar
        crumbs={[{ label: title }]}
        right={
          notes.data ? (
            <span className="flex items-center gap-1.5 tabular-nums">
              <span>{plural(shown, "note")}</span>
              {board.hidden > 0 ? (
                <span title={`Notes whose ${view.groupBy} is hidden on this board`}>
                  · {board.hidden} hidden
                </span>
              ) : null}
            </span>
          ) : undefined
        }
      />
      <div className="px-8 pt-8 pb-24 max-[720px]:px-3 max-[720px]:pt-3">
        <h1 className="mb-1 px-2 text-[26px] font-bold tracking-[-0.015em] text-foreground max-[720px]:hidden">
          {title}
        </h1>
        <div className="mb-5 flex flex-col gap-1 px-2">
          <p className="text-small text-faint">
            By {view.groupBy}
            {board.readOnly
              ? ` · read-only: a note lists several values under ${view.groupBy}`
              : null}
          </p>
          <ViewNotice view={view} />
        </div>
        {notes.data ? (
          <DndContext
            sensors={sensors}
            collisionDetection={collisions}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onDragCancel={() => setActive(null)}
            accessibility={{
              announcements,
              screenReaderInstructions: {
                draggable:
                  "Enter opens the note. Space picks the card up; left and right move it to another column; Space puts it down, Escape puts it back.",
              },
            }}
          >
            {/* The padding sits on the row, not the scroller, so the last
                column ends with the same gap as the first starts with; the
                edges fade while there is more board to scroll to. On a
                phone the columns are ~85vw and snap. */}
            <div className="relative">
              <ScrollHint side="left" show={scroller.left} onClick={() => scroller.by(-1)} />
              <ScrollHint side="right" show={scroller.right} onClick={() => scroller.by(1)} />
              <div
                ref={scroller.ref}
                data-board-scroll
                data-more-left={scroller.left || undefined}
                data-more-right={scroller.right || undefined}
                style={scroller.mask}
                className="-mx-8 [mask-image:var(--board-fade,none)] [-webkit-mask-image:var(--board-fade,none)] overflow-x-auto overscroll-x-contain pb-4 max-[720px]:-mx-3 max-[720px]:snap-x max-[720px]:snap-mandatory max-[720px]:scroll-px-3 max-[720px]:[mask-image:none] max-[720px]:[-webkit-mask-image:none]"
              >
                <div className="flex w-max items-stretch gap-3 px-8 max-[720px]:gap-2.5 max-[720px]:px-3">
                  {board.columns.map((c) => (
                    <DropColumn
                      key={columnId(c)}
                      column={c}
                      view={view}
                      dragging={active !== null}
                      readOnly={board.readOnly}
                      moveTo={moveTo}
                    />
                  ))}
                </div>
              </div>
            </div>
            <DragOverlay
              dropAnimation={{ duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }}
            >
              {active ? <Card note={active} view={view} overlay /> : null}
            </DragOverlay>
          </DndContext>
        ) : null}
      </div>
    </div>
  );
}

/** How far a fade at a scrollable edge reaches. */
const FADE = 40;

/**
 * Whether the board row has more to show left or right of what fits, and
 * the mask that fades those edges (so a column cut by the window edge reads
 * as "scroll for more", not as a broken layout).
 */
function useOverflow() {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    if (!el) return;
    const measure = () => {
      // A column cut by an edge, not the row's padding past the last one.
      const box = el.getBoundingClientRect();
      const cols = el.querySelectorAll("[data-column]");
      const first = cols[0]?.getBoundingClientRect();
      const last = cols[cols.length - 1]?.getBoundingClientRect();
      const left = !!first && first.left < box.left - 1;
      const right = !!last && last.right > box.right + 1;
      setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", measure);
      ro.disconnect();
    };
  }, [el]);
  let mask: CSSProperties | undefined;
  if (edges.left || edges.right) {
    const image = `linear-gradient(to right, ${edges.left ? `transparent, #000 ${FADE}px` : "#000"}, ${
      edges.right ? `#000 calc(100% - ${FADE}px), transparent` : "#000"
    })`;
    // A variable, so the phone layout (where the next column's peek is
    // the hint) can turn the fade off in CSS.
    mask = { "--board-fade": image } as CSSProperties;
  }
  /** Scrolls a column's width (plus the gap) left (-1) or right (1). */
  const by = (dir: -1 | 1) => {
    const col = el?.querySelector("[data-column]");
    if (!el) return;
    const step = (col?.getBoundingClientRect().width ?? 272) + 12;
    const max = el.scrollWidth - el.clientWidth;
    let to = el.scrollLeft + dir * step;
    // Close to an end: go all the way, so the arrow goes away.
    if (max - to < FADE * 2) to = max;
    if (to < FADE * 2) to = 0;
    el.scrollTo({ left: to, behavior: "smooth" });
  };
  return { ref: setEl, ...edges, mask, by };
}

/**
 * A round arrow over a faded edge: there are more columns that way, and a
 * click scrolls one column. Mouse screens only; a phone swipes, and its
 * next column peeks in.
 */
function ScrollHint({
  side,
  show,
  onClick,
}: {
  side: "left" | "right";
  show: boolean;
  onClick: () => void;
}) {
  const { icons } = useKit();
  const Icon = side === "left" ? icons.Left : icons.Right;
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden={!show}
      aria-label={side === "left" ? "Scroll to earlier columns" : "Scroll to more columns"}
      title={side === "left" ? "Earlier columns" : "More columns"}
      data-scroll-hint={side}
      onClick={onClick}
      className={cx(
        "absolute top-1 z-10 grid size-7 place-items-center rounded-full bg-surface text-muted-foreground shadow-pop outline-none",
        "transition-[opacity,transform,color] duration-150 ease-out hover:text-foreground active:scale-[0.94]",
        side === "left" ? "-left-6" : "-right-6",
        show ? "opacity-100" : "pointer-events-none opacity-0",
        "max-[720px]:hidden",
      )}
    >
      <Icon className="size-4" strokeWidth={1.75} />
    </button>
  );
}

function DropColumn({
  column,
  view,
  dragging,
  readOnly,
  moveTo,
}: {
  column: GroupedColumn;
  view: ViewInfo;
  dragging: boolean;
  readOnly: boolean;
  moveTo: (note: NoteInfo, from: GroupedColumn) => MoveMenu | undefined;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: columnId(column),
    disabled: !column.droppable,
  });
  const kit = useKit();
  const { Plus } = kit.icons;
  return (
    <Column
      column={column}
      view={view}
      header={
        column.kind === "other" ? null : (
          <button
            type="button"
            aria-label={`New note in ${column.label}`}
            title={`New note in ${column.label}`}
            onClick={() => kit.newCard(view, column)}
            className="grid size-6 place-items-center rounded-sm text-faint outline-none transition-[background-color,color,transform] duration-150 ease-out hover:bg-hover hover:text-foreground focus-visible:bg-hover focus-visible:text-foreground active:scale-[0.96] pointer-coarse:size-9"
          >
            <Plus className="size-4" strokeWidth={1.75} />
          </button>
        )
      }
      bodyRef={setNodeRef}
      over={isOver && column.droppable}
      dimmed={dragging && !column.droppable}
      renderCard={(n) => (
        <DragCard key={n.path} note={n} view={view} disabled={readOnly} menu={moveTo(n, column)} />
      )}
    />
  );
}

function DragCard({
  note,
  view,
  disabled,
  menu,
}: {
  note: NoteInfo;
  view: ViewInfo;
  disabled: boolean;
  menu?: MoveMenu;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: note.path,
    disabled,
  });
  return (
    <Card
      note={note}
      view={view}
      cardRef={setNodeRef}
      dragging={isDragging}
      handle={disabled ? undefined : { ...attributes, ...listeners }}
      menu={menu}
    />
  );
}
