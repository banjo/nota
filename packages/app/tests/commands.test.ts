import { describe, expect, test } from "vite-plus/test";
import { rankCommands } from "../src/lib/commands.ts";

const cmd = (title: string, keywords?: string[]) => ({ title, keywords });

describe("rankCommands", () => {
  const all = [
    cmd("Stop sharing", ["share", "unshare"]),
    cmd("Copy share link"),
    cmd("Share note…", ["publish", "dela"]),
    cmd("Add folder…"),
    cmd("Print note…", ["skriv ut"]),
  ];
  const titles = (q: string) => rankCommands(all, q).map((c) => c.title);

  test("a title starting with the query first, then title words, then keywords", () => {
    expect(titles("share")).toEqual(["Share note…", "Copy share link", "Stop sharing"]);
  });

  test("matches word starts, not anywhere inside a word", () => {
    expect(titles("are")).toEqual([]);
    expect(titles("sh li")).toEqual(["Copy share link"]);
  });

  test("keywords, folded and split into words", () => {
    expect(titles("dela")).toEqual(["Share note…"]);
    expect(titles("ut")).toEqual(["Print note…"]);
  });

  test("no query keeps the order", () => {
    expect(rankCommands(all, "  ")).toBe(all);
  });
});
