import type { ImageGallery } from "@nota/editor";
import { vaultPath } from "../lib/notes.ts";
import type { ViewerItem } from "./store.ts";

/** The last part of a path as written, decoded. */
export function imageName(src: string): string {
  const last =
    src
      .replace(/[?#].*$/, "")
      .split("/")
      .pop() ?? src;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/**
 * The viewer's items for the images of the note at `from`: the URL of each
 * ([resolve]), in document order. An image that cannot be found is left out
 * (it shows as a placeholder in the note), and the index follows the
 * clicked image to its place in what is left.
 */
export function galleryItems(
  gallery: ImageGallery,
  from: string,
  resolve: (src: string, wiki: boolean) => string | null,
  /** The vault path of a wiki embed (found by name), when known. */
  findPath?: (src: string) => string | undefined,
): { items: ViewerItem[]; index: number } {
  const items: ViewerItem[] = [];
  let index = 0;
  gallery.images.forEach((img, i) => {
    const url = resolve(img.src, img.wiki);
    if (!url) return;
    if (i === gallery.index) index = items.length;
    const path = img.wiki ? findPath?.(img.src) : vaultPath(img.src, from)?.path;
    items.push({
      url,
      name: imageName(img.src),
      ...(img.alt ? { alt: img.alt } : {}),
      ...(path ? { path } : {}),
    });
  });
  return { items, index };
}
