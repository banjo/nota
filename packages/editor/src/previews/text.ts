import type { PreviewRender } from "../preview.ts";
import { previewStyles } from "./styles.ts";
import { count, el, foot } from "./dom.ts";

/** The most a text or CSV preview reads of a file. */
export const TEXT_LIMIT = 256 * 1024;
/** The lines a text preview shows before "Show N more lines". */
export const TEXT_LINES = 200;

/**
 * A file's bytes as text (UTF-8, without a byte-order mark), or undefined
 * when it looks binary. When the read stopped at a limit, the cut-off
 * last line goes.
 */
export function decodeText(buf: ArrayBuffer, truncated: boolean): string | undefined {
  const bytes = new Uint8Array(buf);
  if (bytes.subarray(0, 8192).includes(0)) return undefined;
  let text = new TextDecoder("utf-8").decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (truncated) {
    const nl = text.lastIndexOf("\n");
    if (nl > 0) text = text.slice(0, nl);
  }
  return text;
}

/** Lines of any ending (\r\n, \n, \r), without the empty one after a last newline. */
export function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return lines;
}

/** Reads a text file's first 256 KB, or throws when it isn't text. */
export async function readText(read: (limit?: number) => Promise<ArrayBuffer>) {
  const buf = await read(TEXT_LIMIT);
  const truncated = buf.byteLength >= TEXT_LIMIT;
  const text = decodeText(buf, truncated);
  if (text === undefined) throw new Error("not a text file");
  return { text, truncated };
}

/** A text file in the editor's mono style: 200 lines, then "Show N more lines". */
export const renderText: PreviewRender = async (ctx) => {
  previewStyles();
  const { text, truncated } = await readText(ctx.read);
  const lines = splitLines(text);
  ctx.meta(
    `${count(lines.length)}${truncated ? "+" : ""} ${lines.length === 1 ? "line" : "lines"}`,
  );
  const frame = el("span", "cm-preview-frame");
  const pre = el("pre", "cm-preview-text");
  pre.textContent = lines.slice(0, TEXT_LINES).join("\n");
  frame.append(pre);
  const parts: HTMLElement[] = [frame];
  const rest = lines.length - TEXT_LINES;
  const cut = truncated ? "Showing the first 256 KB" : "";
  if (rest > 0) {
    const bar = foot(cut, {
      label: `Show ${count(rest)} more ${rest === 1 ? "line" : "lines"}`,
      run: () => {
        pre.textContent = lines.join("\n");
        bar.firstElementChild?.remove();
        if (cut) return;
        bar.remove();
        frame.classList.remove("cm-preview-short");
      },
    });
    parts.push(bar);
  } else if (cut) parts.push(foot(cut));
  if (parts.length > 1) frame.classList.add("cm-preview-short");
  ctx.body.replaceChildren(...parts);
};
