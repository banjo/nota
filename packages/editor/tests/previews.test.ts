import { describe, expect, test } from "vite-plus/test";
import { parseCsv, sniffDelimiter } from "../src/previews/csv.ts";
import { formatDuration } from "../src/previews/media.ts";
import { decodeText, splitLines, TEXT_LIMIT } from "../src/previews/text.ts";

const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe("text previews", () => {
  test("decode UTF-8 and drop a byte-order mark", () => {
    expect(decodeText(bytes("\uFEFFhej på dig\n"), false)).toBe("hej på dig\n");
  });

  test("drop the cut-off last line of a slice", () => {
    expect(decodeText(bytes("one\ntwo\nthr"), true)).toBe("one\ntwo");
    expect(decodeText(bytes("no newline at all"), true)).toBe("no newline at all");
  });

  test("refuse binary files", () => {
    expect(decodeText(new Uint8Array([0x25, 0x50, 0, 1, 2]).buffer, false)).toBeUndefined();
  });

  test("split lines of any ending, without a trailing empty one", () => {
    expect(splitLines("a\r\nb\nc\rd\n")).toEqual(["a", "b", "c", "d"]);
    expect(splitLines("")).toEqual([""]);
    expect(splitLines("a\n\n")).toEqual(["a", ""]);
  });

  test("read at most 256 KB", () => {
    expect(TEXT_LIMIT).toBe(256 * 1024);
  });
});

describe("parseCsv", () => {
  test('a quoted field keeps its comma: "a,b",c is two cells', () => {
    expect(parseCsv('"a,b",c\r\n')).toEqual([["a,b", "c"]]);
  });

  test("handles CRLF, escaped quotes and newlines inside quotes", () => {
    const text = 'name,note\r\n"Anna","said ""hi"""\r\n"Bo","two\r\nlines"\r\nCe,\r\n';
    expect(parseCsv(text)).toEqual([
      ["name", "note"],
      ["Anna", 'said "hi"'],
      ["Bo", "two\r\nlines"],
      ["Ce", ""],
    ]);
  });

  test("reads TSV and keeps empty cells", () => {
    expect(parseCsv("a\t\tc\nd\te\tf", "\t")).toEqual([
      ["a", "", "c"],
      ["d", "e", "f"],
    ]);
  });

  test("picks ; when a CSV's first line uses it (Excel in Europe)", () => {
    expect(sniffDelimiter("a;b;c", false)).toBe(";");
    expect(sniffDelimiter('"x;y",b,c', false)).toBe(",");
    expect(sniffDelimiter("a,b", true)).toBe("\t");
  });
});

describe("media previews", () => {
  test("show a duration as people read it", () => {
    expect(formatDuration(0)).toBe("0:00");
    expect(formatDuration(65.4)).toBe("1:05");
    expect(formatDuration(3725)).toBe("1:02:05");
    expect(formatDuration(Number.NaN)).toBe("");
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe("");
  });
});
