import type { NotesClient } from "@nota/client";
import { QueryClient } from "@tanstack/react-query";
import { docState, type EditorView } from "@nota/editor";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { registerBuiltins } from "../src/builtins/index.tsx";
import { noteHandlers } from "../src/editorHandlers.ts";
import { createRegistry, type CommandContext } from "../src/registry.ts";
import { useUI } from "../src/state.ts";
import { attachNoteImages } from "../src/viewer/noteImages.ts";

vi.mock("@nota/ui/sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const client = {
  kind: "web",
  fileUrl: (p: string) => `/f/${p}`,
  readFile: async () => new ArrayBuffer(0),
  openFile: async () => {},
  attachments: async () => ({
    folder: "Attachments",
    files: [{ path: "Attachments/proto.html", size: 10 }],
  }),
} as unknown as NotesClient;

const view = (doc: string) => ({ state: docState(doc) }) as unknown as EditorView;

const ctx = (notePath: string | undefined, kind = "note") =>
  ({ client, notePath, route: { kind, path: notePath } }) as unknown as CommandContext;

describe("⌘K: Open HTML full screen", () => {
  let detach: () => void = () => {};
  beforeEach(() => useUI.getState().navigate({ kind: "home" }));
  afterEach(() => detach());

  const open = (path: string, doc: string) => {
    detach = attachNoteImages(path, view(doc), noteHandlers(client, new QueryClient(), path));
  };
  const command = () => {
    const r = createRegistry();
    registerBuiltins(r);
    return r.command("html.fullscreen")!;
  };

  test("is offered only when the open note embeds an HTML file", () => {
    open("N.md", "a [link](proto.html) and ![[shot.png]]");
    expect(command().when!(ctx("N.md"))).toBe(false);
    detach();
    open("N.md", "text\n\n![[proto.html]]");
    expect(command().when!(ctx("N.md"))).toBe(true);
    expect(command().when!(ctx("Other.md"))).toBe(false);
    expect(command().when!(ctx("N.md", "list"))).toBe(false);
  });

  test("opens the embedded file full screen, coming back to the note", async () => {
    open("N.md", "![[proto.html]]");
    await command().run(ctx("N.md"));
    expect(useUI.getState().route).toEqual({
      kind: "html",
      path: "Attachments/proto.html",
      from: "N.md",
    });
  });
});
