import { describe, expect, test } from "vite-plus/test";
import { parseWhere, propertyStats } from "../src/board/commands.ts";

describe("board commands", () => {
  test("propertyStats: scalar keys most used first, dates and tags left out", () => {
    const s = propertyStats([
      { properties: { type: "plan", status: "active", updated: "2026-11-01", tags: ["a"] } },
      { properties: { type: "plan", status: "draft", owner: "Sam" } },
      { properties: { type: "book", status: "draft", list: ["x"] } },
    ]);
    expect(s.keys).toEqual([
      { key: "status", n: 3 },
      { key: "type", n: 3 },
      { key: "owner", n: 1 },
    ]);
    expect(s.pairs.slice(0, 2)).toEqual([
      { key: "type", value: "plan", n: 2 },
      { key: "status", value: "draft", n: 2 },
    ]);
  });

  test("parseWhere", () => {
    expect(parseWhere(" type = plan ")).toEqual({ type: "plan" });
    expect(parseWhere("url=a=b")).toEqual({ url: "a=b" });
    expect(parseWhere("plan")).toBeNull();
    expect(parseWhere("=plan")).toBeNull();
    expect(parseWhere("type=")).toBeNull();
  });
});
