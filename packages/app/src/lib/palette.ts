import { fold } from "./folders.ts";

/** What the palette lists: everything, or one kind of thing. */
export type Scope = "all" | "note" | "cmd" | "folder" | "tag";

export const SCOPES: { id: Scope; label: string }[] = [
  { id: "all", label: "All" },
  { id: "note", label: "Notes" },
  { id: "cmd", label: "Commands" },
  { id: "folder", label: "Folders" },
  { id: "tag", label: "Tags" },
];

const PREFIXES: Record<string, Exclude<Scope, "all" | "note">> = {
  ">": "cmd",
  "/": "folder",
  "#": "tag",
};

/**
 * The scope in effect and the text to search for. With the scope on "all", a
 * leading ">" (commands), "/" (folders) or "#" (tags) narrows the list and is
 * not part of the search.
 */
export function parseScope(raw: string, scope: Scope): { scope: Scope; query: string } {
  const narrowed = scope === "all" ? PREFIXES[raw[0] ?? ""] : undefined;
  return narrowed
    ? { scope: narrowed, query: raw.slice(1).trimStart() }
    : { scope, query: raw.trim() };
}

/** The next (or previous) scope for Tab (Shift+Tab), wrapping. */
export function cycleScope(scope: Scope, back = false): Scope {
  const i = SCOPES.findIndex((s) => s.id === scope);
  return SCOPES[(i + (back ? -1 : 1) + SCOPES.length) % SCOPES.length]!.id;
}

/**
 * `text` in pieces, each flagged when a word of the query is in it:
 * "cal" in "Calendar" gives [Cal (hit), endar]. Case and accents are ignored.
 */
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [{ text, hit: false }];
  const folded = fold(text);
  // Folding can change the length (some ligatures); then there is nothing to mark.
  if (folded.length !== text.length) return [{ text, hit: false }];
  const on = Array.from({ length: text.length }, () => false);
  for (const w of words)
    for (let i = folded.indexOf(w); i !== -1; i = folded.indexOf(w, i + 1))
      for (let j = i; j < i + w.length; j++) on[j] = true;
  const out: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = out[out.length - 1];
    if (last && last.hit === on[i]) last.text += text[i];
    else out.push({ text: text[i]!, hit: on[i]! });
  }
  return out;
}

/** "12m", "3h", "4d", "2w", "5mo", "1y": how long ago, in a few characters. */
export function shortAge(iso: string | undefined, now = Date.now()): string {
  const t = iso ? new Date(iso).getTime() : NaN;
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 14) return `${d}d`;
  if (d < 60) return `${Math.floor(d / 7)}w`;
  if (d < 365) return `${Math.floor(d / 30)}mo`;
  return `${Math.floor(d / 365)}y`;
}
