import { describe, expect, test } from "vite-plus/test";
import { pathToRoute, routeToPath, sameScreen } from "../src/lib/routeUrl.ts";
import type { Route } from "../src/state.ts";

// The web app's URLs: every screen has a path, and the path brings the
// same screen back.
describe("route ↔ path", () => {
  const table: [Route, string][] = [
    [{ kind: "home" }, "/"],
    [{ kind: "note", path: "Plan.md" }, "/n/Plan"],
    [{ kind: "note", path: "Projekt/Möte v1.2.md" }, "/n/Projekt/M%C3%B6te%20v1.2"],
    [{ kind: "note", path: "a.b.md" }, "/n/a.b"],
    [{ kind: "note", path: "Å/ä ö.md" }, "/n/%C3%85/%C3%A4%20%C3%B6"],
    [{ kind: "note", path: "C# 100% ?.md" }, "/n/C%23%20100%25%20%3F"],
    [{ kind: "note", path: "x.md.md" }, "/n/x.md"],
    [{ kind: "note", path: "Notes.MD" }, "/n/Notes.MD"],
    [{ kind: "list", list: { type: "folder", path: "Projekt/Nota" } }, "/f/Projekt/Nota"],
    [{ kind: "list", list: { type: "folder", path: "" } }, "/f"],
    [{ kind: "list", list: { type: "tag", tag: "work/q4" } }, "/tag/work/q4"],
    [{ kind: "list", list: { type: "tag", tag: "möte" } }, "/tag/m%C3%B6te"],
    [{ kind: "list", list: { type: "view", id: "drafts", name: "" } }, "/view/drafts"],
    [{ kind: "list", list: { type: "recent" } }, "/recent"],
    [{ kind: "inbox" }, "/inbox"],
    [{ kind: "trash" }, "/trash"],
    [{ kind: "attachments" }, "/attachments"],
    [{ kind: "replace" }, "/replace"],
    [{ kind: "settings" }, "/settings"],
    [
      { kind: "html", path: "Attachments/Kalender v2.html" },
      "/html/Attachments/Kalender%20v2.html",
    ],
  ];

  test.each(table)("%j is %s and back", (route, path) => {
    expect(routeToPath(route)).toBe(path);
    expect(pathToRoute(path)).toEqual(route);
  });

  test("paths are NFC before they are encoded", () => {
    const nfd = "Mo\u0308te.md";
    expect(routeToPath({ kind: "note", path: nfd })).toBe("/n/M%C3%B6te");
    expect(pathToRoute("/n/Mo%CC%88te")).toEqual({ kind: "note", path: "Möte.md" });
  });

  test("what a URL can't name is left out", () => {
    expect(routeToPath({ kind: "note", path: "a.md", anchor: "Mål", via: "open" })).toBe("/n/a");
    expect(routeToPath({ kind: "external", id: "x1" })).toBe("/");
    expect(routeToPath({ kind: "html", path: "a.html", from: "n.md" })).toBe("/html/a.html");
  });

  test("a view keeps only its id; the list looks the name up", () => {
    expect(routeToPath({ kind: "list", list: { type: "view", id: "v", name: "Drafts" } })).toBe(
      "/view/v",
    );
  });

  test("a trailing slash is the same screen", () => {
    expect(pathToRoute("/inbox/")).toEqual({ kind: "inbox" });
    expect(pathToRoute("/n/a/b/")).toEqual({ kind: "note", path: "a/b.md" });
  });

  test.each([
    "/n",
    "/n/",
    "/n/../secret",
    "/n/a/../b",
    "/n/./a",
    "/n/a//b",
    "/n/%2E%2E/x",
    "/n/a%2Fb",
    "/n/%E0%A4%A",
    "/tag",
    "/view",
    "/view/a/b",
    "/html",
    "/html/../x.html",
    "/inbox/x",
    "/signup",
    "/connect",
    "/devices",
    "/nope",
  ])("%s names no screen", (path) => {
    expect(pathToRoute(path)).toBeNull();
  });

  test("two routes are the same screen when their paths are", () => {
    expect(
      sameScreen({ kind: "note", path: "a.md" }, { kind: "note", path: "a.md", anchor: "h" }),
    ).toBe(true);
    expect(sameScreen({ kind: "note", path: "a.md" }, { kind: "note", path: "b.md" })).toBe(false);
  });
});
