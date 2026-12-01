import { EditorView } from "@codemirror/view";

// The editor's look, in the app's CSS variables (packages/ui/styles.css)
// with fallbacks, so it follows light and dark mode with the rest.

const v = (name: string, fallback: string) => `var(--${name}, ${fallback})`;
/** A theme's Markdown colour (--md-*), else the app token it refines. */
const md = (name: string, token: string, fallback: string) =>
  `var(--md-${name}, ${v(token, fallback)})`;
const mono = 'ui-monospace, "JetBrains Mono", SFMono-Regular, Menlo, monospace';
const check =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='black' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.5 8.5l3 3 6-7'/%3E%3C/svg%3E\")";

/** A Lucide icon as a mask (black strokes; the colour comes from the element). */
const icon = (paths: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${paths}</svg>`,
  )}")`;
const CALLOUT_ICONS = {
  note: icon("<circle cx='12' cy='12' r='10'/><path d='M12 16v-4'/><path d='M12 8h.01'/>"),
  tip: icon(
    "<path d='M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5'/><path d='M9 18h6'/><path d='M10 22h4'/>",
  ),
  important: icon(
    "<path d='M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'/><path d='M12 7v2'/><path d='M12 13h.01'/>",
  ),
  warning: icon(
    "<path d='m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3'/><path d='M12 9v4'/><path d='M12 17h.01'/>",
  ),
  caution: icon(
    "<path d='M12 16h.01'/><path d='M12 8v4'/><path d='M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z'/>",
  ),
};
// Lucide's file icons, one per FileKind (preview.ts).
const FILE_SHEET =
  "<path d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/>";
const FILE_ICONS = {
  generic: icon(FILE_SHEET),
  pdf: icon(`${FILE_SHEET}<path d='M10 9H8'/><path d='M16 13H8'/><path d='M16 17H8'/>`),
  doc: icon(`${FILE_SHEET}<path d='M10 9H8'/><path d='M16 13H8'/><path d='M16 17H8'/>`),
  sheet: icon(
    `${FILE_SHEET}<path d='M8 13h2'/><path d='M14 13h2'/><path d='M8 17h2'/><path d='M14 17h2'/>`,
  ),
  slides: icon(`${FILE_SHEET}<rect width='8' height='6' x='8' y='12' rx='1'/>`),
  archive: icon(
    "<path d='M10 12v-1'/><path d='M10 18v-2'/><path d='M10 7V6'/><path d='M14 2v4a2 2 0 0 0 2 2h4'/><path d='M15.5 22H18a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v16a2 2 0 0 0 .274 1.01'/><circle cx='10' cy='20' r='2'/>",
  ),
  audio: icon(`${FILE_SHEET}<circle cx='10' cy='16' r='2'/><path d='M12 16v-5l3 1'/>`),
  video: icon(`${FILE_SHEET}<path d='m10 11 5 3-5 3v-6Z'/>`),
};
// The buttons on file chips and preview cards (Lucide).
const ACTION_ICONS = {
  preview: icon(
    "<path d='M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0'/><circle cx='12' cy='12' r='3'/>",
  ),
  link: icon(
    "<path d='M9 17H7A5 5 0 0 1 7 7h2'/><path d='M15 7h2a5 5 0 1 1 0 10h-2'/><path d='M8 12h8'/>",
  ),
  open: icon(
    "<path d='M15 3h6v6'/><path d='M10 14 21 3'/><path d='M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'/>",
  ),
  download: icon(
    "<path d='M12 15V3'/><path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'/><path d='m7 10 5 5 5-5'/>",
  ),
};
const actionIcons = Object.fromEntries(
  Object.entries(ACTION_ICONS).map(([action, url]) => [
    `.cm-file-action[data-action="${action}"]::before`,
    { maskImage: url, WebkitMaskImage: url },
  ]),
);
const fileIcons = Object.fromEntries(
  Object.entries(FILE_ICONS).map(([kind, url]) => [
    `.cm-file-icon[data-kind="${kind}"]`,
    { maskImage: url, WebkitMaskImage: url },
  ]),
);
const calloutIcons = Object.fromEntries(
  Object.entries(CALLOUT_ICONS).map(([kind, url]) => [
    `.cm-callout-icon[data-callout="${kind}"]`,
    { maskImage: url, WebkitMaskImage: url },
  ]),
);

export const notaTheme = EditorView.theme({
  "&": {
    fontSize: "15px",
    color: v("text", "#2a2c31"),
    backgroundColor: "transparent",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "inherit",
    lineHeight: "1.65",
    overflow: "visible",
  },
  ".cm-content": {
    padding: "0 0 40vh",
    caretColor: v("ink", "#1e7363"),
  },
  ".cm-line": { padding: "0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: v("ink", "#1e7363"), borderLeftWidth: "1.5px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: `color-mix(in srgb, ${v("ink", "#1e7363")} 22%, transparent) !important`,
  },
  ".cm-placeholder": { color: v("faint", "#9ca0a8") },

  // Headings: sized, with room above. Title-like h1, quieter h2–h6.
  ".cm-h": {
    fontWeight: "650",
    color: md("heading", "foreground", "#1d1f24"),
    letterSpacing: "-0.01em",
  },
  ".cm-h1": {
    fontSize: "1.6em",
    lineHeight: "1.3",
    paddingTop: "0.6em !important",
    letterSpacing: "-0.02em",
    fontWeight: "700",
  },
  ".cm-h2": { fontSize: "1.15em", lineHeight: "1.4", paddingTop: "0.35em !important" },
  ".cm-h3": { fontSize: "1.05em", paddingTop: "0.3em !important" },
  ".cm-h4, .cm-h5, .cm-h6": {
    fontSize: "1em",
    paddingTop: "0.5em !important",
    color: md("heading", "muted-foreground", "#6b6f78"),
  },

  ".cm-strong": { fontWeight: "650", color: md("bold", "foreground", "#1d1f24") },
  ".cm-em": { fontStyle: "italic", color: "var(--md-italic, inherit)" },
  ".cm-strike": { textDecoration: "line-through", color: v("faint", "#9ca0a8") },
  ".cm-inline-code": {
    fontFamily: mono,
    fontSize: "0.86em",
    color: "var(--md-code, inherit)",
    backgroundColor: v("code", "#f1f1ee"),
    borderRadius: "4px",
    padding: "0.1em 0.35em",
  },
  ".cm-marker": { color: v("faint", "#9ca0a8") },

  ".cm-wikilink, .cm-link": {
    color: md("link", "ink", "#1e7363"),
    textDecoration: "underline",
    textDecorationColor: `color-mix(in srgb, ${md("link", "ink", "#1e7363")} 32%, transparent)`,
    textUnderlineOffset: "3px",
    cursor: "pointer",
  },
  ".cm-tag": {
    color: md("tag", "ink-strong", "#2f40b3"),
    backgroundColor: v("ink-soft", "#e6f3f0"),
    borderRadius: "5px",
    padding: "0.05em 0.3em",
    fontSize: "0.9em",
    cursor: "pointer",
  },

  // ==Highlight==: a marker-pen tint behind the text, which keeps its colour.
  ".cm-highlight": {
    backgroundColor: `var(--md-highlight, color-mix(in srgb, ${v("warning", "#e2a93b")} 30%, transparent))`,
    borderRadius: "3px",
    padding: "0.1em 0",
    boxDecorationBreak: "clone",
    WebkitBoxDecorationBreak: "clone",
  },

  // Footnotes: references are raised numbers in the link colour, and
  // definitions are quiet, smaller lines.
  ".cm-footnote-ref": {
    color: md("link", "ink", "#1e7363"),
    fontSize: "0.75em",
    lineHeight: "0",
    verticalAlign: "super",
    padding: "0 0.1em",
    cursor: "pointer",
  },
  // [label]: url definitions, quiet like footnote definitions.
  ".cm-linkref": { fontSize: "0.9em", color: v("muted-foreground", "#6b6f78") },
  // ^[inline footnotes]: the number, and the text in a bubble above it.
  ".cm-footnote-inline": { color: v("muted-foreground", "#6b6f78") },
  ".cm-footnote-ref[tabindex]": { position: "relative", outline: "none" },
  ".cm-footnote-pop": {
    display: "none",
    position: "absolute",
    bottom: "calc(100% + 4px)",
    left: "50%",
    transform: "translateX(-50%)",
    width: "max-content",
    maxWidth: "280px",
    padding: "6px 10px",
    borderRadius: "6px",
    backgroundColor: v("surface", "#ffffff"),
    boxShadow: v("shadow-pop", "0 4px 16px rgba(0,0,0,0.15)"),
    color: v("text", "#2a2c31"),
    fontSize: "13px",
    lineHeight: "1.45",
    fontWeight: "400",
    whiteSpace: "normal",
    zIndex: "10",
  },
  ".cm-footnote-ref:hover .cm-footnote-pop, .cm-footnote-ref:focus .cm-footnote-pop": {
    display: "block",
  },
  ".cm-footnote-source": { color: v("faint", "#9ca0a8") },
  ".cm-footnote-def": {
    fontSize: "0.9em",
    color: v("muted-foreground", "#6b6f78"),
  },
  ".cm-footnote-label": {
    color: md("link", "ink", "#1e7363"),
    fontVariantNumeric: "tabular-nums",
    marginRight: "0.4em",
    cursor: "pointer",
  },
  ".cm-footnote-flash": {
    backgroundColor: v("ink-soft", "#e6f3f0"),
    transition: "background-color 0.3s",
  },

  // One 3px border per level (--quote-depth, 1 when unset), 14px apart.
  ".cm-quote": {
    backgroundImage: `repeating-linear-gradient(to right, ${v("hairline", "#e7e7e4")} 0 3px, transparent 3px 14px)`,
    backgroundSize: "calc(var(--quote-depth, 1) * 14px - 11px) 100%",
    backgroundRepeat: "no-repeat",
    paddingLeft: "calc(var(--quote-depth, 1) * 14px + 3px) !important",
    color: md("quote", "muted-foreground", "#6b6f78"),
  },
  // Callouts: a quote with "[!type]" on its first line. The colour is
  // --callout, per kind; tip and warning use the code colours for strings
  // and numbers, which every theme keeps readable.
  ".cm-callout": {
    borderLeft: "3px solid var(--callout)",
    backgroundColor: "color-mix(in srgb, var(--callout) 8%, transparent)",
    padding: "0 14px !important",
  },
  ".cm-callout-note": { "--callout": md("callout-note", "ink", "#1e7363") },
  ".cm-callout-tip": {
    "--callout": `var(--md-callout-tip, var(--md-syntax-string, ${v("success", "#24703a")}))`,
  },
  ".cm-callout-important": { "--callout": md("callout-important", "ink-strong", "#175c4f") },
  ".cm-callout-warning": {
    "--callout": `var(--md-callout-warning, var(--md-syntax-number, ${v("warning", "#a0540a")}))`,
  },
  ".cm-callout-caution": { "--callout": md("callout-caution", "danger", "#d4483b") },
  ".cm-callout-first": {
    paddingTop: "6px !important",
    borderTopRightRadius: "6px",
  },
  ".cm-callout-last": {
    paddingBottom: "6px !important",
    borderBottomRightRadius: "6px",
  },
  ".cm-callout-title": { fontWeight: "600", color: "var(--callout)" },
  ".cm-callout-title .cm-marker": { fontWeight: "400" },
  ".cm-callout-icon": {
    display: "inline-block",
    width: "16px",
    height: "16px",
    marginRight: "6px",
    verticalAlign: "-3px",
    backgroundColor: "currentColor",
    maskSize: "16px 16px",
    maskRepeat: "no-repeat",
    WebkitMaskSize: "16px 16px",
    WebkitMaskRepeat: "no-repeat",
  },
  ...calloutIcons,

  ".cm-hr": { position: "relative", height: "1.65em" },
  ".cm-hr::after": {
    content: '""',
    position: "absolute",
    left: "0",
    right: "0",
    top: "50%",
    borderTop: `1px solid ${v("hairline", "#e7e7e4")}`,
  },
  ".cm-hr-source": { color: v("faint", "#9ca0a8") },
  // The inline HTML Nota formats (<kbd>, <sup> …); none of it renders as HTML.
  ".cm-kbd": {
    fontFamily: mono,
    fontSize: "0.85em",
    padding: "0.05em 0.4em",
    border: `1px solid ${v("hairline", "#e7e7e4")}`,
    borderBottomWidth: "2px",
    borderRadius: "4px",
    backgroundColor: v("code", "#f1f1ee"),
  },
  ".cm-sup": { fontSize: "0.75em", verticalAlign: "super", lineHeight: "0" },
  ".cm-sub": { fontSize: "0.75em", verticalAlign: "sub", lineHeight: "0" },
  ".cm-underline": { textDecoration: "underline", textUnderlineOffset: "3px" },
  ".cm-small": { fontSize: "0.85em" },
  ".cm-break": { display: "block" },
  ".cm-block-id": { color: v("faint", "#9ca0a8"), fontSize: "0.85em" },
  ".cm-comment": { color: v("faint", "#9ca0a8") },
  ".cm-comment-hidden": { fontSize: "0", lineHeight: "0" },
  ".cm-setext-underline": { lineHeight: "0.6", fontSize: "0.6em" },

  ".cm-codeblock": {
    fontFamily: mono,
    fontSize: "13.5px",
    lineHeight: "1.55",
    backgroundColor: v("code", "#f1f1ee"),
    padding: "0 14px !important",
  },
  ".cm-codeblock-first": {
    borderTopLeftRadius: "8px",
    borderTopRightRadius: "8px",
    paddingTop: "8px !important",
  },
  ".cm-codeblock-last": {
    borderBottomLeftRadius: "8px",
    borderBottomRightRadius: "8px",
    paddingBottom: "8px !important",
  },
  ".cm-fence": { color: v("faint", "#9ca0a8") },

  // Images and embedded notes: alone on a line they're blocks, in text
  // they sit on the line. Never wider than the column.
  ".cm-image img": {
    display: "inline-block",
    maxWidth: "100%",
    height: "auto",
    verticalAlign: "bottom",
    borderRadius: "4px",
  },
  // inline-block, not block: a block in a line adds a line box above
  // and below it.
  ".cm-image-block": {
    display: "inline-block",
    width: "100%",
    padding: "0.3em 0",
    verticalAlign: "bottom",
  },
  ".cm-image-block img": { display: "block" },
  ".cm-image-block.cm-media-missing": { width: "auto" },
  ".cm-image-source": { color: v("faint", "#9ca0a8") },
  ".cm-media-missing": {
    display: "inline-block",
    padding: "2px 8px",
    borderRadius: "4px",
    border: `1px dashed ${md("table-border", "hairline", "#e7e7e4")}`,
    color: v("muted-foreground", "#6b6f78"),
    fontSize: "0.9em",
  },
  ".cm-embed": {
    display: "inline-block",
    width: "100%",
    boxSizing: "border-box",
    verticalAlign: "bottom",
    margin: "0.3em 0",
    padding: "0.4em 0 0.4em 14px",
    borderLeft: `3px solid ${md("table-border", "hairline", "#e7e7e4")}`,
  },
  ".cm-embed-head": {
    color: md("link", "ink", "#1e7363"),
    fontSize: "0.85em",
    fontWeight: "600",
    cursor: "pointer",
    marginBottom: "0.2em",
  },
  ".cm-embed-head:hover": { textDecoration: "underline" },
  ".cm-embed-body .cm-editor": { backgroundColor: "transparent" },
  ".cm-embed-body .cm-content": { padding: "0" },

  // A vault file (not a note, not an image): a chip that opens it.
  ".cm-file": {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    maxWidth: "100%",
    boxSizing: "border-box",
    margin: "0 1px",
    padding: "1px 8px 1px 6px",
    verticalAlign: "bottom",
    font: "inherit",
    fontSize: "0.92em",
    lineHeight: "1.5",
    color: v("text", "#2a2c31"),
    backgroundColor: v("code", "#f1f1ee"),
    border: `1px solid ${md("table-border", "hairline", "#e7e7e4")}`,
    borderRadius: "6px",
    cursor: "pointer",
    textAlign: "left",
  },
  ".cm-file:hover": { borderColor: md("link", "ink", "#1e7363") },
  ".cm-file:focus-visible": { outline: `2px solid ${v("ink", "#1e7363")}`, outlineOffset: "1px" },
  ".cm-file-block": { margin: "0.25em 0" },
  ".cm-file-icon": {
    flex: "none",
    width: "16px",
    height: "16px",
    backgroundColor: md("link", "ink", "#1e7363"),
    maskSize: "16px 16px",
    maskRepeat: "no-repeat",
    WebkitMaskSize: "16px 16px",
    WebkitMaskRepeat: "no-repeat",
  },
  ...fileIcons,
  ".cm-file-name": {
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  ".cm-file-size": {
    flex: "none",
    color: v("muted-foreground", "#6b6f78"),
    fontSize: "0.88em",
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-file-size:empty": { display: "none" },
  ".cm-file-missing": {
    cursor: "default",
    borderStyle: "dashed",
    backgroundColor: "transparent",
    color: v("muted-foreground", "#6b6f78"),
  },
  ".cm-file-missing:hover": { borderColor: md("table-border", "hairline", "#e7e7e4") },
  ".cm-file-missing .cm-file-icon": { backgroundColor: v("muted-foreground", "#6b6f78") },
  // A chip of a file that previews, with its "Show preview" button.
  ".cm-file-wrap": {
    display: "inline-flex",
    alignItems: "center",
    gap: "2px",
    maxWidth: "100%",
    verticalAlign: "bottom",
  },
  ".cm-file-wrap .cm-file": { minWidth: "0" },

  // Buttons on chips and cards: icon only, the label in title/aria-label.
  ".cm-file-action": {
    flex: "none",
    display: "inline-grid",
    placeItems: "center",
    width: "28px",
    height: "28px",
    padding: "0",
    border: "0",
    borderRadius: "6px",
    backgroundColor: "transparent",
    color: v("muted-foreground", "#6b6f78"),
    cursor: "pointer",
    transition: "background-color 150ms ease, color 150ms ease, transform 120ms ease-out",
  },
  ".cm-file-action::before": {
    content: "''",
    width: "16px",
    height: "16px",
    backgroundColor: "currentColor",
    maskSize: "16px 16px",
    maskRepeat: "no-repeat",
    WebkitMaskSize: "16px 16px",
    WebkitMaskRepeat: "no-repeat",
  },
  ...actionIcons,
  ".cm-file-action:hover": {
    backgroundColor: v("hover", "#ededea"),
    color: v("foreground", "#1d1f24"),
  },
  ".cm-file-action:active": { transform: "scale(0.94)" },
  ".cm-file-action:focus-visible": {
    outline: `2px solid ${v("ink", "#1e7363")}`,
    outlineOffset: "-2px",
  },
  ".cm-file-action:disabled": { opacity: "0.4", cursor: "default", backgroundColor: "transparent" },

  // A preview card: an embedded PDF, text, table or player. Its body has
  // its height before the file loads, so nothing below it moves.
  ".cm-preview": {
    display: "inline-flex",
    flexDirection: "column",
    width: "100%",
    boxSizing: "border-box",
    margin: "0.4em 0",
    verticalAlign: "bottom",
    overflow: "hidden",
    whiteSpace: "normal",
    lineHeight: "1.45",
    backgroundColor: v("surface", "#ffffff"),
    borderRadius: "10px",
    boxShadow: v("shadow-card", "0 0 0 1px #e7e7e4, 0 1px 2px rgba(0, 0, 0, 0.04)"),
  },
  ".cm-preview-head": {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    minHeight: "44px",
    boxSizing: "border-box",
    padding: "6px 6px 6px 12px",
    borderBottom: `1px solid ${v("hairline", "#e7e7e4")}`,
    fontSize: "0.88em",
  },
  ".cm-preview-name": {
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontWeight: "550",
    color: v("foreground", "#1d1f24"),
  },
  ".cm-preview-meta": {
    flex: "none",
    color: v("muted-foreground", "#6b6f78"),
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  ".cm-preview-meta:empty": { display: "none" },
  ".cm-preview-actions": { display: "flex", gap: "2px", marginLeft: "auto", flex: "none" },
  ".cm-preview-body": { display: "block", position: "relative", minWidth: "0" },
  ".cm-preview-loading": { backgroundColor: v("code", "#f1f1ee") },
  '.cm-preview[data-kind="pdf"] .cm-preview-body': { height: "520px" },
  '.cm-preview[data-kind="text"] .cm-preview-loading, .cm-preview[data-kind="csv"] .cm-preview-loading':
    { height: "240px" },
  '.cm-preview[data-kind="video"] .cm-preview-body': {
    aspectRatio: "16 / 9",
    backgroundColor: "#000",
  },
  "@media (max-width: 720px)": {
    '.cm-preview[data-kind="pdf"] .cm-preview-body': { height: "360px" },
    ".cm-preview-meta": { display: "none" },
  },
  // A scrolling frame inside a body (PDF pages, text, a table).
  ".cm-preview-frame": {
    display: "block",
    maxHeight: "360px",
    overflow: "auto",
    overscrollBehavior: "contain",
  },
  ".cm-preview-foot": {
    display: "flex",
    alignItems: "center",
    gap: "12px",
    minHeight: "36px",
    boxSizing: "border-box",
    padding: "4px 12px",
    borderTop: `1px solid ${v("hairline", "#e7e7e4")}`,
    fontSize: "0.82em",
    color: v("muted-foreground", "#6b6f78"),
  },
  ".cm-preview-more": {
    padding: "4px 0",
    border: "0",
    background: "none",
    font: "inherit",
    fontWeight: "500",
    color: md("link", "ink", "#1e7363"),
    cursor: "pointer",
  },
  ".cm-preview-more:hover": { textDecoration: "underline" },
  // Text: the editor's mono style on the code background, no line numbers.
  '.cm-preview[data-kind="text"] .cm-preview-frame': { backgroundColor: v("code", "#f1f1ee") },
  ".cm-preview-text": {
    margin: "0",
    padding: "10px 14px",
    fontFamily: mono,
    fontSize: "12.5px",
    lineHeight: "1.6",
    color: v("text", "#2a2c31"),
    whiteSpace: "pre",
    tabSize: "4",
  },
  // CSV: a table with a sticky header.
  ".cm-preview-table": {
    borderCollapse: "separate",
    borderSpacing: "0",
    minWidth: "100%",
    fontSize: "0.85em",
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-preview-table th, .cm-preview-table td": {
    maxWidth: "22em",
    padding: "6px 12px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    textAlign: "left",
    borderBottom: `1px solid ${v("divider", "#efefec")}`,
  },
  ".cm-preview-table th": {
    position: "sticky",
    top: "0",
    zIndex: "1",
    fontWeight: "600",
    color: v("foreground", "#1d1f24"),
    backgroundColor: v("surface", "#ffffff"),
    borderBottomColor: v("hairline", "#e7e7e4"),
  },
  ".cm-preview-table td": { color: v("text", "#2a2c31") },
  ".cm-preview-table .cm-preview-num": { textAlign: "right" },
  ".cm-preview-table tbody tr:last-child td": { borderBottom: "0" },
  // Audio and video: the browser's own players.
  '.cm-preview[data-kind="audio"] .cm-preview-body': {
    height: "64px",
    padding: "12px",
    boxSizing: "border-box",
  },
  ".cm-preview-audio": { display: "block", width: "100%", height: "40px" },
  ".cm-preview-video": {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: "contain",
    backgroundColor: "#000",
  },
  // A file that could not be previewed: its chip, and why.
  ".cm-preview-failed": {
    display: "inline-flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: "8px",
    margin: "0.25em 0",
    verticalAlign: "bottom",
  },
  ".cm-preview-failed .cm-file-block": { margin: "0" },
  ".cm-preview-note": { color: v("muted-foreground", "#6b6f78"), fontSize: "0.85em" },

  // Tables: rendered while the cursor is elsewhere, source (monospace, so
  // the pipes line up) while it is in them. Wide tables scroll sideways.
  ".cm-table-widget": {
    // Its width comes from the column, not the table, so a wide table
    // scrolls here instead of widening the editor.
    contain: "inline-size",
    overflowX: "auto",
    padding: "0.35em 0 0.6em",
    lineHeight: "1.5",
  },
  // The editor breaks words anywhere (lineWrapping); a table scrolls instead.
  ".cm-table-widget table": {
    overflowWrap: "normal",
    wordBreak: "normal",
    borderCollapse: "collapse",
    fontSize: "0.95em",
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-table-widget th, .cm-table-widget td": {
    border: `1px solid ${md("table-border", "hairline", "#e7e7e4")}`,
    padding: "5px 12px",
    textAlign: "left",
    verticalAlign: "top",
    minWidth: "3em",
  },
  ".cm-table-widget th": {
    fontWeight: "650",
    color: v("foreground", "#1d1f24"),
    backgroundColor: md("table-header", "code", "#f1f1ee"),
  },
  ".cm-table-widget tbody tr:nth-child(even) td": {
    backgroundColor: `color-mix(in srgb, ${md("table-header", "code", "#f1f1ee")} 45%, transparent)`,
  },
  ".cm-table-widget td:hover": { cursor: "text" },
  "&.cm-reading .cm-table-widget td:hover": { cursor: "auto" },
  ".cm-table-source": {
    fontFamily: mono,
    fontSize: "13.5px",
  },

  // Lists: a hanging indent so wrapped lines align with the text.
  ".cm-list": { paddingLeft: "var(--hang) !important", textIndent: "calc(-1 * var(--hang))" },
  ".cm-list-mark": { color: v("muted-foreground", "#6b6f78"), fontVariantNumeric: "tabular-nums" },
  ".cm-bullet": {
    display: "inline-block",
    width: "1ch",
    color: v("faint", "#9ca0a8"),
    textIndent: "0",
    marginRight: "1ch",
  },
  ".cm-task-checkbox": {
    display: "inline-block",
    boxSizing: "border-box",
    width: "15px",
    height: "15px",
    marginRight: "8px",
    verticalAlign: "-2px",
    borderRadius: "4px",
    border: `1.5px solid ${v("faint", "#9ca0a8")}`,
    backgroundColor: v("background", "#fff"),
    cursor: "pointer",
    textIndent: "0",
    transition: "background-color 120ms ease-out, border-color 120ms ease-out",
  },
  // The check is a mask painted in --ink-foreground, so it stays visible
  // on every theme's ink (near-white in Graphite dark).
  '.cm-task-checkbox[data-checked="true"]': {
    position: "relative",
    backgroundColor: v("ink", "#1e7363"),
    borderColor: v("ink", "#1e7363"),
  },
  '.cm-task-checkbox[data-checked="true"]::after': {
    content: '""',
    position: "absolute",
    inset: "0",
    backgroundColor: v("ink-foreground", "#ffffff"),
    maskImage: check,
    maskSize: "11px 11px",
    maskPosition: "center",
    maskRepeat: "no-repeat",
    WebkitMaskImage: check,
    WebkitMaskSize: "11px 11px",
    WebkitMaskPosition: "center",
    WebkitMaskRepeat: "no-repeat",
  },
  // Other statuses: in progress is half filled, the rest show their sign.
  ".cm-task-checkbox[data-status]": {
    position: "relative",
    borderColor: v("ink", "#1e7363"),
    color: v("ink", "#1e7363"),
    fontSize: "11px",
    fontWeight: "700",
    lineHeight: "12px",
    textAlign: "center",
  },
  '.cm-task-checkbox[data-status="/"]': {
    backgroundImage: `linear-gradient(to right, ${v("ink", "#1e7363")} 50%, transparent 50%)`,
  },
  '.cm-task-checkbox[data-status="-"]': {
    borderColor: v("faint", "#9ca0a8"),
    color: v("faint", "#9ca0a8"),
  },
  '.cm-task-checkbox[data-status="-"]::after': { content: '"–"' },
  '.cm-task-checkbox[data-status=">"]::after': { content: '"›"' },
  '.cm-task-checkbox[data-status="<"]::after': { content: '"‹"' },
  '.cm-task-checkbox[data-status="!"]': {
    borderColor: v("danger", "#d4483b"),
    color: v("danger", "#d4483b"),
  },
  '.cm-task-checkbox[data-status="!"]::after': { content: '"!"' },
  '.cm-task-checkbox[data-status="?"]::after': { content: '"?"' },
  '.cm-task-checkbox[data-status="*"]::after': { content: '"★"', fontSize: "9px" },
  ".cm-task-done": { color: v("faint", "#9ca0a8"), textDecoration: "line-through" },
});
