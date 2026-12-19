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
import { useMemo, useState } from "react";
import { Card } from "./Card.tsx";
import { Column } from "./Column.tsx";
import { type GroupedColumn, groupBoard } from "./group.ts";
import { type BoardKit, KitContext, useKit } from "./kit.ts";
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
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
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
  const onDragEnd = ({ active: a, over }: DragEndEvent) => {
    setActive(null);
    const note = notes.data?.find((n) => n.path === String(a.id));
    const to = over ? byId.get(String(over.id)) : undefined;
    const from = fromOf(String(a.id));
    if (!note || !to || !to.droppable || to.kind === "other" || to === from) return;
    void moveCard(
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
            <div className="-mx-8 overflow-x-auto px-8 pb-4 max-[720px]:-mx-3 max-[720px]:px-3">
              <div className="flex w-max items-stretch gap-3">
                {board.columns.map((c) => (
                  <DropColumn
                    key={columnId(c)}
                    column={c}
                    view={view}
                    dragging={active !== null}
                    readOnly={board.readOnly}
                  />
                ))}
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

function DropColumn({
  column,
  view,
  dragging,
  readOnly,
}: {
  column: GroupedColumn;
  view: ViewInfo;
  dragging: boolean;
  readOnly: boolean;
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
      renderCard={(n) => <DragCard key={n.path} note={n} view={view} disabled={readOnly} />}
    />
  );
}

function DragCard({ note, view, disabled }: { note: NoteInfo; view: ViewInfo; disabled: boolean }) {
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
    />
  );
}
