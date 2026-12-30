// The CSS of preview cards' insides (header buttons, PDF pages, text,
// tables, players) and of a chip's "Show preview" button. It loads with
// the first card or such chip, so the editor's main chunk stays small;
// the card's frame and sizes are in theme.ts.

const v = (name: string, fallback: string) => `var(--${name}, ${fallback})`;
const mono = 'ui-monospace, "JetBrains Mono", SFMono-Regular, Menlo, monospace';
/** A Lucide icon as a mask (the colour comes from the element). */
const icon = (paths: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${paths}</svg>`,
  )}")`;
const ACTION_ICONS: Record<string, string> = {
  preview:
    "<path d='M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0'/><circle cx='12' cy='12' r='3'/>",
  link: "<path d='M9 17H7A5 5 0 0 1 7 7h2'/><path d='M15 7h2a5 5 0 1 1 0 10h-2'/><path d='M8 12h8'/>",
  open: "<path d='M15 3h6v6'/><path d='M10 14 21 3'/><path d='M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'/>",
  download:
    "<path d='M12 15V3'/><path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'/><path d='m7 10 5 5 5-5'/>",
  run: "<path d='M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z'/>",
  stop: "<rect width='14' height='14' x='5' y='5' rx='2'/>",
  fullscreen:
    "<path d='M8 3H5a2 2 0 0 0-2 2v3'/><path d='M21 8V5a2 2 0 0 0-2-2h-3'/><path d='M3 16v3a2 2 0 0 0 2 2h3'/><path d='M16 21h3a2 2 0 0 0 2-2v-3'/>",
  back: "<path d='m12 19-7-7 7-7'/><path d='M19 12H5'/>",
  forward: "<path d='M5 12h14'/><path d='m12 5 7 7-7 7'/>",
  home: "<path d='M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8'/><path d='M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'/>",
};
const actionIcons = Object.entries(ACTION_ICONS)
  .map(([action, paths]) => {
    const url = icon(paths);
    return `.cm-file-action[data-action="${action}"]::before { mask-image: ${url}; -webkit-mask-image: ${url}; }`;
  })
  .join("\n");

const CSS = `
.cm-file-wrap { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; vertical-align: bottom; }
.cm-file-wrap .cm-file { min-width: 0; }
.cm-file-action {
  flex: none; display: inline-grid; place-items: center; width: 28px; height: 28px; padding: 0;
  border: 0; border-radius: 6px; background-color: transparent; cursor: pointer;
  color: ${v("muted-foreground", "#6b6f78")};
  transition: background-color 150ms ease, color 150ms ease, transform 120ms ease-out;
}
.cm-file-action::before {
  content: ""; width: 16px; height: 16px; background-color: currentColor;
  mask-size: 16px 16px; mask-repeat: no-repeat; -webkit-mask-size: 16px 16px; -webkit-mask-repeat: no-repeat;
}
${actionIcons}
@media (hover: hover) {
  .cm-file-action:hover { background-color: ${v("hover", "#ededea")}; color: ${v("foreground", "#1d1f24")}; }
}
.cm-file-action:active { transform: scale(0.94); }
.cm-file-action:focus-visible { outline: 2px solid ${v("ink", "#1e7363")}; outline-offset: -2px; }
.cm-file-action:disabled { opacity: 0.4; cursor: default; background-color: transparent; }
.cm-file-action[hidden] { display: none; }

.cm-preview-meta {
  flex: none; white-space: nowrap; font-variant-numeric: tabular-nums;
  color: ${v("muted-foreground", "#6b6f78")};
}
.cm-preview-meta:empty { display: none; }
.cm-preview-actions { display: flex; gap: 2px; margin-left: auto; flex: none; }
@media (max-width: 720px) { .cm-preview-meta { display: none; } }

.cm-preview-failed {
  display: inline-flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 0.25em 0; max-width: 100%;
  vertical-align: bottom;
}
.cm-preview-failed .cm-file.cm-file-block { margin: 0; }
.cm-preview-note { color: ${v("muted-foreground", "#6b6f78")}; font-size: 0.85em; }

.cm-preview-frame { display: block; max-height: 360px; overflow: auto; overscroll-behavior: contain; }
/* With a footer under it, the body stays 360 px: the height it had while loading. */
.cm-preview-frame.cm-preview-short { max-height: 324px; }
.cm-preview-foot {
  display: flex; align-items: center; gap: 12px; min-height: 36px; box-sizing: border-box;
  padding: 4px 12px; border-top: 1px solid ${v("hairline", "#e7e7e4")};
  font-size: 0.82em; color: ${v("muted-foreground", "#6b6f78")};
}
.cm-preview-more {
  padding: 4px 0; border: 0; background: none; font: inherit; font-weight: 500; cursor: pointer;
  color: var(--md-link, ${v("ink", "#1e7363")});
}
.cm-preview-more:hover { text-decoration: underline; }

.cm-preview-pdf {
  height: 100%; max-height: none; box-sizing: border-box; padding: 12px;
  background-color: ${v("code", "#f1f1ee")};
}
.cm-preview-page {
  display: block; width: 100%; max-width: 680px; margin: 0 auto 12px; overflow: hidden;
  background-color: #fff; border-radius: 2px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.06), 0 1px 3px rgba(0, 0, 0, 0.08);
}
.cm-preview-page:last-child { margin-bottom: 0; }
.cm-preview-page canvas { display: block; width: 100%; height: 100%; }
.cm-preview-pages {
  position: absolute; right: 12px; bottom: 10px; padding: 2px 8px; border-radius: 999px;
  font-size: 11.5px; line-height: 18px; font-variant-numeric: tabular-nums; pointer-events: none;
  color: ${v("muted-foreground", "#6b6f78")}; background-color: ${v("surface", "#ffffff")};
  box-shadow: ${v("shadow-card", "0 0 0 1px #e7e7e4, 0 1px 2px rgba(0, 0, 0, 0.04)")};
}

.cm-preview-html { display: block; width: 100%; height: 100%; border: 0; background-color: #fff; }
.cm-preview[data-kind="text"] .cm-preview-frame { background-color: ${v("code", "#f1f1ee")}; }
.cm-preview-text {
  margin: 0; padding: 10px 14px; font-family: ${mono}; font-size: 12.5px; line-height: 1.6;
  color: ${v("text", "#2a2c31")}; white-space: pre; tab-size: 4;
}

.cm-preview-table {
  border-collapse: separate; border-spacing: 0; min-width: 100%; font-size: 0.85em;
  font-variant-numeric: tabular-nums;
}
.cm-preview-table th, .cm-preview-table td {
  max-width: 22em; padding: 6px 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  text-align: left; border-bottom: 1px solid ${v("divider", "#efefec")};
}
.cm-preview-table th {
  position: sticky; top: 0; z-index: 1; font-weight: 600; color: ${v("foreground", "#1d1f24")};
  background-color: ${v("surface", "#ffffff")}; border-bottom-color: ${v("hairline", "#e7e7e4")};
}
.cm-preview-table td { color: ${v("text", "#2a2c31")}; }
.cm-preview-table .cm-preview-num { text-align: right; }
.cm-preview-table tbody tr:last-child td { border-bottom: 0; }

.cm-preview-audio { display: block; width: 100%; height: 40px; }
.cm-preview-video { display: block; width: 100%; height: 100%; object-fit: contain; background-color: #000; }
`;

/** Adds the bodies' CSS to the page, once. */
export function previewStyles() {
  if (document.getElementById("nota-preview-styles")) return;
  const style = document.createElement("style");
  style.id = "nota-preview-styles";
  style.textContent = CSS;
  document.head.append(style);
}
