import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  Annotation,
  Compartment,
  EditorState,
  type Extension,
  Transaction,
} from "@codemirror/state";
import {
  drawSelection,
  dropCursor,
  EditorView,
  keymap,
  placeholder as placeholderExt,
} from "@codemirror/view";
import {
  codeHighlight,
  modeCompartment,
  modeExtensions,
  rememberHandlers,
  type EditorMode,
} from "./mode.ts";
import type { FindPreset } from "./find.ts";
import { type PreviewHandlers, setEmbedMount } from "./preview.ts";
import { notaSyntax } from "./syntax.ts";
import { notaTheme } from "./theme.ts";

export {
  activeLines,
  calloutKind,
  decodeEntity,
  findAnchor,
  findSection,
  footnotes,
  headingSlug,
  imageSpecs,
  isVaultFile,
  previewSpecs,
  tableSpecs,
  toggleEmbedAt,
  toggleTaskAt,
  type CalloutKind,
  type DecoSpec,
  type Footnotes,
  type ImageRef,
  type PreviewOptions,
  type TableSpec,
} from "./decorations.ts";
export {
  codeHighlight,
  EDITOR_MODES,
  isEditorMode,
  modeExtensions,
  setEditorMode,
  sourceHighlight,
  type EditorMode,
} from "./mode.ts";
export {
  attachFiles,
  attachments,
  droppedFiles,
  ownLine,
  fileKind,
  formatSize,
  livePreview,
  refreshMedia,
  revealAnchor,
  toDecorations,
  toggleFileEmbed,
  type EmbeddedNote,
  type FileInfo,
  type FileKind,
  type MediaContext,
  type PreviewContext,
  type ImageGallery,
  type HtmlTrust,
  type PreviewHandlers,
  type PreviewRender,
  wikilinkNewTab,
} from "./preview.ts";
export { previewKind, type PreviewKind } from "./previewKind.ts";
export {
  HTML_LIMIT,
  htmlDocument,
  htmlFrameAttrs,
  htmlHash,
  htmlNavigate,
  htmlNavState,
  htmlSource,
  type HtmlNavState,
} from "./previews/html.ts";
export { findTags, notaSyntax, parseWikilink, tagLength, type Wikilink } from "./syntax.ts";
export { notaTheme } from "./theme.ts";
export { selectionText, textEdit, type EditorSelectionText } from "./text.ts";
export type { EditorView } from "@codemirror/view";
export type { FindPreset } from "./find.ts";

/**
 * Markdown with GFM and Nota's wikilinks and tags. Code in fenced blocks
 * is parsed in its language, which loads when a block first uses it.
 */
export const notaMarkdown = () =>
  markdown({
    base: markdownLanguage,
    extensions: [notaSyntax],
    codeLanguages: languages,
    addKeymap: false,
  });

/** Extensions shared by every editor instance (no DOM handlers). */
export const extensions: Extension[] = [notaMarkdown(), EditorView.lineWrapping];

/** A parsed state of some markdown, without a view: to read a note's structure (its images). */
export function docState(doc: string): EditorState {
  const state = EditorState.create({ doc, extensions });
  ensureSyntaxTree(state, doc.length, 200);
  return state.update({}).state;
}

/**
 * Under a finger, scrolling to the caret leaves room for the page's
 * sticky top bar above and a little air above the keyboard below;
 * nothing changes with a mouse.
 */
export const touchScrollMargins = EditorView.scrollMargins.of(() =>
  typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches
    ? { top: 64, bottom: 32 }
    : null,
);

const findCompartment = new Compartment();
const findLoaded = new WeakSet<EditorView>();

/**
 * Opens the find bar (⌘F), or find and replace (⌥⌘F; Ctrl+H on Linux).
 * The search code loads the first time; in Reading mode there is no
 * replace row.
 */
export async function openFind(
  view: EditorView,
  replace = false,
  preset?: FindPreset,
): Promise<void> {
  const find = await import("./find.ts");
  if (!findLoaded.has(view)) {
    findLoaded.add(view);
    view.dispatch({ effects: findCompartment.reconfigure(find.findExtension) });
  }
  find.open(view, replace, preset);
}

const findKeys = keymap.of([
  {
    key: "Mod-f",
    run: (v) => (void openFind(v), true),
  },
  {
    key: "Mod-Alt-f",
    linux: "Ctrl-h",
    run: (v) => (void openFind(v, true), true),
  },
]);

/** Marks a transaction that came from outside (a reload), not typing. */
export const external = Annotation.define<boolean>();

export interface EditorOptions extends PreviewHandlers {
  doc: string;
  /** Called with the whole text after every edit made in the editor. */
  onChange?: (doc: string) => void;
  placeholder?: string;
  /** How the note is shown; "live" when absent. Change it with setEditorMode. */
  mode?: EditorMode;
  /** More extensions, e.g. from plugins. */
  extensions?: Extension[];
}

/** Mounts Nota's live-preview markdown editor in parent. */
export function createEditor(parent: HTMLElement, opts: EditorOptions): EditorView {
  const { doc, onChange, placeholder, mode = "live", extensions: extra = [], ...handlers } = opts;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        history(),
        drawSelection(),
        dropCursor(),
        closeBrackets(),
        findKeys,
        findCompartment.of([]),
        keymap.of([
          ...markdownKeymap,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        ...extensions,
        EditorView.contentAttributes.of({
          spellcheck: "true",
          autocorrect: "on",
          autocapitalize: "sentences",
        }),
        placeholder ? placeholderExt(placeholder) : [],
        modeCompartment.of(modeExtensions(mode, handlers)),
        notaTheme,
        syntaxHighlighting(codeHighlight),
        touchScrollMargins,
        EditorView.updateListener.of((u) => {
          if (!u.docChanged || !onChange) return;
          if (u.transactions.every((tr) => tr.annotation(external))) return;
          onChange(u.state.doc.toString());
        }),
        ...extra,
      ],
    }),
  });
  rememberHandlers(view, handlers);
  return view;
}

// ![[Note]] shows the note in a read-only editor of its own.
setEmbedMount(
  (parent, doc, handlers) => createEditor(parent, { doc, mode: "reading", ...handlers }),
  notaMarkdown(),
);

/**
 * Replaces the editor's text with text from outside (the file changed
 * on disk), keeping the cursor where it can. It does not count as an
 * edit: no onChange, no undo step.
 */
export function replaceDoc(view: EditorView, text: string) {
  const cur = view.state.doc.toString();
  if (cur === text) return;
  // Only replace the part that differs, so the cursor and scroll stay.
  let start = 0;
  while (start < cur.length && start < text.length && cur[start] === text[start]) start++;
  let endCur = cur.length;
  let endNew = text.length;
  while (endCur > start && endNew > start && cur[endCur - 1] === text[endNew - 1]) {
    endCur--;
    endNew--;
  }
  view.dispatch({
    changes: { from: start, to: endCur, insert: text.slice(start, endNew) },
    annotations: [external.of(true), Transaction.addToHistory.of(false)],
  });
}
