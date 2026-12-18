import type { FileInfo, PreviewCard, PreviewRender } from "../preview.ts";
import type { PreviewKind } from "../previewKind.ts";
import { previewStyles } from "./styles.ts";

// The working part of a preview card: its header's facts and buttons,
// loading the body for its kind, and the fallback to the chip. Loads with
// the first card, so the editor's main chunk stays small.

const RENDERERS: Record<PreviewKind, () => Promise<PreviewRender>> = {
  pdf: () => import("./pdf.ts").then((m) => m.renderPdf),
  text: () => import("./text.ts").then((m) => m.renderText),
  csv: () => import("./csv.ts").then((m) => m.renderCsv),
  audio: () => import("./media.ts").then((m) => m.renderAudio),
  video: () => import("./media.ts").then((m) => m.renderVideo),
  html: () => import("./html.ts").then((m) => m.renderHtml),
};

/** Fills in a card PreviewWidget drew, and loads its body. */
export async function fillCard(c: PreviewCard) {
  previewStyles();
  // The chip and buttons come from preview.ts through c, not an import:
  // a lazy chunk that imports the main one changes how it is split.
  const { card, head, body, handlers, actionButton, fileChip, formatSize, toggleEmbed } = c;
  const meta = document.createElement("span");
  meta.className = "cm-preview-meta";
  const actions = document.createElement("span");
  actions.className = "cm-preview-actions";
  let path: string | null = null;
  const openLabel = handlers.openLabel ?? "Open";
  const open = actionButton(openLabel, openLabel === "Download" ? "download" : "open", () => {
    if (path) handlers.onOpenFile?.(path);
  });
  open.disabled = true;
  actions.append(open);
  if (!c.view.state.readOnly)
    actions.append(actionButton("Show as link", "link", () => toggleEmbed(c.view, card)));
  head.append(meta, actions);

  const facts: string[] = [];
  const setMeta = (i: number, text: string) => {
    facts[i] = text;
    meta.textContent = facts.filter(Boolean).join(" · ");
  };
  const fail = (info: FileInfo | null, note?: string) => {
    if (c.gone()) return;
    const { chip, found } = fileChip(c.name, c.label, true, handlers);
    found(info);
    card.className = "cm-preview-failed";
    const parts: HTMLElement[] = [chip];
    if (note) {
      const why = document.createElement("span");
      why.className = "cm-preview-note";
      why.textContent = note;
      parts.push(why);
    }
    card.replaceChildren(...parts);
  };

  let info: FileInfo | null = null;
  try {
    info = (await handlers.fileInfo?.(c.src, c.wiki)) ?? null;
  } catch {
    info = null;
  }
  if (c.gone()) return;
  if (!info) return fail(null);
  const found = info;
  path = found.path;
  open.disabled = false;
  if (found.size !== undefined) setMeta(0, formatSize(found.size));
  const read = handlers.readFile;
  try {
    const render = await RENDERERS[c.kind]();
    if (c.gone()) return;
    const cleanup = await render({
      body,
      path: found.path,
      url: handlers.fileUrl?.(found.path),
      read: (limit) => (read ? read(found.path, limit) : Promise.reject(new Error("no reader"))),
      meta: (text) => setMeta(1, text),
      gone: c.gone,
      handlers,
      action: (label, action, run) => {
        const b = actionButton(label, action, run);
        actions.insertBefore(b, open);
        return b;
      },
    });
    if (cleanup) c.onCleanup(cleanup);
    body.classList.remove("cm-preview-loading");
  } catch {
    fail(found, "Couldn't preview");
  }
}
