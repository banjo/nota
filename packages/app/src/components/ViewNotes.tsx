import type { NoteInfo, Tree } from "@nota/client";
import { memo, useCallback, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  EXPAND_FOLDER,
  hubHasContents,
  hubRows,
  hubTree,
  viewFolderKey,
} from "../lib/folderNotes.ts";
import { folderOf } from "../lib/notes.ts";
import { useTreeValue } from "../queries.ts";
import { useContributions } from "../registry.ts";
import { useUI } from "../state.ts";
import { FolderRow } from "./FolderTree.tsx";
import { NoteRow } from "./NoteRow.tsx";

// The notes of an open view in the sidebar. With `expand: folder` a
// folder note unfolds into the rest of its folder, as the folder tree
// shows it (lib/folderNotes.ts).

/** Where a view's notes sit; a folder note's chevron goes in front of its icon. */
const DEPTH = 2;
const HUB_DEPTH = DEPTH - 23 / 16;

export function ViewNotes({
  viewId,
  expand,
  notes,
}: {
  viewId: string;
  expand?: string;
  notes: NoteInfo[];
}) {
  if (expand !== EXPAND_FOLDER)
    return notes.map((n) => <NoteRow key={n.path} note={n} depth={DEPTH} />);
  return notes.map((n) => <ViewNote key={n.path} viewId={viewId} note={n} />);
}

/** A note of an expand: folder view: plain, or a folder note with its folder under it. */
const ViewNote = memo(function ViewNote({ viewId, note }: { viewId: string; note: NoteInfo }) {
  const key = viewFolderKey(viewId, folderOf(note.path));
  // A boolean: a save elsewhere in the vault does not re-render the row.
  const has = useTreeValue(useCallback((t: Tree) => hubHasContents(t, note.path), [note.path]));
  const open = useUI((s) => !!s.expanded[key]);
  if (!has) return <NoteRow note={note} depth={DEPTH} />;
  return (
    <>
      <NoteRow note={note} depth={HUB_DEPTH} expandKey={key} expanded={open} />
      {open ? <HubContents viewId={viewId} hub={note.path} /> : null}
    </>
  );
});

/** The folder under an unfolded folder note, without the note itself. */
function HubContents({ viewId, hub }: { viewId: string; hub: string }) {
  const part = useTreeValue(useCallback((t: Tree) => hubTree(t, hub), [hub]));
  // The keys of this view's open folders only: toggling one elsewhere
  // leaves this alone.
  const prefix = viewFolderKey(viewId, "");
  const open = useUI(
    useShallow((s) => Object.keys(s.expanded).filter((k) => k.startsWith(prefix) && s.expanded[k])),
  );
  const decorators = useContributions("treeDecorator");
  const rows = useMemo(() => {
    const set = new Set(open);
    return part ? hubRows(part, hub, (p) => set.has(viewFolderKey(viewId, p))) : [];
  }, [part, hub, open, viewId]);
  return rows.map((row) =>
    row.kind === "folder" ? (
      // Folders and notes nest as in the folder tree, under the note's chevron.
      <div key={`f:${row.node.path}`} className="group/item relative">
        <FolderRow
          path={row.node.path}
          name={row.node.name}
          open={row.open}
          depth={row.depth + DEPTH}
          expandKey={viewFolderKey(viewId, row.node.path)}
          {...row.node.look}
          count={
            decorators
              .map((d) =>
                d.decorate({
                  kind: "folder",
                  path: row.node.path,
                  name: row.node.name,
                  notes: row.node.count,
                }),
              )
              .find((d) => d?.badge !== undefined)?.badge
          }
        />
      </div>
    ) : (
      <NoteRow key={`n:${row.note.path}`} note={row.note} depth={row.depth + DEPTH + 1} />
    ),
  );
}
