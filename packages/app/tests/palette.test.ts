import { describe, expect, test } from "vite-plus/test";
import { cycleScope, highlight, parseScope, shortAge } from "../src/lib/palette.ts";

describe("parseScope", () => {
  test("a leading prefix narrows the list and is not searched for", () => {
    expect(parseScope(">sync", "all")).toEqual({ scope: "cmd", query: "sync" });
    expect(parseScope("/ proj", "all")).toEqual({ scope: "folder", query: "proj" });
    expect(parseScope("#meeting", "all")).toEqual({ scope: "tag", query: "meeting" });
    expect(parseScope(">", "all")).toEqual({ scope: "cmd", query: "" });
  });

  test("a chosen scope keeps the text as it is", () => {
    expect(parseScope(" cal ", "note")).toEqual({ scope: "note", query: "cal" });
    expect(parseScope("#cal", "note")).toEqual({ scope: "note", query: "#cal" });
  });

  test("no prefix, no narrowing", () => {
    expect(parseScope("a > b", "all")).toEqual({ scope: "all", query: "a > b" });
  });
});

test("cycleScope wraps in both directions", () => {
  expect(cycleScope("all")).toBe("note");
  expect(cycleScope("tag")).toBe("all");
  expect(cycleScope("all", true)).toBe("tag");
});

describe("highlight", () => {
  const joined = (p: { text: string; hit: boolean }[]) => p.map((x) => x.text).join("");

  test("marks the matching letters, ignoring case and accents", () => {
    expect(highlight("Calendar", "cal")).toEqual([
      { text: "Cal", hit: true },
      { text: "endar", hit: false },
    ]);
    expect(highlight("Möten", "moten")).toEqual([{ text: "Möten", hit: true }]);
  });

  test("every word of the query, anywhere", () => {
    const parts = highlight("Weekly planning", "plan week");
    expect(joined(parts)).toBe("Weekly planning");
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(["Week", "plan"]);
  });

  test("no query, no marks", () => {
    expect(highlight("Calendar", "  ")).toEqual([{ text: "Calendar", hit: false }]);
  });
});

describe("shortAge", () => {
  const now = Date.parse("2026-12-18T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const MIN = 60_000;

  test("units grow with the age", () => {
    expect(shortAge(ago(10_000), now)).toBe("now");
    expect(shortAge(ago(12 * MIN), now)).toBe("12m");
    expect(shortAge(ago(180 * MIN), now)).toBe("3h");
    expect(shortAge(ago(4 * 24 * 60 * MIN), now)).toBe("4d");
    expect(shortAge(ago(21 * 24 * 60 * MIN), now)).toBe("3w");
    expect(shortAge(ago(90 * 24 * 60 * MIN), now)).toBe("3mo");
    expect(shortAge(ago(800 * 24 * 60 * MIN), now)).toBe("2y");
  });

  test("missing or broken dates give nothing", () => {
    expect(shortAge(undefined, now)).toBe("");
    expect(shortAge("nope", now)).toBe("");
  });
});
