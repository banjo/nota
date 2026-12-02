// The PDF body of a preview card: pages drawn by pdf.js, near the
// viewport only. This module (and pdf.js with it) loads on the first PDF
// card; the worker comes in as a Vite asset. The legacy build runs on the
// older WebKit of macOS 12 and WebKitGTK.
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { PreviewRender } from "../preview.ts";
import { previewStyles } from "./styles.ts";
import { count, el } from "./dom.ts";

GlobalWorkerOptions.workerSrc = workerUrl;

type DocumentParams = Extract<Parameters<typeof getDocument>[0], { data?: unknown }>;

/**
 * How pdf.js opens a file: no eval (CVE-2024-4367; pdf.js 6 dropped its
 * eval path, the flag stays for safety), no PDF scripting, no wasm
 * decoders to fetch.
 */
export const PDF_OPTIONS = {
  isEvalSupported: false,
  enableScripting: false,
  useWasm: false,
} as const;

/** A page's canvas at the slot's width and the screen's pixel ratio. */
async function drawPage(doc: PDFDocumentProxy, n: number, slot: HTMLElement) {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  slot.style.aspectRatio = `${base.width} / ${base.height}`;
  const width = slot.clientWidth || base.width;
  const viewport = page.getViewport({
    scale: (width / base.width) * Math.min(window.devicePixelRatio || 1, 3),
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const context = canvas.getContext("2d");
  if (!context) return;
  await page.render({ canvas, canvasContext: context, viewport }).promise;
  slot.append(canvas);
}

/** A PDF's pages in a scrolling frame, with a page counter. */
export const renderPdf: PreviewRender = async (ctx) => {
  previewStyles();
  const data = new Uint8Array(await ctx.read());
  const params: DocumentParams & typeof PDF_OPTIONS = { data, ...PDF_OPTIONS };
  const task = getDocument(params);
  const doc = await task.promise;
  if (ctx.gone()) {
    void task.destroy();
    return;
  }
  const total = doc.numPages;
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  ctx.meta(`${count(total)} ${total === 1 ? "page" : "pages"}`);

  const frame = el("span", "cm-preview-frame cm-preview-pdf");
  const slots: HTMLElement[] = [];
  for (let i = 1; i <= total; i++) {
    const slot = el("span", "cm-preview-page");
    slot.dataset.page = String(i);
    // Every page takes the first one's shape until it is drawn.
    slot.style.aspectRatio = `${first.width} / ${first.height}`;
    slot.setAttribute("aria-label", `Page ${i} of ${total}`);
    slots.push(slot);
  }
  frame.append(...slots);
  const counter = el("span", "cm-preview-pages");
  counter.setAttribute("aria-live", "polite");
  const show = (n: number) => {
    counter.textContent = `${n} / ${total}`;
  };
  show(1);
  ctx.body.replaceChildren(frame, counter);

  const drawn = new Set<number>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const n = Number((e.target as HTMLElement).dataset.page);
        if (drawn.has(n)) continue;
        drawn.add(n);
        observer.unobserve(e.target);
        void drawPage(doc, n, e.target as HTMLElement).catch(() => undefined);
      }
    },
    { root: frame, rootMargin: "300px 0px" },
  );
  for (const s of slots) observer.observe(s);

  // The page counter follows the page at the top third of the frame.
  frame.addEventListener(
    "scroll",
    () => {
      const mark = frame.scrollTop + frame.clientHeight / 3;
      let n = 1;
      for (const s of slots) if (s.offsetTop <= mark) n = Number(s.dataset.page);
      show(n);
    },
    { passive: true },
  );
  return () => {
    observer.disconnect();
    void task.destroy();
  };
};
