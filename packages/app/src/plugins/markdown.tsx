import type { ReactNode } from "react";

// A plugin panel's markdown (docs/plugins.md): headings, paragraphs,
// lists and tasks, code, emphasis and links, rendered as React elements.
// There is no HTML: `<script>` and every other tag are text, because
// nothing here ever sets markup, only text content. Note links
// ([[Note]], [text](Folder/Note.md)) open the note; https links open
// outside the app; any other scheme stays text.

export interface MarkdownLinks {
  /** Opens a note by path. */
  open(path: string): void;
  /** A wikilink's target as a note path, if there is such a note. */
  resolve(target: string): string | null;
}

const INLINE =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*|_[^_\n]+_)|(\[\[[^\]\n]+\]\])|(\[[^\]\n]+\]\([^)\s]+\))/g;

const linkClass =
  "text-ink underline-offset-2 outline-none hover:underline focus-visible:underline";

function noteButton(key: number, label: string, path: string, links: MarkdownLinks) {
  return (
    <button
      key={key}
      type="button"
      className={linkClass}
      data-path={path}
      onClick={() => links.open(path)}
    >
      {label}
    </button>
  );
}

function link(key: number, label: string, href: string, links: MarkdownLinks): ReactNode {
  if (/^https?:\/\//i.test(href))
    return (
      <a key={key} href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
        {label}
      </a>
    );
  // Any other scheme (javascript:, data:, file:) is text.
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return label;
  let path: string;
  try {
    path = decodeURIComponent(href);
  } catch {
    return label;
  }
  path = path.replace(/^\.\//, "").replace(/#.*$/, "");
  if (!path || path.startsWith("/") || path.split("/").some((s) => s.startsWith("."))) return label;
  if (!/\.[a-z0-9]+$/i.test(path)) path += ".md";
  return noteButton(key, label, path, links);
}

/** One line's inline markdown. */
export function inline(text: string, links: MarkdownLinks): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const [all, code, strong, em, wiki, md] = m;
    if (code) out.push(<code key={k++}>{code.slice(1, -1)}</code>);
    else if (strong) out.push(<strong key={k++}>{strong.slice(2, -2)}</strong>);
    else if (em) out.push(<em key={k++}>{em.slice(1, -1)}</em>);
    else if (wiki) {
      const [target, alias] = wiki.slice(2, -2).split("|");
      const name = (target ?? "").split("#")[0]!.trim();
      const path = links.resolve(name);
      out.push(
        path ? noteButton(k++, (alias ?? target ?? "").trim(), path, links) : (alias ?? target),
      );
    } else if (md) {
      const split = md.indexOf("](");
      out.push(link(k++, md.slice(1, split), md.slice(split + 2, -1), links));
    } else out.push(all);
    last = m.index + all.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const LIST = /^\s*[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/;

/** A plugin's markdown as React elements. */
export function renderMarkdown(text: string, links: MarkdownLinks): ReactNode[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let para: string[] = [];
  let list: { task?: boolean; done?: boolean; text: string }[] = [];
  let k = 0;
  const endPara = () => {
    if (para.length) out.push(<p key={k++}>{inline(para.join(" "), links)}</p>);
    para = [];
  };
  const endList = () => {
    if (list.length)
      out.push(
        <ul key={k++} className="flex flex-col gap-0.5">
          {list.map((it, i) => (
            <li key={i} className="flex gap-2">
              <span aria-hidden className="text-faint">
                {it.task ? (it.done ? "☑" : "☐") : "•"}
              </span>
              <span className={it.done ? "text-faint line-through" : undefined}>
                {inline(it.text, links)}
              </span>
            </li>
          ))}
        </ul>,
      );
    list = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("```")) {
      endPara();
      endList();
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith("```"); i++) code.push(lines[i]!);
      out.push(
        <pre key={k++} className="overflow-x-auto rounded-sm bg-code px-2 py-1.5 text-small">
          <code>{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      endPara();
      endList();
      out.push(
        <p key={k++} className="font-semibold text-foreground">
          {inline(h[2]!, links)}
        </p>,
      );
      continue;
    }
    const li = LIST.exec(line);
    if (li) {
      endPara();
      list.push({ task: li[1] !== undefined, done: !!li[1]?.trim(), text: li[2]! });
      continue;
    }
    if (!line.trim()) {
      endPara();
      endList();
      continue;
    }
    endList();
    para.push(line.trim());
  }
  endPara();
  endList();
  return out;
}
