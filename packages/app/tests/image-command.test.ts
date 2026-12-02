import type { NotesClient } from "@nota/client";
import { QueryClient } from "@tanstack/react-query";
import { docState, type EditorView } from "@nota/editor";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { registerBuiltins } from "../src/builtins/index.tsx";
import { noteHandlers } from "../src/editorHandlers.ts";
import { createRegistry, type CommandContext } from "../src/registry.ts";
import { attachNoteImages, hasNoteImages } from "../src/viewer/noteImages.ts";
import { useViewer } from "../src/viewer/store.ts";

vi.mock("@nota/ui/sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const client = {
  kind: "web",
  fileUrl: (p: string, from?: string) => `/f/${from ? `${from}::` : ""}${p}`,
} as unknown as NotesClient;

/** An editor stand-in: the command only reads the state. */
function view(doc: string) {
  return { state: docState(doc) } as unknown as EditorView;
}

const ctx = (notePath: string | undefined, kind = "note") =>
  ({ client, notePath, route: { kind, path: notePath } }) as unknown as CommandContext;

describe("⌘K: Preview images in this note", () => {
  let detach: () => void = () => {};
  beforeEach(() => useViewer.getState().close());
  afterEach(() => detach());

  const open = (path: string, doc: string) => {
    detach = attachNoteImages(path, view(doc), noteHandlers(client, new QueryClient(), path));
  };
  const command = () => {
    const r = createRegistry();
    registerBuiltins(r);
    return r.command("image.preview")!;
  };

  test("is registered with a clear title", () => {
    expect(command().title).toBe("Preview images in this note");
  });

  test("is offered only when the open note has images", () => {
    open("N.md", "# Hi\n\nno pictures here");
    expect(command().when!(ctx("N.md"))).toBe(false);
    detach();
    open("N.md", "text\n\n![a](a.png)");
    expect(command().when!(ctx("N.md"))).toBe(true);
    // Another note, no note, or another screen: not offered.
    expect(command().when!(ctx("Other.md"))).toBe(false);
    expect(command().when!(ctx(undefined))).toBe(false);
    expect(command().when!(ctx("N.md", "list"))).toBe(false);
  });

  test("an image far down the note counts: the list comes from the text, not the screen", () => {
    open("N.md", `${"line\n\n".repeat(500)}![far](far.png)`);
    expect(hasNoteImages("N.md")).toBe(true);
  });

  test("opens the viewer at the first image with all of them", () => {
    open("Dir/N.md", "![one](a.png)\n\n![[b.png]]\n\n![](c.png)");
    void command().run(ctx("Dir/N.md"));
    const cur = useViewer.getState().current!;
    expect(cur.index).toBe(0);
    expect(cur.items.map((i) => i.name)).toEqual(["a.png", "b.png", "c.png"]);
    expect(cur.items[0]!.url).toBe("/f/Dir/a.png");
  });

  test("closing the note detaches it", () => {
    open("N.md", "![a](a.png)");
    detach();
    expect(hasNoteImages("N.md")).toBe(false);
  });
});
