import type { ViewInfo } from "@nota/client";

// The one board check the main chunk needs. Kept apart from group.ts so
// the list page can ask "is this a board?" without pulling the grouping
// code (only the lazy board chunk uses it) into the up-front bundle.

/** The layout value that shows a view as a board. */
export const LAYOUT_BOARD = "board";

/** Whether a view is shown as a board (it has `layout: board` and a key). */
export function isBoard(view: Pick<ViewInfo, "layout" | "groupBy">): boolean {
  return view.layout === LAYOUT_BOARD && !!view.groupBy;
}
