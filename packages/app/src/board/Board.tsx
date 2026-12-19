import type { ViewInfo } from "@nota/client";
import { useMemo } from "react";
import { Card } from "./Card.tsx";
import { Column } from "./Column.tsx";
import { groupBoard } from "./group.ts";
import { type BoardKit, KitContext } from "./kit.ts";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * A saved view as a board (layout: board): a column per value of the
 * view's group_by key, the view's notes as cards in its sort. Loaded as
 * its own chunk (board/index.tsx), which hands it `kit`.
 */
export function Board({ view, title, kit }: { view: ViewInfo; title: string; kit: BoardKit }) {
  return (
    <KitContext value={kit}>
      <BoardView view={view} title={title} kit={kit} />
    </KitContext>
  );
}

function BoardView({ view, title, kit }: { view: ViewInfo; title: string; kit: BoardKit }) {
  const notes = kit.useNotes(view.id);
  const board = useMemo(() => groupBoard(view, notes.data ?? []), [view, notes.data]);
  const shown = (notes.data?.length ?? 0) - board.hidden;
  const { TopBar, ViewNotice } = kit;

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
          <div className="-mx-8 overflow-x-auto px-8 pb-4 max-[720px]:-mx-3 max-[720px]:px-3">
            <div className="flex w-max items-stretch gap-3">
              {board.columns.map((c) => (
                <Column
                  key={`${c.kind}:${c.value}`}
                  column={c}
                  view={view}
                  renderCard={(n) => <Card key={n.path} note={n} view={view} />}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
