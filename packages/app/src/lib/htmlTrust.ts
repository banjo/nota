import type { NotesClient, VaultInfo } from "@nota/client";
import type { HtmlTrust } from "@nota/editor";
import type { QueryClient } from "@tanstack/react-query";
import { vaultKey } from "../plugins/trust.ts";
import { keys } from "../queries.ts";

// Which embedded HTML files may run their scripts, per device
// (docs/markdown.md#html). Like plugins (plugins/trust.ts), stored in
// localStorage only, never synced: a page that arrives through sync, or
// changes, runs no scripts until they are allowed here for its bytes.
//
//   localStorage["nota:html:trust"] = { [vaultKey]: { [path]: sha256 } }

export const HTML_TRUST_KEY = "nota:html:trust";

type TrustMap = Record<string, Record<string, string>>;

function read(storage: Storage | null): TrustMap {
  try {
    const v = JSON.parse(storage?.getItem(HTML_TRUST_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as TrustMap) : {};
  } catch {
    return {};
  }
}

/** The HTML trust of the vault at `key` (plugins/trust.ts vaultKey); null key: nothing runs. */
export function createHtmlTrust(key: () => string | null, storage: Storage | null): HtmlTrust {
  return {
    allowed(path, hash) {
      const k = key();
      return !!k && !!hash && read(storage)[k]?.[path] === hash;
    },
    set(path, hash, on) {
      const k = key();
      if (!k) return;
      const all = read(storage);
      const mine = { ...all[k] };
      if (on) mine[path] = hash;
      else delete mine[path];
      if (Object.keys(mine).length) all[k] = mine;
      else delete all[k];
      try {
        storage?.setItem(HTML_TRUST_KEY, JSON.stringify(all));
      } catch {
        // Storage full or off: the scripts run until the card reloads.
      }
    },
  };
}

function deviceStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The open vault's HTML trust on this device. */
export const htmlTrustFor = (client: NotesClient, qc: QueryClient): HtmlTrust =>
  createHtmlTrust(() => {
    const info = qc.getQueryData<VaultInfo>(keys.info);
    return info ? vaultKey(client.kind, info) : null;
  }, deviceStorage());

/** The HTML files a note embeds (![[x.html]], ![](x.html)), as written, in order. */
export function htmlEmbeds(body: string): { src: string; wiki: boolean }[] {
  const out: { src: string; wiki: boolean }[] = [];
  for (const m of body.matchAll(
    /!\[\[([^\]|#]+?\.html?)(?:[#|][^\]]*)?\]\]|!\[[^\]]*\]\(<?([^)\s>]+?\.html?)>?\)/gi,
  )) {
    if (m[1]) out.push({ src: m[1].trim(), wiki: true });
    else if (m[2]) out.push({ src: m[2], wiki: false });
  }
  return out;
}
