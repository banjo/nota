import type { Note, NotesClient, Tree } from "@nota/client";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, test, vi } from "vite-plus/test";
import { noteHandlers } from "../src/editorHandlers.ts";
import { attachmentName, fileLinkAt, relativeHref, vaultPath } from "../src/lib/notes.ts";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn() }));
vi.mock("@nota/ui/sonner", () => ({ toast }));

describe("vaultPath", () => {
  test("resolves a link against the note's folder, decoded, inside the vault", () => {
    const from = "Projekt/Nota/Plan.md";
    expect(vaultPath("bild.png", from)).toEqual({ path: "Projekt/Nota/bild.png" });
    expect(vaultPath("../../Attachments/Pasted%20image%201.png", from)).toEqual({
      path: "Attachments/Pasted image 1.png",
    });
    expect(vaultPath("/Attachments/a.png#x", from)).toEqual({
      path: "Attachments/a.png",
      hash: "x",
    });
    expect(vaultPath("<mapp/med mellanslag.png>", "A.md")).toEqual({
      path: "mapp/med mellanslag.png",
    });
    for (const href of [
      "https://x.se/a.png",
      "data:image/png;base64,AA",
      "//cdn/a.png",
      "#rubrik",
      "../../../ut.png",
      "mapp/",
    ])
      expect(vaultPath(href, from), href).toBeNull();
  });
});

describe("relativeHref", () => {
  test("links a file from a note with a relative, encoded path", () => {
    expect(relativeHref("Projekt/Nota/Plan.md", "Attachments/Pasted image 1.png")).toBe(
      "../../Attachments/Pasted%20image%201.png",
    );
    expect(relativeHref("Plan.md", "Attachments/a.png")).toBe("Attachments/a.png");
    expect(relativeHref("Attachments/Om.md", "Attachments/Möte.png")).toBe("M%C3%B6te.png");
    // Round trip: the link resolves back to the file.
    const from = "a/b/Note.md";
    expect(vaultPath(relativeHref(from, "a/c/x y.png"), from)).toEqual({ path: "a/c/x y.png" });
  });
});

describe("attachmentName", () => {
  const now = new Date(2026, 10, 25, 14, 30, 12);
  test("keeps a dropped file's name; a pasted one is named like Obsidian's", () => {
    expect(attachmentName({ name: "skiss.png", type: "image/png" }, now)).toBe("skiss.png");
    expect(attachmentName({ name: "image.png", type: "image/png" }, now)).toBe(
      "Pasted image 20261125143012.png",
    );
    expect(attachmentName({ name: "", type: "image/jpeg" }, now)).toBe(
      "Pasted image 20261125143012.jpg",
    );
  });
});

const note = (path: string, body: string): Note => ({
  path,
  folder: path.split("/").slice(0, -1).join("/"),
  title: body.split("\n")[0]!.replace(/^#\s*/, ""),
  tags: [],
  properties: {},
  modified: "",
  size: 0,
  version: 1,
  hash: "",
  body,
  content: body,
  backlinks: [],
  links: [],
});

function fakeClient(over: Partial<NotesClient> = {}) {
  const notes = [
    note("Projekt/Plan.md", "# Plan\n\nText"),
    note("Arkiv/Mål.md", "# Mål\n\nBli klara."),
  ];
  const tree: Tree = { inbox: "Inbox", folders: [], notes, cursor: 0 };
  return {
    kind: "desktop",
    tree: async () => tree,
    get: async (p: string) => notes.find((n) => n.path === p)!,
    fileUrl: (p: string, from?: string) => `notafile://vault/${p}${from ? `?from=${from}` : ""}`,
    attach: vi.fn(async (name: string) => `Attachments/${name}`),
    ...over,
  } as unknown as NotesClient;
}

describe("noteHandlers", () => {
  test("resolve images from the note: paths against its folder, ![[names]] by the backend", () => {
    const h = noteHandlers(fakeClient(), new QueryClient(), "Projekt/Plan.md");
    expect(h.resolveAsset!("../Attachments/a%20b.png", false)).toBe(
      "notafile://vault/Attachments/a b.png",
    );
    expect(h.resolveAsset!("a.png", true)).toBe("notafile://vault/a.png?from=Projekt/Plan.md");
    expect(h.resolveAsset!("https://x.se/a.png", false)).toBeNull();
  });

  test("leave images as links where the client can't show files", () => {
    const h = noteHandlers(
      fakeClient({ fileUrl: undefined, attach: undefined }),
      new QueryClient(),
      "A.md",
    );
    expect(h.resolveAsset).toBeUndefined();
    expect(h.onAttach).toBeUndefined();
  });

  test("save a pasted image to Attachments and link it relatively", async () => {
    const attach = vi.fn(async (name: string) => `Attachments/${name}`);
    const h = noteHandlers(fakeClient({ attach }), new QueryClient(), "Projekt/Plan.md");
    const file = new File(["PNG"], "image.png", { type: "image/png" });
    const md = await h.onAttach!(file);
    expect(md).toMatch(/^!\[\]\(\.\.\/Attachments\/Pasted%20image%20\d{14}\.png\)$/);
    expect(attach).toHaveBeenCalledWith(expect.stringMatching(/^Pasted image \d{14}\.png$/), file);
  });

  test("a failed upload inserts nothing and says why", async () => {
    const client = fakeClient({
      attach: vi.fn(async () => Promise.reject(new Error("too large"))),
    });
    const h = noteHandlers(client, new QueryClient(), "Plan.md");
    expect(await h.onAttach!(new File(["x"], "a.png", { type: "image/png" }))).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("Couldn't save a.png", { description: "too large" });
  });

  test("read files for preview cards where the client can", async () => {
    const readFile = vi.fn(async () => new ArrayBuffer(3));
    const openFile = vi.fn(async () => ({ revealed: false }));
    const h = noteHandlers(fakeClient({ readFile, openFile }), new QueryClient(), "Plan.md");
    expect(h.fileUrl!("Attachments/clip.mp4")).toBe("notafile://vault/Attachments/clip.mp4");
    await h.readFile!("Attachments/a.txt", 262144);
    expect(readFile).toHaveBeenLastCalledWith("Attachments/a.txt", { limit: 262144 });
    await h.readFile!("Attachments/a.pdf");
    expect(readFile).toHaveBeenLastCalledWith("Attachments/a.pdf", undefined);
    expect(h.openLabel).toBe("Open");
    const web = noteHandlers(
      fakeClient({ kind: "web", readFile, openFile } as Partial<NotesClient>),
      new QueryClient(),
      "Plan.md",
    );
    expect(web.openLabel).toBe("Download");
    expect(noteHandlers(fakeClient(), new QueryClient(), "Plan.md").readFile).toBeUndefined();
  });

  test("embed a note without its title, a section with it, one level deep", async () => {
    const h = noteHandlers(fakeClient(), new QueryClient(), "Projekt/Plan.md");
    const whole = await h.embedNote!("Mål");
    expect(whole).toMatchObject({ path: "Arkiv/Mål.md", title: "Mål", body: "Bli klara." });
    expect(whole!.handlers.embedNote).toBeUndefined();
    expect(whole!.handlers.onAttach).toBeUndefined();
    expect(whole!.handlers.resolveAsset!("x.png", false)).toBe("notafile://vault/Arkiv/x.png");
    expect((await h.embedNote!("Mål", "Mål"))!.body).toBe("# Mål\n\nBli klara.");
    expect(await h.embedNote!("Saknas")).toBeNull();
    expect(await h.embedNote!("Plan")).toBeNull(); // itself
  });
});

describe("file attachments", () => {
  const now = new Date(2026, 11, 1, 9, 5, 7);

  test("attachmentName keeps a file's name, and names a nameless one", () => {
    expect(attachmentName({ name: "Kontrakt.pdf", type: "application/pdf" }, now)).toBe(
      "Kontrakt.pdf",
    );
    expect(attachmentName({ name: "", type: "application/pdf" }, now)).toBe(
      "Pasted file 20261201090507.pdf",
    );
    expect(attachmentName({ name: "", type: "text/plain" }, now)).toBe(
      "Pasted file 20261201090507.txt",
    );
    expect(attachmentName({ name: "", type: "" }, now)).toBe("Pasted file 20261201090507");
    expect(attachmentName({ name: "", type: "image/png" }, now)).toBe(
      "Pasted image 20261201090507.png",
    );
  });

  test("relativeHref escapes parentheses, so any name stays one link", () => {
    expect(relativeHref("Plan.md", "Attachments/Avtal (slutlig).pdf")).toBe(
      "Attachments/Avtal%20%28slutlig%29.pdf",
    );
    expect(vaultPath(relativeHref("a/Plan.md", "Attachments/x).pdf"), "a/Plan.md")).toEqual({
      path: "Attachments/x).pdf",
    });
  });

  test("a file goes in as a link, an image or a file that previews as an embed", async () => {
    const attach = vi.fn(async (name: string) => `Attachments/${name}`);
    const h = noteHandlers(fakeClient({ attach }), new QueryClient(), "Projekt/Plan.md");
    const pdf = new File(["%PDF"], "Kontrakt.pdf", { type: "application/pdf" });
    expect(await h.onAttach!(pdf)).toBe("![](../Attachments/Kontrakt.pdf)");
    const csv = new File(["a,b"], "data.csv", { type: "text/csv" });
    expect(await h.onAttach!(csv)).toBe("![](../Attachments/data.csv)");
    const docx = new File(["PK"], "Brev.docx");
    expect(await h.onAttach!(docx)).toBe("[Brev.docx](../Attachments/Brev.docx)");
    const odd = new File(["x"], "a [1] (b).docx");
    expect(await h.onAttach!(odd)).toBe(
      "[a \\[1\\] (b).docx](../Attachments/a%20%5B1%5D%20%28b%29.docx)",
    );
    const png = new File(["PNG"], "skiss.png", { type: "image/png" });
    expect(await h.onAttach!(png)).toBe("![](../Attachments/skiss.png)");
  });

  test("a file over 100 MB is refused with a toast; over 10 MB warns", async () => {
    const attach = vi.fn(async (name: string) => `Attachments/${name}`);
    const h = noteHandlers(fakeClient({ attach }), new QueryClient(), "Plan.md");
    const big = { name: "film.mov", type: "video/quicktime", size: 101 * 1024 * 1024 } as File;
    expect(await h.onAttach!(big)).toBeNull();
    expect(attach).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenLastCalledWith("film.mov is larger than 100 MB", {
      description: "Files up to 100 MB can be attached.",
    });
    const large = { name: "scan.zip", type: "application/zip", size: 12 * 1024 * 1024 } as File;
    expect(await h.onAttach!(large)).toBe("[scan.zip](Attachments/scan.zip)");
    expect(toast.warning).toHaveBeenLastCalledWith("scan.zip is 12 MB", {
      description: "Large files take long to sync to your other devices.",
    });
  });

  const list = {
    folder: "Attachments",
    files: [
      {
        path: "Attachments/a.pdf",
        name: "a.pdf",
        size: 2048,
        modified: "",
        image: false,
        usedBy: [],
      },
      {
        path: "Attachments/sub/Möte.docx",
        name: "Möte.docx",
        size: 10,
        modified: "",
        image: false,
        usedBy: [],
      },
    ],
  };

  test("fileInfo finds a linked or embedded file with its size", async () => {
    const attachments = vi.fn(async () => list);
    const openFile = vi.fn(async () => ({ revealed: false }));
    const h = noteHandlers(
      fakeClient({ attachments, openFile }),
      new QueryClient(),
      "Projekt/Plan.md",
    );
    expect(await h.fileInfo!("../Attachments/a.pdf", false)).toEqual({
      path: "Attachments/a.pdf",
      size: 2048,
    });
    expect(await h.fileInfo!("a.pdf", true)).toEqual({ path: "Attachments/a.pdf", size: 2048 });
    expect(await h.fileInfo!("mo\u0308te.DOCX", true)).toEqual({
      path: "Attachments/sub/Möte.docx",
      size: 10,
    });
    expect(await h.fileInfo!("../Attachments/saknas.pdf", false)).toBeNull();
    expect(await h.fileInfo!("saknas.pdf", true)).toBeNull();
    // Outside the attachments folder: there, size unknown.
    expect(await h.fileInfo!("rapport.pdf", false)).toEqual({ path: "Projekt/rapport.pdf" });
    expect(await h.fileInfo!("../../ut.pdf", false)).toBeNull();
    expect(attachments).toHaveBeenCalledTimes(1);
  });

  test("a chip or a link to a file opens it; an executable is only shown", async () => {
    const openFile = vi.fn(async (p: string) => ({ revealed: p.endsWith(".command") }));
    const h = noteHandlers(fakeClient({ openFile }), new QueryClient(), "Projekt/Plan.md");
    h.onOpenFile!("Attachments/a.pdf");
    expect(openFile).toHaveBeenLastCalledWith("Attachments/a.pdf", {});
    h.onOpenFile!("Attachments/evil.command");
    await vi.waitFor(() =>
      expect(toast).toHaveBeenLastCalledWith("Shown evil.command in its folder", {
        description: "Nota never opens apps or scripts from a note.",
      }),
    );
    h.onLink!("../Attachments/b%20c.zip");
    await vi.waitFor(() => expect(openFile).toHaveBeenLastCalledWith("Attachments/b c.zip", {}));
  });

  test("without openFile there are no chips", () => {
    const h = noteHandlers(fakeClient(), new QueryClient(), "Plan.md");
    expect(h.onOpenFile).toBeUndefined();
  });

  test("fileLinkAt finds the file link or embed under the cursor", () => {
    const line = "Se [Avtal](../Attachments/a.pdf) och ![[b.zip]] och [n](Note.md) och ![](c.png)";
    expect(fileLinkAt(line, 5)).toEqual({ src: "../Attachments/a.pdf", wiki: false });
    expect(fileLinkAt(line, line.indexOf("b.zip"))).toEqual({ src: "b.zip", wiki: true });
    expect(fileLinkAt(line, line.indexOf("Note.md"))).toBeNull();
    expect(fileLinkAt(line, line.indexOf("c.png"))).toBeNull();
    expect(fileLinkAt(line, 1)).toBeNull();
  });
});
