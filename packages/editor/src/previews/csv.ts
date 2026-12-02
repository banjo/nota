import type { PreviewRender } from "../preview.ts";
import { previewStyles } from "./styles.ts";
import { count, el, foot } from "./dom.ts";
import { readText } from "./text.ts";

/** The rows a CSV preview shows, after its header. */
export const CSV_ROWS = 50;
/** A cell that is a number: "1 250,50", "-3.5", "12%". */
const NUMBER = /^-?[\d\s.,]*\d[\d\s.,]*%?$/;

/**
 * Parses CSV (RFC 4180): quoted fields may hold the delimiter, newlines
 * and "" for a quote; rows end in \r\n, \n or \r. A last empty line is no
 * row.
 */
export function parseCsv(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(field);
    rows.push(row);
    row = [];
    field = "";
  };
  while (i < text.length) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\r" || c === "\n") {
      endRow();
      if (c === "\r" && text[i + 1] === "\n") i++;
    } else field += c;
    i++;
  }
  if (field !== "" || row.length) endRow();
  return rows;
}

/** A CSV's delimiter from its first line: ; when it has more of those than commas (outside quotes). */
export function sniffDelimiter(firstLine: string, tsv: boolean): string {
  if (tsv) return "\t";
  const bare = firstLine.replace(/"[^"]*"/g, "");
  const n = (ch: string) => bare.split(ch).length - 1;
  return n(";") > n(",") ? ";" : ",";
}

/** A CSV or TSV file as a table: its header and first 50 rows. */
export const renderCsv: PreviewRender = async (ctx) => {
  previewStyles();
  const { text, truncated } = await readText(ctx.read);
  const delimiter = sniffDelimiter(text.slice(0, text.search(/\r|\n|$/)), /\.tsv$/i.test(ctx.path));
  const rows = parseCsv(text, delimiter);
  if (!rows.length) throw new Error("an empty table");
  const [header, ...body] = rows;
  const width = Math.max(...rows.slice(0, CSV_ROWS + 1).map((r) => r.length));
  ctx.meta(
    `${count(body.length)}${truncated ? "+" : ""} ${body.length === 1 ? "row" : "rows"} · ${width} ${width === 1 ? "column" : "columns"}`,
  );
  const table = el("table", "cm-preview-table");
  const shown = body.slice(0, CSV_ROWS);
  // A column of numbers is right-aligned, its header too.
  const numeric = Array.from({ length: width }, (_, c) => {
    const cells = shown.map((r) => r[c] ?? "").filter(Boolean);
    return cells.length > 0 && cells.every((v) => NUMBER.test(v));
  });
  const tr = (cells: string[], tag: "th" | "td") => {
    const r = document.createElement("tr");
    for (let c = 0; c < width; c++) {
      const cell = document.createElement(tag);
      cell.textContent = cells[c] ?? "";
      if (numeric[c]) cell.className = "cm-preview-num";
      r.append(cell);
    }
    return r;
  };
  const thead = document.createElement("thead");
  thead.append(tr(header!, "th"));
  const tbody = document.createElement("tbody");
  for (const r of shown) tbody.append(tr(r, "td"));
  table.append(thead, tbody);
  const frame = el("span", "cm-preview-frame");
  frame.append(table);
  const parts: HTMLElement[] = [frame];
  if (body.length > CSV_ROWS || truncated)
    parts.push(
      foot(
        `Showing ${CSV_ROWS} of ${count(body.length)}${truncated ? "+" : ""} rows${truncated ? " (the first 256 KB)" : ""}`,
      ),
    );
  if (parts.length > 1) frame.classList.add("cm-preview-short");
  ctx.body.replaceChildren(...parts);
};
