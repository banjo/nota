import type { AttachmentList, NotesClient, VaultInfo } from "@nota/client";
import { type FileInfo, type ImageGallery, type PreviewHandlers, previewKind } from "@nota/editor";
import { toast } from "@nota/ui/sonner";
import type { QueryClient } from "@tanstack/react-query";
import { createHtmlTrust } from "./lib/htmlTrust.ts";
import { fail, openLink, openVaultFile, openWikilink, openWikilinkInTab } from "./actions.ts";
import {
  attachmentName,
  folderOf,
  linkText,
  relativeHref,
  resolveLink,
  splitTitle,
  vaultPath,
} from "./lib/notes.ts";
import { vaultKey } from "./plugins/trust.ts";
import { keys } from "./queries.ts";
import { useUI } from "./state.ts";
import { galleryItems } from "./viewer/gallery.ts";
import { openViewer } from "./viewer/store.ts";

/** Above this, a pasted file saves with a warning (it syncs to every device). */
const LARGE_FILE = 10 << 20;
/** The most a file may be (the server's default NOTA_SERVER_MAX_FILE_SIZE, the desktop's cap). */
export const MAX_FILE = 100 << 20;

function deviceStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const isImage = (name: string) => /\.(?:png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(name);
const sameName = (a: string, b: string) =>
  a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();

/**
 * The vault file a link (src, relative to the note at `from`) or an embed
 * (![[src]], wiki) names, found in the attachments list. A link to a file
 * outside the attachments folder is taken at its word, without a size.
 */
export function findFile(
  list: AttachmentList,
  src: string,
  wiki: boolean,
  from: string,
): FileInfo | null {
  const files = list.files;
  if (wiki) {
    const t = src.replace(/^\/+/, "");
    const near = [`${folderOf(from)}/${t}`.replace(/^\//, ""), `${list.folder}/${t}`, t];
    const key = (x: string) => x.normalize("NFC").toLowerCase();
    const hit =
      near.map((p) => files.find((f) => sameName(f.path, p))).find(Boolean) ??
      files
        .filter((f) => key(f.path) === key(t) || key(f.path).endsWith(`/${key(t)}`))
        .sort((a, b) => a.path.length - b.path.length)[0];
    return hit ? { path: hit.path, size: hit.size } : null;
  }
  const p = vaultPath(src, from);
  if (!p) return null;
  const hit = files.find((f) => sameName(f.path, p.path));
  if (hit) return { path: hit.path, size: hit.size };
  const inFolder = list.folder && p.path.toLowerCase().startsWith(`${list.folder.toLowerCase()}/`);
  return inFolder ? null : { path: p.path };
}

/**
 * What the editor of the note at `path` does with links, images, embeds
 * and pasted images. An embedded note gets its own (its links and images
 * resolve from its folder), without embeds or pasting.
 */
export function noteHandlers(
  client: NotesClient,
  qc: QueryClient,
  path: string,
  opts: { embedded?: boolean } = {},
): PreviewHandlers {
  const fileUrl = client.fileUrl?.bind(client);
  const attach = client.attach?.bind(client);
  const attachments = client.attachments?.bind(client);
  const resolveAsset = (src: string, wiki: boolean) => {
    if (wiki) return fileUrl!(src, path);
    const p = vaultPath(src, path);
    return p ? fileUrl!(p.path) : null;
  };
  return {
    onWikilink: (target, heading, o) => {
      if (o?.newTab && openWikilinkInTab(qc, target, path)) return;
      void openWikilink(client, qc, target, path, heading);
    },
    onTag: (tag) => useUI.getState().navigate({ kind: "list", list: { type: "tag", tag } }),
    onLink: (href) => void openLink(client, qc, href, path),
    ...(fileUrl && {
      resolveAsset,
      // The image full screen, with the note's other images to step through.
      onImageOpen: (src: string, wiki: boolean, gallery?: ImageGallery) => {
        const cached = qc.getQueryData<AttachmentList>(keys.attachments);
        const { items, index } = galleryItems(
          gallery ?? { images: [{ src, wiki, alt: "" }], index: 0 },
          path,
          resolveAsset,
          cached && ((s) => findFile(cached, s, true, path)?.path),
        );
        openViewer(items, index);
      },
    }),
    ...(!opts.embedded && {
      embedNote: async (target, heading) => {
        const tree = await qc.ensureQueryData({
          queryKey: keys.tree,
          queryFn: () => client.tree(),
        });
        const hit = resolveLink(target, tree.notes, path);
        if (!hit || hit.path === path) return null;
        const note = await qc.ensureQueryData({
          queryKey: keys.note(hit.path),
          queryFn: () => client.get(hit.path),
        });
        return {
          path: note.path,
          title: note.title,
          // A whole note without its title line: the embed's header shows it.
          body: heading ? note.body : splitTitle(note.body).rest,
          handlers: noteHandlers(client, qc, note.path, { embedded: true }),
        };
      },
    }),
    ...(client.readFile &&
      fileUrl && {
        readFile: (p, limit) => client.readFile!(p, limit === undefined ? undefined : { limit }),
        fileUrl: (p) => fileUrl(p),
        htmlTrust: createHtmlTrust(() => {
          const info = qc.getQueryData<VaultInfo>(keys.info);
          return info ? vaultKey(client.kind, info) : null;
        }, deviceStorage()),
      }),
    ...(client.openFile && {
      openLabel: client.kind === "web" ? "Download" : "Open",
      onOpenFile: (p) => void openVaultFile(client, p),
      fileInfo: async (src, wiki) => {
        // fetchQuery, not ensureQueryData: a file just attached made the
        // cached list stale, and its chip must find it.
        const list = attachments
          ? await qc.fetchQuery({
              queryKey: keys.attachments,
              queryFn: attachments,
              staleTime: 30_000,
            })
          : { folder: "", files: [] };
        return findFile(list, src, wiki, path);
      },
    }),
    ...(attach &&
      !opts.embedded && {
        onAttach: async (file) => {
          const name = attachmentName(file);
          if (file.size > MAX_FILE) {
            toast.error(`${name} is larger than 100 MB`, {
              description: "Files up to 100 MB can be attached.",
            });
            return null;
          }
          if (file.size > LARGE_FILE)
            toast.warning(`${name} is ${Math.round(file.size / (1 << 20))} MB`, {
              description: "Large files take long to sync to your other devices.",
            });
          try {
            const saved = await attach(name, file);
            void qc.invalidateQueries({ queryKey: keys.tree });
            void qc.invalidateQueries({ queryKey: keys.attachments });
            const href = relativeHref(path, saved);
            // Images and files that preview (a PDF, a CSV, a video) go in
            // as an embed, which shows them; other files as a link (a chip).
            if (isImage(saved) || previewKind(saved)) return `![](${href})`;
            return `[${linkText(saved.split("/").pop() ?? name)}](${href})`;
          } catch (e) {
            fail(`Couldn't save ${name}`, e);
            return null;
          }
        },
      }),
  };
}
