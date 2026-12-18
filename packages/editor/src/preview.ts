import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import {
  EditorState,
  type Extension,
  type Range,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import {
  activeLines,
  type CalloutKind,
  type DecoSpec,
  findAnchor,
  findSection,
  footnotes,
  type InlineSpec,
  imageSpecs,
  previewSpecs,
  type TableCell,
  type TableSpec,
  tableSpecs,
  toggleEmbedAt,
  toggleTaskAt,
} from "./decorations.ts";
import { type PreviewKind, previewKind } from "./previewKind.ts";

const STATUS_LABELS: Record<string, string> = {
  "/": "In progress",
  "-": "Cancelled",
  ">": "Forwarded",
  "<": "Scheduled",
  "!": "Important",
  "?": "Question",
  "*": "Star",
};

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly status?: string,
  ) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.status === this.status;
  }
  toDOM() {
    const box = document.createElement("span");
    box.className = "cm-task-checkbox";
    box.setAttribute("role", "checkbox");
    box.dataset.checked = String(this.checked);
    if (this.status) {
      box.dataset.status = this.status;
      box.setAttribute("aria-checked", this.status === "/" ? "mixed" : "false");
      box.title = STATUS_LABELS[this.status] ?? "";
    } else box.setAttribute("aria-checked", String(this.checked));
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const b = document.createElement("span");
    b.className = "cm-bullet";
    b.textContent = "•";
    return b;
  }
}

/** Text with its inline specs as spans: hidden ranges dropped, marks nested. */
function renderInline(parent: HTMLElement, text: string, specs: InlineSpec[]) {
  const cuts = new Set([0, text.length]);
  for (const s of specs) {
    cuts.add(s.from);
    cuts.add(s.to);
  }
  const points = [...cuts].sort((a, b) => a - b);
  const marks = specs
    .filter((s): s is Extract<InlineSpec, { type: "mark" }> => s.type === "mark")
    .sort((a, b) => a.from - b.from || b.to - a.to);
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i]!;
    const to = points[i + 1]!;
    if (specs.some((s) => s.type === "hide" && s.from <= from && s.to >= to)) continue;
    // A mark with data-text stands in for its whole range (a footnote's number).
    const stand = marks.find((m) => m.attrs?.["data-text"] && m.from <= from && m.to >= to);
    if (stand && stand.from !== from) continue;
    let node: Node = document.createTextNode(
      stand ? stand.attrs!["data-text"]! : text.slice(from, to),
    );
    for (const m of marks.filter((m) => m.from <= from && m.to >= to).reverse()) {
      const span = document.createElement("span");
      span.className = m.class;
      for (const [k, v] of Object.entries(m.attrs ?? {})) span.setAttribute(k, v);
      span.append(node);
      node = span;
    }
    parent.append(node);
  }
}

class TableWidget extends WidgetType {
  constructor(readonly table: TableSpec) {
    super();
  }
  eq(other: TableWidget) {
    return other.table.source === this.table.source;
  }
  toDOM() {
    const wrap = document.createElement("div");
    wrap.className = "cm-table-widget";
    const table = document.createElement("table");
    const row = (cells: TableCell[], tag: "th" | "td") => {
      const tr = document.createElement("tr");
      cells.forEach((cell, i) => {
        const el = document.createElement(tag);
        const align = this.table.align[i];
        if (align) el.style.textAlign = align;
        el.dataset.offset = String(cell.offset + cell.text.length);
        renderInline(el, cell.text, cell.specs);
        tr.append(el);
      });
      return tr;
    };
    const head = document.createElement("thead");
    head.append(row(this.table.header, "th"));
    const body = document.createElement("tbody");
    for (const r of this.table.rows) body.append(row(r, "td"));
    table.append(head);
    if (this.table.rows.length) table.append(body);
    wrap.append(table);
    return wrap;
  }
  ignoreEvent() {
    return false;
  }
}

const setFocused = StateEffect.define<boolean>();

/** Whether the editor has focus, as state, for the table field. */
const focused = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setFocused)) return e.value;
    return value;
  },
});

const tableDecorations = (state: EditorState, reading: boolean): DecorationSet =>
  Decoration.set(
    tableSpecs(state, {
      activeLines: reading ? new Set<number>() : activeLines(state, state.field(focused)),
      reading,
    }).map((t) =>
      Decoration.replace({ widget: new TableWidget(t), block: true }).range(t.from, t.to),
    ),
  );

/**
 * Rendered tables replace whole lines, which only a state field may do
 * (block decorations can't come from a view plugin).
 */
const tablesField = (reading: boolean) =>
  StateField.define<DecorationSet>({
    create: (state) => tableDecorations(state, reading),
    update(deco, tr) {
      const changed =
        tr.docChanged ||
        tr.selection ||
        tr.effects.some((e) => e.is(setFocused)) ||
        syntaxTree(tr.state) !== syntaxTree(tr.startState);
      return changed ? tableDecorations(tr.state, reading) : deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

class CalloutWidget extends WidgetType {
  constructor(
    readonly kind: CalloutKind,
    readonly label: string | undefined,
  ) {
    super();
  }
  eq(other: CalloutWidget) {
    return other.kind === this.kind && other.label === this.label;
  }
  toDOM() {
    const head = document.createElement("span");
    head.className = "cm-callout-head";
    const icon = document.createElement("span");
    icon.className = "cm-callout-icon";
    icon.dataset.callout = this.kind;
    icon.setAttribute("aria-hidden", "true");
    head.append(icon);
    if (this.label) {
      const label = document.createElement("span");
      label.className = "cm-callout-label";
      label.textContent = this.label;
      head.append(label);
    }
    return head;
  }
}

/** A footnote reference as its number, or a definition's number. */
class FootnoteWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly label: string,
    readonly definition: boolean,
    /** An inline footnote's text, shown in a bubble on hover or focus. */
    readonly note?: string,
  ) {
    super();
  }
  eq(other: FootnoteWidget) {
    return (
      other.id === this.id &&
      other.label === this.label &&
      other.definition === this.definition &&
      other.note === this.note
    );
  }
  toDOM() {
    if (this.definition) {
      const el = document.createElement("span");
      el.className = "cm-footnote-label";
      el.dataset.footnoteDef = this.id;
      el.textContent = `${this.label}.`;
      return el;
    }
    const el = document.createElement("sup");
    el.className = "cm-footnote-ref";
    el.dataset.footnote = this.id;
    el.textContent = this.label;
    if (this.note !== undefined) {
      el.tabIndex = 0;
      el.setAttribute("aria-label", `Footnote ${this.label}: ${this.note}`);
      const pop = document.createElement("span");
      pop.className = "cm-footnote-pop";
      pop.setAttribute("aria-hidden", "true");
      pop.textContent = this.note;
      el.append(pop);
    }
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

const flashLine = StateEffect.define<number | null>();

/** A line that briefly lights up after a jump to it. */
const flash = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects)
      if (e.is(flashLine))
        return e.value === null
          ? Decoration.none
          : Decoration.set(
              Decoration.line({ class: "cm-footnote-flash" }).range(
                tr.state.doc.lineAt(e.value).from,
              ),
            );
    return tr.docChanged ? deco.map(tr.changes) : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Scrolls to pos and lights its line up, without moving the cursor. */
function jumpTo(view: EditorView, pos: number) {
  view.dispatch({ effects: [EditorView.scrollIntoView(pos, { y: "center" }), flashLine.of(pos)] });
  setTimeout(() => {
    if (view.dom.isConnected) view.dispatch({ effects: flashLine.of(null) });
  }, 1200);
}

/** Text in place of its source, such as an entity's character. */
class TextWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: TextWidget) {
    return other.text === this.text;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-text-widget";
    el.textContent = this.text;
    return el;
  }
}

class BreakWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-break";
    return el;
  }
}

const br = Decoration.replace({ widget: new BreakWidget() });

/** A placeholder for an image or embed that isn't there. */
function missing(el: HTMLElement, text: string) {
  el.classList.add("cm-media-missing");
  el.classList.remove("cm-image-openable");
  el.replaceChildren(text);
}

/** The ⤢ on a rendered image in Live mode: opens it full screen. */
const EXPAND_ICON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';

/** Where `wrap` sits among the document's images, for the viewer to step through. */
function galleryAt(view: EditorView, wrap: HTMLElement, src: string): ImageGallery | undefined {
  const images = imageSpecs(view.state);
  if (!images.length) return undefined;
  let pos = -1;
  try {
    pos = view.posAtDOM(wrap);
  } catch {
    // Detached while the click ran: fall back to the first image of that source.
  }
  let index = images.findIndex((i) => i.from === pos);
  if (index < 0) index = images.findIndex((i) => pos >= i.from && pos <= i.to);
  if (index < 0) index = images.findIndex((i) => i.src === src);
  return {
    images: images.map(({ src, wiki, alt }) => ({ src, wiki, alt })),
    index: Math.max(index, 0),
  };
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly wiki: boolean,
    readonly url: string | null,
    readonly alt: string,
    readonly width: number | undefined,
    readonly block: boolean,
    readonly open: PreviewHandlers["onImageOpen"],
    readonly reading: boolean,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return (
      other.url === this.url &&
      other.src === this.src &&
      other.wiki === this.wiki &&
      other.alt === this.alt &&
      other.width === this.width &&
      other.block === this.block &&
      other.open === this.open &&
      other.reading === this.reading
    );
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = this.block ? "cm-image cm-image-block" : "cm-image";
    const name = this.src.split("/").pop() ?? this.src;
    if (!this.url) {
      missing(wrap, `Image not found: ${name}`);
      return wrap;
    }
    const img = document.createElement("img");
    img.src = this.url;
    img.alt = this.alt;
    if (this.alt) img.title = this.alt;
    img.loading = "lazy";
    img.decoding = "async";
    img.draggable = false;
    if (this.width) img.style.width = `${this.width}px`;
    img.addEventListener("error", () => missing(wrap, `Image not found: ${name}`), { once: true });
    const open = this.open;
    if (!open) {
      wrap.append(img);
      return wrap;
    }
    wrap.classList.add("cm-image-openable");
    const go = () => {
      if (wrap.classList.contains("cm-image-openable"))
        open(this.src, this.wiki, galleryAt(view, wrap, this.src));
    };
    if (this.reading) {
      // Nothing to edit here: a click on the image opens it.
      img.addEventListener("click", (e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        go();
      });
      wrap.append(img);
      return wrap;
    }
    // Live: a click still puts the cursor in the line (the link is
    // editable), so opening is a button or a double-click.
    const frame = document.createElement("span");
    frame.className = "cm-image-frame";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-image-expand";
    button.title = "View full screen";
    button.setAttribute("aria-label", "View image full screen");
    button.innerHTML = EXPAND_ICON;
    // Not through the editor: no cursor move, and its focus stays.
    button.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      go();
    });
    img.addEventListener("dblclick", (e) => {
      e.preventDefault();
      go();
    });
    frame.append(img, button);
    wrap.append(frame);
    return wrap;
  }
  ignoreEvent(event: Event) {
    return !!(event.target as Element | null)?.closest?.(".cm-image-expand");
  }
}

export type FileKind =
  | "pdf"
  | "doc"
  | "sheet"
  | "slides"
  | "archive"
  | "audio"
  | "video"
  | "generic";

const KINDS: [FileKind, RegExp][] = [
  ["pdf", /\.pdf$/i],
  ["doc", /\.(?:docx?|odt|rtf|pages|txt|md|markdown|log|epub)$/i],
  ["sheet", /\.(?:xlsx?|ods|numbers|csv|tsv)$/i],
  ["slides", /\.(?:pptx?|odp|key)$/i],
  ["archive", /\.(?:zip|rar|7z|tar|gz|tgz|bz2|xz|zst)$/i],
  ["audio", /\.(?:mp3|m4a|wav|ogg|oga|flac|aac|opus)$/i],
  ["video", /\.(?:mp4|m4v|webm|mov|mkv|avi)$/i],
];

/** The icon group of a file, by its extension. */
export function fileKind(name: string): FileKind {
  return KINDS.find(([, re]) => re.test(name))?.[0] ?? "generic";
}

/** A byte count as people read it: "999 B", "1.5 KB", "10 MB". */
export function formatSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  if (i === 0) return `${n} B`;
  const rounded = n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
  return `${rounded} ${units[i]}`;
}

/** A vault file found for a chip: its vault path, and size in bytes when known. */
export type FileInfo = { path: string; size?: number };

/** The last part of a path as written, decoded where it can be. */
const fileName = (src: string) => {
  const last =
    src
      .replace(/[?#].*$/, "")
      .split("/")
      .pop() ?? src;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

/** A small icon button on a chip or card ("Show as link", "Open"). */
function actionButton(label: string, action: string, run: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "cm-file-action";
  b.dataset.action = action;
  b.title = label;
  b.setAttribute("aria-label", label);
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    run();
  });
  return b;
}

/**
 * Turns the file link or embed at pos (default: the cursor) into the
 * other, card <-> chip (toggleEmbedAt), as one undoable step of its own.
 * False when there is none, or the note is read-only.
 */
export function toggleFileEmbed(view: EditorView, pos = view.state.selection.main.head): boolean {
  if (view.state.readOnly) return false;
  const change = toggleEmbedAt(view.state, pos);
  if (!change) return false;
  view.dispatch({
    changes: change,
    userEvent: "input.embed",
    annotations: isolateHistory.of("full"),
  });
  return true;
}

const toggleEmbed = (view: EditorView, dom: HTMLElement) =>
  void toggleFileEmbed(view, view.posAtDOM(dom));

/** A chip's parts: the button, and filling it in once the file is found. */
function fileChip(name: string, text: string, block: boolean, handlers: PreviewHandlers) {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = block ? "cm-file cm-file-block" : "cm-file";
  const icon = document.createElement("span");
  icon.className = "cm-file-icon";
  icon.dataset.kind = fileKind(name);
  icon.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.className = "cm-file-name";
  label.textContent = text && text !== name ? text : name;
  label.title = name;
  const size = document.createElement("span");
  size.className = "cm-file-size";
  chip.append(icon, label, size);
  let path: string | null = null;
  chip.addEventListener("mousedown", (e) => e.preventDefault());
  chip.addEventListener("click", (e) => {
    e.preventDefault();
    if (path) handlers.onOpenFile?.(path);
  });
  const found = (info: FileInfo | null) => {
    if (!info) {
      chip.classList.add("cm-file-missing");
      chip.disabled = true;
      label.textContent = `File not found: ${name}`;
      return;
    }
    path = info.path;
    if (info.size !== undefined) size.textContent = formatSize(info.size);
    chip.title = `Open ${name}`;
  };
  return { chip, size, found };
}

/**
 * A vault file that is not a note or an image: a chip with a type icon,
 * its name and size, that opens the file (onOpenFile). A link to a file
 * that previews has a button that makes it an embed (a card).
 */
class FileWidget extends WidgetType {
  gone = false;
  constructor(
    readonly src: string,
    readonly wiki: boolean,
    readonly label: string,
    readonly block: boolean,
    readonly epoch: number,
    readonly handlers: PreviewHandlers,
    readonly previews: boolean,
  ) {
    super();
  }
  eq(other: FileWidget) {
    return (
      other.src === this.src &&
      other.wiki === this.wiki &&
      other.label === this.label &&
      other.block === this.block &&
      other.epoch === this.epoch &&
      other.previews === this.previews
    );
  }
  toDOM(view: EditorView) {
    const name = fileName(this.src);
    const { chip, size, found } = fileChip(name, this.label, this.block, this.handlers);
    chip.dataset.fileSrc = this.src;
    let dom: HTMLElement = chip;
    if (this.previews && previewKind(name) && !view.state.readOnly) {
      dom = document.createElement("span");
      dom.className = this.block ? "cm-file-wrap cm-file-block" : "cm-file-wrap";
      chip.classList.remove("cm-file-block");
      const wrap = dom;
      dom.append(
        chip,
        actionButton("Show preview", "preview", () => toggleEmbed(view, wrap)),
      );
      void import("./previews/styles.ts").then((m) => m.previewStyles());
    }
    const info = this.handlers.fileInfo?.(this.src, this.wiki);
    void info?.then(
      (f) => {
        if (!this.gone) found(f);
      },
      () => {
        if (!this.gone) size.textContent = "";
      },
    );
    return dom;
  }
  destroy() {
    this.gone = true;
  }
  ignoreEvent() {
    return true;
  }
}

/** What a preview body gets to draw into, from previews/*.ts. */
export interface PreviewContext {
  /** The card's body, sized before anything loads. */
  body: HTMLElement;
  /** The file's vault path. */
  path: string;
  /** The URL <audio>/<video> load the file from. */
  url?: string;
  /** Reads the file, or its first `limit` bytes. */
  read: (limit?: number) => Promise<ArrayBuffer>;
  /** Short facts for the header: "3 pages", "214 lines". */
  meta: (text: string) => void;
  /** Whether the card is gone (scrolled away and destroyed). */
  gone: () => boolean;
  /** The editor's handlers (an HTML card's trust and full screen). */
  handlers: PreviewHandlers;
  /** Adds a button to the header, before Open. */
  action: (label: string, action: string, run: () => void) => HTMLButtonElement;
}

/** A body renderer: draws the preview, rejects when it can't; may return a cleanup. */
export type PreviewRender = (ctx: PreviewContext) => Promise<(() => void) | void>;

/** The parts of a preview card that previews/card.ts fills in. */
export interface PreviewCard {
  card: HTMLElement;
  head: HTMLElement;
  body: HTMLElement;
  name: string;
  src: string;
  wiki: boolean;
  label: string;
  kind: PreviewKind;
  handlers: PreviewHandlers;
  view: EditorView;
  gone: () => boolean;
  /** Called with what tears the body down (a PDF document, a player). */
  onCleanup: (fn: () => void) => void;
  actionButton: typeof actionButton;
  fileChip: typeof fileChip;
  formatSize: typeof formatSize;
  toggleEmbed: typeof toggleEmbed;
}

/**
 * An embedded file that previews: a card with a header (icon, name, size,
 * Open/Download, "Show as link") and a body by kind. The card has its size
 * at once; the rest (previews/card.ts, the body) loads once the card comes
 * near the viewport. A file that can't be read or parsed falls back to its
 * chip.
 */
class PreviewWidget extends WidgetType {
  gone = false;
  cleanup: (() => void) | undefined = undefined;
  observer: IntersectionObserver | null = null;
  constructor(
    readonly src: string,
    readonly wiki: boolean,
    readonly label: string,
    readonly kind: PreviewKind,
    readonly epoch: number,
    readonly handlers: PreviewHandlers,
  ) {
    super();
  }
  eq(other: PreviewWidget) {
    return (
      other.src === this.src &&
      other.wiki === this.wiki &&
      other.label === this.label &&
      other.epoch === this.epoch
    );
  }
  toDOM(view: EditorView) {
    const name = fileName(this.src);
    const card = document.createElement("span");
    card.className = "cm-preview";
    card.dataset.kind = this.kind;
    card.dataset.fileSrc = this.src;
    const head = document.createElement("span");
    head.className = "cm-preview-head";
    const icon = document.createElement("span");
    icon.className = "cm-file-icon";
    icon.dataset.kind = fileKind(name);
    const title = document.createElement("span");
    title.className = "cm-preview-name";
    title.textContent = this.label && this.label !== name ? this.label : name;
    title.title = name;
    head.append(icon, title);
    const body = document.createElement("span");
    body.className = "cm-preview-body cm-preview-loading";
    card.append(head, body);
    const load = () =>
      void import("./previews/card.ts").then((m) => {
        if (this.gone) return;
        void m.fillCard({
          card,
          head,
          body,
          name,
          src: this.src,
          wiki: this.wiki,
          label: this.label,
          kind: this.kind,
          handlers: this.handlers,
          view,
          gone: () => this.gone,
          onCleanup: (fn) => (this.cleanup = fn),
          actionButton,
          fileChip,
          formatSize,
          toggleEmbed,
        });
      });
    // Nothing loads until the card is near the viewport.
    if (typeof IntersectionObserver === "undefined") load();
    else {
      this.observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          this.observer?.disconnect();
          this.observer = null;
          load();
        },
        { rootMargin: "200px 0px" },
      );
      this.observer.observe(card);
    }
    return card;
  }
  destroy() {
    this.gone = true;
    this.observer?.disconnect();
    this.observer = null;
    this.cleanup?.();
  }
  ignoreEvent() {
    return true;
  }
}

/** What an embed shows: the note's body, read with the embedded note's links. */
export interface EmbeddedNote {
  path: string;
  title: string;
  body: string;
  /** For the embedded note's own links and images (it may be in another folder). */
  handlers: PreviewHandlers;
}

type Mount = (parent: HTMLElement, doc: string, handlers: PreviewHandlers) => EditorView;
let mountReading: Mount | null = null;
/** The markdown language, for findSection outside an editor. */
let language: Extension = [];

/**
 * How an embed mounts a read-only editor, and the language it parses
 * sections with; set by createEditor's module (which imports this one).
 */
export function setEmbedMount(mount: Mount, markdown: Extension) {
  mountReading = mount;
  language = markdown;
}

class EmbedWidget extends WidgetType {
  child: EditorView | null = null;
  gone = false;
  constructor(
    readonly target: string,
    readonly heading: string | undefined,
    readonly epoch: number,
    readonly handlers: PreviewHandlers,
  ) {
    super();
  }
  eq(other: EmbedWidget) {
    return (
      other.target === this.target && other.heading === this.heading && other.epoch === this.epoch
    );
  }
  toDOM() {
    const box = document.createElement("div");
    box.className = "cm-embed";
    const head = document.createElement("div");
    head.className = "cm-embed-head";
    head.textContent = this.heading ? `${this.target} › ${this.heading}` : this.target;
    head.setAttribute("role", "link");
    head.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.handlers.onWikilink?.(this.target, this.heading);
    });
    const body = document.createElement("div");
    body.className = "cm-embed-body";
    box.append(head, body);
    const load = this.handlers.embedNote?.(this.target, this.heading);
    void load?.then(
      (note) => {
        if (this.gone) return;
        if (!note) return missing(body, `No note named “${this.target}”`);
        head.textContent = this.heading ? `${note.title} › ${this.heading}` : note.title;
        let text = note.body;
        if (this.heading) {
          const range = findSection(
            EditorState.create({ doc: text, extensions: language }),
            this.heading,
          );
          if (!range)
            return missing(body, `No heading or block “${this.heading}” in ${note.title}`);
          text = text.slice(range.from, range.to);
        }
        // One level: an embed in the embedded note is a link.
        const { embedNote: _, ...inner } = note.handlers;
        if (mountReading) this.child = mountReading(body, text, inner);
      },
      () => missing(body, `Couldn't load “${this.target}”`),
    );
    return box;
  }
  destroy() {
    this.gone = true;
    this.child?.destroy();
    this.child = null;
  }
  ignoreEvent() {
    return true;
  }
}

/**
 * Scrolls to a heading ("Mål", "mål", GitHub's "#m%C3%A5l") or block
 * ("^id") of the note and lights it up. False when there is none.
 */
export function revealAnchor(view: EditorView, anchor: string): boolean {
  const pos = findAnchor(view.state, anchor);
  if (pos === undefined) return false;
  jumpTo(view, pos);
  return true;
}

const bullet = Decoration.replace({ widget: new BulletWidget() });
const hidden = Decoration.replace({});
const checkbox = (checked: boolean, status?: string) =>
  Decoration.replace({ widget: new CheckboxWidget(checked, status) });

/** What images and embeds need besides their specs. */
export interface MediaContext {
  handlers?: PreviewHandlers;
  /** Bumped when the vault's files (images) or other notes (embeds) change. */
  epoch?: { files: number; notes: number };
  /** Files preview (canPreview): a link chip of one offers "Show preview". */
  previews?: boolean;
  /** Reading mode: images open on a click instead of getting a button. */
  reading?: boolean;
}

/** Turns specs into a sorted decoration set. */
export function toDecorations(specs: DecoSpec[], ctx: MediaContext = {}): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  const epoch = ctx.epoch ?? { files: 0, notes: 0 };
  for (const s of specs) {
    if (
      s.type === "widget" &&
      (s.widget === "image" ||
        s.widget === "embed" ||
        s.widget === "file" ||
        s.widget === "preview")
    ) {
      let widget: WidgetType;
      const kind = s.widget === "preview" ? previewKind(s.src ?? "") : undefined;
      if (kind) {
        widget = new PreviewWidget(
          s.src ?? "",
          !!s.wiki,
          s.label ?? "",
          kind,
          epoch.files,
          ctx.handlers ?? {},
        );
      } else if (s.widget === "file" || s.widget === "preview") {
        widget = new FileWidget(
          s.src ?? "",
          !!s.wiki,
          s.label ?? "",
          !!s.block,
          epoch.files,
          ctx.handlers ?? {},
          !!ctx.previews,
        );
      } else if (s.widget === "image") {
        let url = ctx.handlers?.resolveAsset?.(s.src ?? "", !!s.wiki) ?? null;
        if (url && epoch.files) url += `${url.includes("?") ? "&" : "?"}v=${epoch.files}`;
        widget = new ImageWidget(
          s.src ?? "",
          !!s.wiki,
          url,
          s.alt ?? "",
          s.width,
          !!s.block,
          ctx.handlers?.onImageOpen,
          !!ctx.reading,
        );
      } else {
        widget = new EmbedWidget(s.src ?? "", s.heading, epoch.notes, ctx.handlers ?? {});
      }
      ranges.push(
        s.after
          ? Decoration.widget({ widget, side: 1 }).range(s.to)
          : Decoration.replace({ widget }).range(s.from, s.to),
      );
      continue;
    }
    switch (s.type) {
      case "hide":
        ranges.push(hidden.range(s.from, s.to));
        break;
      case "mark":
        ranges.push(Decoration.mark({ class: s.class, attributes: s.attrs }).range(s.from, s.to));
        break;
      case "line":
        ranges.push(
          Decoration.line({
            class: s.class,
            attributes: s.style ? { style: s.style } : undefined,
          }).range(s.from),
        );
        break;
      case "widget":
        if (s.widget === "break") {
          ranges.push(br.range(s.from, s.to));
        } else if (s.widget === "text") {
          ranges.push(
            Decoration.replace({ widget: new TextWidget(s.label ?? "") }).range(s.from, s.to),
          );
        } else if (s.widget === "footnote" || s.widget === "footnote-label") {
          const widget = new FootnoteWidget(
            s.footnote ?? "",
            s.label ?? "",
            s.widget === "footnote-label",
            s.note,
          );
          ranges.push(Decoration.replace({ widget }).range(s.from, s.to));
        } else if (s.widget === "callout") {
          const widget = new CalloutWidget(s.callout ?? "note", s.label);
          ranges.push(Decoration.replace({ widget }).range(s.from, s.to));
        } else {
          ranges.push(
            (s.widget === "bullet" ? bullet : checkbox(!!s.checked, s.status)).range(s.from, s.to),
          );
        }
        break;
    }
  }
  return Decoration.set(ranges, true);
}

/**
 * Whether a click on a wikilink asks for a new tab: the middle button,
 * or ⌘/Ctrl where the link is rendered (on the line being edited,
 * ⌘/Ctrl-click is how a link opens at all).
 */
export function wikilinkNewTab(
  e: { button: number; metaKey: boolean; ctrlKey: boolean },
  onSourceLine: boolean,
): boolean {
  return e.button === 1 || (!onSourceLine && e.button === 0 && (e.metaKey || e.ctrlKey));
}

/** The images of a note and which one was opened. */
export interface ImageGallery {
  images: { src: string; wiki: boolean; alt: string }[];
  index: number;
}

export interface PreviewHandlers {
  /**
   * A click on a rendered [[wikilink]]. `newTab`: ⌘/Ctrl-click on a
   * rendered line, or the middle button; a host with URLs (the web) opens
   * the note in a new tab, others open it as usual.
   */
  onWikilink?: (target: string, heading?: string, opts?: { newTab: boolean }) => void;
  /** A click on a rendered #tag. */
  onTag?: (tag: string) => void;
  /** A click on a rendered link or URL. */
  onLink?: (href: string) => void;
  /**
   * The URL of an image in the note: src as written in ![](src), or an
   * embed's target from ![[src]] (wiki). Null when it can't be shown.
   * Without it, images are links.
   */
  resolveAsset?: (src: string, wiki: boolean) => string | null;
  /**
   * A rendered image asked to open full screen: a click in Reading mode, the
   * button or a double-click in Live. `gallery` is every image of the note
   * in reading order, with the one clicked. Without it, images do not open.
   */
  onImageOpen?: (src: string, wiki: boolean, gallery?: ImageGallery) => void;
  /** The note ![[target#heading]] embeds, or null. Without it, embeds are links. */
  embedNote?: (target: string, heading?: string) => Promise<EmbeddedNote | null>;
  /**
   * Saves a file pasted or dropped into the note and resolves to the
   * markdown that shows or links it, or null. Without it, pasting a file
   * does what the browser does.
   */
  onAttach?: (file: File) => Promise<string | null>;
  /**
   * The vault file a link ([x](src)) or embed (![[src]], wiki) names, with
   * its size; null when there is none. With onOpenFile, links to the
   * vault's other files (not notes, not images) show as file chips.
   */
  fileInfo?: (src: string, wiki: boolean) => Promise<FileInfo | null>;
  /** A click on a file chip: open (desktop) or download (web) the file. */
  onOpenFile?: (path: string) => void;
  /** What onOpenFile does, for the card's button: "Open" (default) or "Download". */
  openLabel?: string;
  /**
   * Reads a vault file (its first `limit` bytes) for a preview card. With
   * fileUrl, embeds of files that preview (previewKind) show as cards.
   */
  readFile?: (path: string, limit?: number) => Promise<ArrayBuffer>;
  /** The URL <audio> and <video> in a preview card load a vault file from. */
  fileUrl?: (path: string) => string;
  /**
   * Whether an embedded HTML file may run its scripts on this device,
   * pinned to the SHA-256 of its bytes. Without it, they never run.
   */
  htmlTrust?: HtmlTrust;
  /** An HTML card's "Full screen". Without it, the card has no such button. */
  onHtmlFullScreen?: (path: string) => void;
}

/** Which HTML files may run scripts here, by vault path and the hash of their bytes. */
export interface HtmlTrust {
  allowed(path: string, hash: string): boolean;
  /** Allows (on) or stops (off) the scripts of the file at this hash. */
  set(path: string, hash: string, on: boolean): void;
}

/** Whether embedded files show as preview cards with these handlers. */
const canPreview = (h: PreviewHandlers) =>
  !!(h.fileInfo && h.onOpenFile && h.readFile && h.fileUrl);

const refresh = StateEffect.define<{ files: boolean; notes: boolean }>();

/** How often the vault's files and notes changed, for images and embeds to reload. */
const epochs = StateField.define<{ files: number; notes: number }>({
  create: () => ({ files: 0, notes: 0 }),
  update(value, tr) {
    let out = value;
    for (const e of tr.effects)
      if (e.is(refresh))
        out = {
          files: out.files + (e.value.files ? 1 : 0),
          notes: out.notes + (e.value.notes ? 1 : 0),
        };
    return out;
  },
});

/**
 * Tells a mounted editor that the vault's images (files) or other notes
 * (notes) changed: images and embeds load again.
 */
export function refreshMedia(view: EditorView, changed: { files?: boolean; notes?: boolean }) {
  if (!changed.files && !changed.notes) return;
  view.dispatch({ effects: refresh.of({ files: !!changed.files, notes: !!changed.notes }) });
}

const addPending = StateEffect.define<{ id: number; pos: number }>();
const endPending = StateEffect.define<number>();

/** Where pasted files go while they upload, kept in place through edits. */
const pending = StateField.define<ReadonlyMap<number, number>>({
  create: () => new Map(),
  update(value, tr) {
    let out = value;
    if (tr.docChanged) {
      const next = new Map<number, number>();
      for (const [id, pos] of value) next.set(id, tr.changes.mapPos(pos, 1));
      out = next;
    }
    for (const e of tr.effects) {
      if (e.is(addPending)) out = new Map(out).set(e.value.id, e.value.pos);
      if (e.is(endPending)) {
        const next = new Map(out);
        next.delete(e.value);
        out = next;
      }
    }
    return out;
  },
});

let pendingId = 0;

/**
 * The files a paste or drop brings. A paste that also carries other text
 * than the files' names (an app that puts both on the clipboard) is text,
 * unless every file is an image (a screenshot from a browser).
 */
export function droppedFiles(data: DataTransfer | null, kind: "paste" | "drop"): File[] {
  const files = [...(data?.files ?? [])];
  if (!files.length || kind === "drop") return files;
  if (files.every((f) => f.type.startsWith("image/"))) return files;
  const text = data?.types.includes("text/plain") ? data.getData("text/plain") : "";
  const names = new Set(files.map((f) => f.name));
  const other = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !names.has(l) && !names.has(l.split(/[\\/]/).pop() ?? l));
  return other.length ? [] : files;
}

/**
 * Puts inserted file markdown on a line of its own: a newline before it
 * when text precedes pos on its line, and after it when text follows, so
 * a link never runs into the words around it.
 */
export function ownLine(doc: string, pos: number, text: string): string {
  const before = pos > 0 && doc[pos - 1] !== "\n" ? "\n" : "";
  const after = pos < doc.length && doc[pos] !== "\n" ? "\n" : "";
  return before + text + after;
}

/** Uploads files and inserts their markdown where they were put, one per line. */
async function insertFiles(
  view: EditorView,
  files: File[],
  attach: (file: File) => Promise<string | null>,
  at: { from: number; to: number },
  userEvent: string,
  lead = "",
) {
  const id = ++pendingId;
  view.dispatch({
    changes: at.to > at.from ? { from: at.from, to: at.to } : undefined,
    effects: addPending.of({ id, pos: at.from }),
  });
  const results: (string | null)[] = [];
  for (const f of files) results.push(await attach(f).catch(() => null));
  const joined = results.filter(Boolean).join("\n");
  if (!view.dom.isConnected) return;
  const pos = view.state.field(pending, false)?.get(id) ?? view.state.selection.main.head;
  const text = joined
    ? lead
      ? lead + joined
      : ownLine(view.state.doc.toString(), pos, joined)
    : "";
  view.dispatch({
    ...(text
      ? { changes: { from: pos, insert: text }, selection: { anchor: pos + text.length } }
      : {}),
    effects: endPending.of(id),
    userEvent,
  });
}

/**
 * Uploads picked files (onAttach, "Attach file…") and inserts their
 * markdown at the cursor, or on a line of their own at the end of the
 * note when it has no cursor (never focused, or Reading mode).
 */
export function attachFiles(view: EditorView, files: File[], handlers: PreviewHandlers) {
  const attach = handlers.onAttach;
  if (!attach || !files.length) return;
  const { from, to, head } = view.state.selection.main;
  const doc = view.state.doc;
  const noCursor = view.state.readOnly || (!view.hasFocus && head === 0 && doc.length > 0);
  if (!noCursor) {
    void insertFiles(view, files, attach, { from, to }, "input.paste");
    return;
  }
  const lead = doc.length === 0 ? "" : doc.sliceString(doc.length - 1) === "\n" ? "\n" : "\n\n";
  void insertFiles(view, files, attach, { from: doc.length, to: doc.length }, "input.paste", lead);
}

/** Pasting or dropping files saves them (onAttach) and links them. */
export function attachments(handlers: PreviewHandlers): Extension {
  const attach = handlers.onAttach;
  if (!attach) return [];
  return [
    pending,
    EditorView.domEventHandlers({
      paste(event, view) {
        const files = droppedFiles(event.clipboardData, "paste");
        if (!files.length || view.state.readOnly) return false;
        event.preventDefault();
        const { from, to } = view.state.selection.main;
        void insertFiles(view, files, attach, { from, to }, "input.paste");
        return true;
      },
      drop(event, view) {
        const files = droppedFiles(event.dataTransfer, "drop");
        if (!files.length || view.state.readOnly) return false;
        event.preventDefault();
        const pos =
          view.posAtCoords({ x: event.clientX, y: event.clientY }) ??
          view.state.selection.main.head;
        void insertFiles(view, files, attach, { from: pos, to: pos }, "input.drop");
        return true;
      },
    }),
  ];
}

/** The live-preview extension: decorations plus clickable widgets. */
export function livePreview(
  handlers: PreviewHandlers = {},
  opts: { reading?: boolean } = {},
): Extension {
  const reading = !!opts.reading;
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.selectionSet ||
          u.viewportChanged ||
          u.focusChanged ||
          u.startState.field(epochs) !== u.state.field(epochs)
        )
          this.decorations = this.build(u.view);
      }
      build(view: EditorView) {
        return toDecorations(
          previewSpecs(view.state, {
            // Reading mode has no cursor line: every marker is hidden.
            activeLines: reading ? new Set<number>() : activeLines(view.state, view.hasFocus),
            reading,
            ranges: view.visibleRanges,
            images: !!handlers.resolveAsset,
            embeds: !!handlers.embedNote,
            files: !!(handlers.fileInfo && handlers.onOpenFile),
            previews: canPreview(handlers),
          }),
          { handlers, epoch: view.state.field(epochs), previews: canPreview(handlers), reading },
        );
      }
    },
    { decorations: (v) => v.decorations },
  );

  const clicks = EditorView.domEventHandlers({
    mousedown(event, view) {
      const target = event.target as HTMLElement;
      const box = target.closest(".cm-task-checkbox");
      if (box) {
        const pos = view.posAtDOM(box);
        const change = toggleTaskAt(view.state, pos);
        if (change) view.dispatch({ changes: change, userEvent: "input.toggle" });
        event.preventDefault();
        return true;
      }
      // A footnote jumps to its definition, and a definition's number
      // back to the first reference.
      const note = target.closest<HTMLElement>("[data-footnote], [data-footnote-def]");
      if (note && event.button === 0) {
        const fn = footnotes(view.state);
        const pos = note.dataset.footnote
          ? fn.defs.get(note.dataset.footnote)
          : fn.refs.get(note.dataset.footnoteDef!);
        if (pos !== undefined) {
          jumpTo(view, pos);
          event.preventDefault();
          return true;
        }
      }
      // Rendered links open on click; on the line being edited (where
      // the source shows) they need ⌘/Ctrl, so clicking still places
      // the cursor.
      const clickable = target.closest<HTMLElement>("[data-wikilink], [data-tag], [data-href]");
      if (!clickable) return false;
      const lineNo = view.state.doc.lineAt(view.posAtDOM(clickable)).number;
      const onSourceLine = !reading && activeLines(view.state, view.hasFocus).has(lineNo);
      if (onSourceLine && !(event.metaKey || event.ctrlKey)) return false;
      const wl = target.closest<HTMLElement>("[data-wikilink]");
      // [[#Heading]] and [[#^id]]: this note.
      if (wl && !wl.dataset.wikilink && wl.dataset.heading) {
        revealAnchor(view, wl.dataset.heading);
        event.preventDefault();
        return true;
      }
      if (wl && handlers.onWikilink) {
        const newTab = wikilinkNewTab(event, onSourceLine);
        handlers.onWikilink(wl.dataset.wikilink!, wl.dataset.heading, { newTab });
        event.preventDefault();
        return true;
      }
      const tag = target.closest<HTMLElement>("[data-tag]");
      if (tag && handlers.onTag) {
        handlers.onTag(tag.dataset.tag!);
        event.preventDefault();
        return true;
      }
      const link = target.closest<HTMLElement>("[data-href]");
      // [text](#heading): this note.
      if (link?.dataset.href!.startsWith("#")) {
        revealAnchor(view, link.dataset.href!.slice(1));
        event.preventDefault();
        return true;
      }
      if (link && handlers.onLink) {
        handlers.onLink(link.dataset.href!);
        event.preventDefault();
        return true;
      }
      return false;
    },
  });

  // A click on a rendered table puts the cursor at the end of that cell,
  // which shows the table's source (Live only).
  const tableClicks = EditorView.domEventHandlers({
    mousedown(event, view) {
      if (reading || event.button !== 0) return false;
      const target = event.target as HTMLElement;
      const wrap = target.closest<HTMLElement>(".cm-table-widget");
      if (!wrap) return false;
      const cell = target.closest<HTMLElement>("[data-offset]");
      const start = view.posAtDOM(wrap);
      const anchor = cell ? start + Number(cell.dataset.offset) : view.state.doc.lineAt(start).to;
      view.dispatch({ selection: { anchor }, scrollIntoView: true, userEvent: "select.pointer" });
      view.focus();
      event.preventDefault();
      return true;
    },
  });

  return [
    epochs,
    focused,
    flash,
    EditorView.focusChangeEffect.of((_, focusing) => setFocused.of(focusing)),
    tablesField(reading),
    plugin,
    clicks,
    tableClicks,
  ];
}
