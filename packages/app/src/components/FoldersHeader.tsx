import { ChevronsDownUp, FilePlus2, FolderPlus, LocateFixed } from "lucide-react";
import { useRunCommand } from "../lib/runCommand.ts";
import { useUI } from "../state.ts";
import { IconButton } from "./NewFolder.tsx";

const size = "size-6 pointer-coarse:size-10";

/**
 * The buttons at the right end of the Folders header: reveal the open
 * note, collapse every folder, new note, new folder. They run the ⌘K
 * commands (note.reveal, folders.collapseAll, note.new, folder.add), so
 * the palette, the shortcut and these buttons always do the same. Always
 * visible: a phone has no hover.
 */
export function FoldersHeaderActions() {
  const run = useRunCommand();
  const noteOpen = useUI((s) => s.route.kind === "note");
  return (
    <div className="absolute right-0.5 bottom-0 flex items-center gap-px pointer-coarse:bottom-0.5 pointer-coarse:right-0">
      <IconButton
        label="Reveal open note in folders"
        onClick={() => run("note.reveal")}
        disabled={!noteOpen}
        className={`${size} disabled:pointer-events-none disabled:opacity-40`}
      >
        <LocateFixed strokeWidth={1.75} />
      </IconButton>
      <IconButton
        label="Collapse all folders"
        onClick={() => run("folders.collapseAll")}
        // A little apart from the two that add things.
        className={`${size} mr-1.5 pointer-coarse:mr-0`}
      >
        <ChevronsDownUp strokeWidth={1.75} />
      </IconButton>
      <IconButton label="New note" onClick={() => run("note.new")} className={size}>
        <FilePlus2 strokeWidth={1.75} />
      </IconButton>
      <IconButton label="New folder" onClick={() => run("folder.add")} className={size}>
        <FolderPlus strokeWidth={1.75} />
      </IconButton>
    </div>
  );
}
