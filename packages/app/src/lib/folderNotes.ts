import type { Tree } from "@nota/client";
import { buildTree, flattenTree, folderOf, type FolderNode, type TreeRow } from "./notes.ts";

// Views with `expand: folder` (docs/hooks.md): a folder note in the view
// unfolds into the rest of its folder, as in the folder tree. Pure, so
// the rule is tested against internal/views/testdata/folder-notes.json,
// the cases the Go side (views.IsFolderNote) is tested against too.

/** The `expand` value that unfolds folder notes. */
export const EXPAND_FOLDER = "folder";

/**
 * Whether the note at `path` is a folder note: its file name without .md
 * is the name of the folder it is in, ignoring case and normalisation.
 * A note at the vault root is not one.
 */
export function isFolderNote(path: string): boolean {
  const p = path.normalize("NFC");
  const slash = p.lastIndexOf("/");
  if (slash < 0 || !p.toLowerCase().endsWith(".md")) return false;
  const dir = p.slice(0, slash);
  const name = p.slice(slash + 1, -".md".length);
  const parent = dir.slice(dir.lastIndexOf("/") + 1);
  return name !== "" && name.toLowerCase() === parent.toLowerCase();
}

/**
 * The `expanded` key of a folder unfolded in a view: its own per view, so
 * a folder open in a view can be closed in Folders. Collapse all folders
 * closes these too (lib/locate.ts).
 */
export const viewFolderKey = (viewId: string, folder: string) => `view:${viewId}:folder:${folder}`;

/** Whether an `expanded` key is a viewFolderKey. */
export const isViewFolderKey = (key: string) => /^view:.*:folder:/.test(key);

const inside = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`);

/**
 * The part of the tree a folder note unfolds into: the folders and notes
 * of its folder and below, without the note itself. A new value only when
 * that part changed (TanStack Query shares it structurally), so a save
 * elsewhere does not re-render an open hub.
 */
export function hubTree(tree: Tree, hub: string): Pick<Tree, "folders" | "notes"> {
  const dir = folderOf(hub);
  return {
    folders: tree.folders.filter((f) => inside(f.path, dir) && f.path !== dir),
    notes: tree.notes.filter((n) => n.path !== hub && inside(n.folder, dir)),
  };
}

/** Whether a folder note has anything to unfold into (it gets a chevron). */
export function hubHasContents(tree: Tree, hub: string): boolean {
  if (!isFolderNote(hub)) return false;
  const dir = folderOf(hub);
  return (
    tree.notes.some((n) => n.path !== hub && inside(n.folder, dir)) ||
    tree.folders.some((f) => f.path !== dir && inside(f.path, dir))
  );
}

/**
 * The rows under an unfolded folder note, as the folder tree shows its
 * folder (same order; `isOpen` takes a folder path), depth 0 for the
 * folder's own children.
 */
export function hubRows(
  part: Pick<Tree, "folders" | "notes">,
  hub: string,
  isOpen: (folder: string) => boolean,
): TreeRow[] {
  const dir = folderOf(hub);
  const parts = dir.split("/");
  let node: FolderNode | undefined = buildTree({ inbox: "", cursor: 0, ...part });
  for (let i = 1; node && i <= parts.length; i++) {
    const path = parts.slice(0, i).join("/");
    node = node.folders.find((f) => f.path === path);
  }
  return node ? flattenTree(node, isOpen) : [];
}
