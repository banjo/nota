import type { Note } from "@nota/client";
import { useMemo } from "react";
import { useTree } from "../queries.ts";
import { useUI } from "../state.ts";
import { type MarkdownLinks, renderMarkdown } from "./markdown.tsx";
import type { PanelBlock, PanelSpec } from "./surfaces.ts";

// A plugin's panel under a note (AC16), below the built-in ones such as
// "Linked from". Blocks are data: markdown rendered by the app (no
// HTML), a list whose items may open notes, or an empty state.

/** Whether a note matches a panel's `where`, the way a view's does. */
export function matchesWhere(
  where: Record<string, string>,
  note: Pick<Note, "properties" | "tags">,
) {
  const fold = (v: unknown) => String(v).toLowerCase();
  return Object.entries(where).every(([key, want]) => {
    const v = key === "tags" || key === "tag" ? note.tags : note.properties[key];
    const w = fold(want);
    return Array.isArray(v)
      ? v.some((x) => fold(x) === w)
      : v !== undefined && v !== null && fold(v) === w;
  });
}

const stem = (p: string) => p.replace(/\.md$/i, "").toLowerCase();

/** Note links of a panel: a wikilink finds its note as the editor does, by path or title. */
export function useNoteLinks(): MarkdownLinks {
  const tree = useTree();
  const navigate = useUI((s) => s.navigate);
  return useMemo(() => {
    const notes = tree.data?.notes ?? [];
    return {
      open: (path) => navigate({ kind: "note", path }),
      resolve: (target) => {
        const t = stem(target);
        if (!t) return null;
        const hit =
          notes.find((n) => stem(n.path) === t) ??
          notes.find((n) => stem(n.path.split("/").pop() ?? "") === t) ??
          notes.find((n) => n.title.toLowerCase() === t);
        return hit?.path ?? null;
      },
    };
  }, [tree.data, navigate]);
}

export function PanelBlocks({ blocks, links }: { blocks: PanelBlock[]; links: MarkdownLinks }) {
  return blocks.map((b, i) =>
    b.type === "markdown" ? (
      <div
        key={i}
        className="flex flex-col gap-2 text-[14px] text-text-soft [&_code]:rounded-sm [&_code]:bg-code [&_code]:px-1"
      >
        {renderMarkdown(b.text, links)}
      </div>
    ) : b.type === "list" ? (
      <ul key={i} className="flex flex-col">
        {b.items.map((it, j) => {
          const body = (
            <>
              <span className="truncate">{it.text}</span>
              {it.badge !== undefined ? (
                <small className="ml-auto shrink-0 rounded-sm bg-chip px-1.5 text-small text-chip-foreground">
                  {it.badge}
                </small>
              ) : null}
            </>
          );
          return (
            <li key={j}>
              {it.path ? (
                <button
                  type="button"
                  data-path={it.path}
                  onClick={() => links.open(it.path!)}
                  className="flex min-h-8 w-full items-center gap-2 rounded-sm py-1.5 text-left text-[14px] text-text-soft outline-none hover:text-ink focus-visible:text-ink pointer-coarse:min-h-11"
                >
                  {body}
                </button>
              ) : (
                <div className="flex min-h-8 items-center gap-2 py-1.5 text-[14px] text-text-soft">
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    ) : (
      <p key={i} className="py-1.5 text-[14px] text-faint">
        {b.text}
      </p>
    ),
  );
}

export function PluginPanel({ panel, source }: { panel: PanelSpec; source: string; note: Note }) {
  const links = useNoteLinks();
  return (
    <section aria-label={panel.title} className="mt-11 border-t border-divider pt-3">
      <h2 className="mb-1 flex items-baseline gap-2 text-small font-medium text-muted-foreground">
        {panel.title}
        <small className="font-normal text-faint">{source}</small>
      </h2>
      <PanelBlocks blocks={panel.blocks} links={links} />
    </section>
  );
}
