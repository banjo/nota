import type { Attachment, AttachmentList, NotesClient } from "@nota/client";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { noteHandlers } from "../src/editorHandlers.ts";
import { keys } from "../src/queries.ts";
import { attachmentItems, galleryItems, imageName } from "../src/viewer/gallery.ts";
import { useViewer } from "../src/viewer/store.ts";

vi.mock("@nota/ui/sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

const client = (extra: Partial<NotesClient> = {}) =>
  ({
    kind: "web",
    // The same as the clients': a path, or a name found from the note.
    fileUrl: (p: string, from?: string) => `/f/${from ? `${from}::` : ""}${p}`,
    ...extra,
  }) as unknown as NotesClient;

describe("galleryItems", () => {
  const resolve = (src: string, wiki: boolean) =>
    src.startsWith("gone") ? null : `/u/${wiki ? "w:" : ""}${src}`;

  test("keeps document order, names the files and follows the opened one", () => {
    const { items, index } = galleryItems(
      {
        images: [
          { src: "a.png", wiki: false, alt: "first" },
          { src: "b%20c.png", wiki: false, alt: "" },
          { src: "Sub/d.svg", wiki: true, alt: "d.svg" },
        ],
        index: 2,
      },
      "Notes/Plan.md",
      resolve,
    );
    expect(index).toBe(2);
    expect(items).toEqual([
      { url: "/u/a.png", name: "a.png", alt: "first", path: "Notes/a.png" },
      { url: "/u/b%20c.png", name: "b c.png", path: "Notes/b c.png" },
      { url: "/u/w:Sub/d.svg", name: "d.svg", alt: "d.svg" },
    ]);
  });

  test("an image that is missing is left out and the index moves with it", () => {
    const { items, index } = galleryItems(
      {
        images: [
          { src: "gone.png", wiki: false, alt: "" },
          { src: "a.png", wiki: false, alt: "" },
          { src: "b.png", wiki: false, alt: "" },
        ],
        index: 2,
      },
      "N.md",
      resolve,
    );
    expect(items.map((i) => i.name)).toEqual(["a.png", "b.png"]);
    expect(index).toBe(1);
  });

  test("imageName decodes, drops query and hash, and survives bad escapes", () => {
    expect(imageName("../x/My%20pic.png?v=2#a")).toBe("My pic.png");
    expect(imageName("100%.png")).toBe("100%.png");
  });
});

describe("noteHandlers.onImageOpen", () => {
  beforeEach(() => useViewer.getState().close());
  const qc = () => new QueryClient();

  test("is only there when the client can serve files", () => {
    expect(noteHandlers(client({ fileUrl: undefined }), qc(), "N.md").onImageOpen).toBeUndefined();
    expect(noteHandlers(client(), qc(), "N.md").onImageOpen).toBeDefined();
  });

  test("opens the viewer on the note's images: relative paths and wiki embeds resolve like the editor's", () => {
    const h = noteHandlers(client(), qc(), "Folder/Note.md");
    h.onImageOpen!("../Attachments/a%20b.png", false, {
      images: [
        { src: "x.png", wiki: false, alt: "" },
        { src: "../Attachments/a%20b.png", wiki: false, alt: "pic" },
        { src: "c.png", wiki: true, alt: "" },
      ],
      index: 1,
    });
    const cur = useViewer.getState().current!;
    expect(cur.index).toBe(1);
    expect(cur.items.map((i) => i.url)).toEqual([
      "/f/Folder/x.png",
      "/f/Attachments/a b.png",
      "/f/Folder/Note.md::c.png",
    ]);
    expect(cur.items[1]).toMatchObject({
      name: "a b.png",
      alt: "pic",
      path: "Attachments/a b.png",
    });
  });

  test("a wiki embed gets its vault path from the cached attachments list", () => {
    const q = qc();
    const list: AttachmentList = {
      folder: "Attachments",
      files: [
        {
          path: "Attachments/b.png",
          name: "b.png",
          size: 1,
          modified: "",
          usedBy: [],
          image: true,
        },
      ],
    } as unknown as AttachmentList;
    q.setQueryData(keys.attachments, list);
    noteHandlers(client(), q, "N.md").onImageOpen!("b.png", true, {
      images: [{ src: "b.png", wiki: true, alt: "" }],
      index: 0,
    });
    expect(useViewer.getState().current!.items[0]!.path).toBe("Attachments/b.png");
  });

  test("without a gallery it opens just that image", () => {
    noteHandlers(client(), qc(), "N.md").onImageOpen!("a.png", false);
    expect(useViewer.getState().current).toEqual({
      items: [{ url: "/f/a.png", name: "a.png", path: "a.png" }],
      index: 0,
    });
  });

  test("embedded notes open their own images, from their own folder", () => {
    const h = noteHandlers(client(), qc(), "Other/Embedded.md", { embedded: true });
    h.onImageOpen!("pic.png", false);
    expect(useViewer.getState().current!.items[0]!.url).toBe("/f/Other/pic.png");
    expect(h.embedNote).toBeUndefined();
  });
});

describe("attachmentItems", () => {
  const f = (name: string, image = true, used = 0): Attachment =>
    ({
      path: `Attachments/${name}`,
      name,
      size: 1,
      modified: "",
      image,
      usedBy: Array.from({ length: used }, (_, i) => `n${i}.md`),
    }) as Attachment;
  const url = (p: string) => `/f/${p}`;
  const all = [f("a.png", true, 1), f("doc.pdf", false), f("b.png"), f("c.gif")];

  test("steps through the images of the list, not the other files", () => {
    const r = attachmentItems(all, all[2]!, url);
    expect(r.items.map((i) => i.name)).toEqual(["a.png", "b.png", "c.gif"]);
    expect(r.index).toBe(1);
    expect(r.items[1]).toEqual({
      url: "/f/Attachments/b.png",
      name: "b.png",
      path: "Attachments/b.png",
    });
  });

  test("the filter decides: only the unused images", () => {
    const unused = all.filter((x) => x.usedBy.length === 0);
    const r = attachmentItems(unused, all[3]!, url);
    expect(r.items.map((i) => i.name)).toEqual(["b.png", "c.gif"]);
    expect(r.index).toBe(1);
  });

  test("a picked image that the list no longer holds opens alone", () => {
    const r = attachmentItems([all[0]!], all[2]!, url);
    expect(r.items.map((i) => i.name)).toEqual(["b.png"]);
    expect(r.index).toBe(0);
  });
});
