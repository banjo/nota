import type { NotesClient } from "@nota/client";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, test } from "vite-plus/test";
import { registerBuiltins } from "../src/builtins/index.tsx";
import { collapsedFolders, scrollTopFor, useLocate } from "../src/lib/locate.ts";
import { type CommandContext, createRegistry } from "../src/registry.ts";
import { currentPath, type Route, useUI } from "../src/state.ts";

const r = createRegistry();
registerBuiltins(r);

const ctx = (route: Route): CommandContext => ({
  client: {} as NotesClient,
  queryClient: new QueryClient(),
  route,
  notePath: currentPath(route),
  navigate: () => {},
});

describe("collapsedFolders", () => {
  test("closes every folder, keeps sections and views", () => {
    expect(
      collapsedFolders({
        "section:folders": true,
        "section:views": false,
        "section:tags": true,
        "view:drafts": true,
        "folder:Work": true,
        "folder:Work/Deep": true,
        "folder:Other": false,
      }),
    ).toEqual({
      "section:folders": true,
      "section:views": false,
      "section:tags": true,
      "view:drafts": true,
    });
  });
});

describe("scrollTopFor", () => {
  const view = { scrollTop: 100, height: 300 };
  test("null while the row is in view", () => {
    expect(scrollTopFor(100, 28, view)).toBeNull();
    expect(scrollTopFor(372, 28, view)).toBeNull();
  });
  test("centres a row out of view, never above the top", () => {
    expect(scrollTopFor(1000, 28, view)).toBe(1000 - 150 + 14);
    expect(scrollTopFor(373, 28, view)).toBe(373 - 150 + 14);
    expect(scrollTopFor(20, 28, view)).toBe(0);
  });
});

describe("note.reveal and folders.collapseAll", () => {
  beforeEach(() => {
    useLocate.setState({ request: null });
    useUI.setState({
      route: { kind: "note", path: "Work/Deep/Deeper/a.md" },
      pane: "nav",
      sidebarOpen: false,
      expanded: { "section:folders": false, "section:views": true, "folder:Other": true },
    });
  });

  test("reveal only when a note is open", () => {
    const cmd = r.command("note.reveal")!;
    expect(cmd.when!(ctx({ kind: "home" }))).toBe(false);
    expect(cmd.when!(ctx({ kind: "list", list: { type: "recent" } }))).toBe(false);
    expect(cmd.when!(ctx({ kind: "note", path: "a.md" }))).toBe(true);
  });

  test("collapse all is always there", () => {
    expect(r.command("folders.collapseAll")!.when).toBeUndefined();
  });

  test("reveal opens the section, the sidebar and every folder above the note", async () => {
    await r.command("note.reveal")!.run(ctx(useUI.getState().route));
    const s = useUI.getState();
    expect(s.expanded).toEqual({
      "section:folders": true,
      "section:views": true,
      "folder:Other": true,
      "folder:Work": true,
      "folder:Work/Deep": true,
      "folder:Work/Deep/Deeper": true,
    });
    expect(s.sidebarOpen).toBe(true);
    expect(useLocate.getState().request).toEqual({ path: "Work/Deep/Deeper/a.md" });
  });

  test("a note at the root opens no folder", async () => {
    await r.command("note.reveal")!.run(ctx({ kind: "note", path: "a.md" }));
    expect(Object.keys(useUI.getState().expanded).filter((k) => k.startsWith("folder:"))).toEqual([
      "folder:Other",
    ]);
  });

  test("on a phone's page, reveal goes to the sidebar pane", async () => {
    useUI.setState({ pane: "main" });
    await r.command("note.reveal")!.run(ctx(useUI.getState().route));
    expect(useUI.getState().pane).toBe("nav");
  });

  test("collapse all closes folders and leaves the Folders section open", async () => {
    await r.command("note.reveal")!.run(ctx(useUI.getState().route));
    await r.command("folders.collapseAll")!.run(ctx(useUI.getState().route));
    expect(useUI.getState().expanded).toEqual({ "section:folders": true, "section:views": true });
  });
});
