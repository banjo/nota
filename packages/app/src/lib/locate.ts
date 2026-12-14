import { create } from "zustand";
import { showNav } from "./history.ts";
import { useUI } from "../state.ts";
import { isViewFolderKey } from "./folderNotes.ts";

// "Reveal open note in folders" and "Collapse all folders": the Folders
// header buttons and ⌘K run the same commands (builtins), which land here.

/**
 * The expanded map with every folder closed, those unfolded in a view too;
 * sections and views stay as they are.
 */
export function collapsedFolders(expanded: Record<string, boolean>): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(expanded))
    if (!k.startsWith("folder:") && !isViewFolderKey(k)) next[k] = v;
  return next;
}

/**
 * Where to scroll so a row at `top` (inside the scroller's content) shows:
 * centered when it is out of view, null when it already is.
 */
export function scrollTopFor(
  top: number,
  rowHeight: number,
  view: { scrollTop: number; height: number },
): number | null {
  if (top >= view.scrollTop && top + rowHeight <= view.scrollTop + view.height) return null;
  return Math.max(0, top - view.height / 2 + rowHeight / 2);
}

/** A pending "show this note's row", taken by the folder tree once it can. */
export interface LocateRequest {
  path: string;
}

export const useLocate = create<{ request: LocateRequest | null }>(() => ({ request: null }));

/**
 * Puts the folder tree on screen: the Folders section open, the sidebar
 * shown, and on a phone the sidebar pane instead of the page (in the same
 * history entry, so Back still goes where it went).
 */
export function showFolderTree() {
  const ui = useUI.getState();
  ui.toggle("section:folders", true);
  if (ui.pane === "main" && !showNav()) ui.back();
  if (!ui.sidebarOpen) ui.toggleSidebar();
}

export function collapseAllFolders() {
  useUI.setState((s) => ({ expanded: collapsedFolders(s.expanded) }));
}

/** Opens the folders above the note, then the tree scrolls to its row and flashes it. */
export function revealNote(path: string) {
  showFolderTree();
  useUI.getState().reveal(path);
  // A new object each time: a second click flashes again.
  useLocate.setState({ request: { path } });
}
