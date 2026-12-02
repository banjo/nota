import { useRunCommand } from "../lib/runCommand.ts";
import { useContributions } from "../registry.ts";

/**
 * The strip at the foot of the note page with the `statusItem`
 * contributions (UI plugins' nota.statusBar). Nothing when there are
 * none, and hidden in the narrow layout. A click runs the item's ⌘K
 * command.
 */
export function StatusBar() {
  const items = useContributions("statusItem");
  const run = useRunCommand();
  if (!items.length) return null;
  return (
    <footer
      aria-label="Status bar"
      className="sticky bottom-0 z-10 mt-auto flex h-7 shrink-0 items-center justify-end gap-1 border-t border-divider bg-background/95 px-3 text-small text-faint backdrop-blur-md max-[720px]:hidden"
    >
      {items.map((it) =>
        it.command ? (
          <button
            key={it.id}
            type="button"
            title={it.tooltip}
            onClick={() => run(it.command!)}
            className="h-6 max-w-60 truncate rounded-sm px-1.5 outline-none hover:bg-hover hover:text-muted-foreground focus-visible:bg-hover"
          >
            {it.text}
          </button>
        ) : (
          <span key={it.id} title={it.tooltip} className="max-w-60 truncate px-1.5">
            {it.text}
          </span>
        ),
      )}
    </footer>
  );
}
