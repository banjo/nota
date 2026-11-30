import type { Command } from "../registry.ts";
import { fold } from "./folders.ts";

const words = (s: string) =>
  fold(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Every word of the query starts a word of the text: "sh li" matches "Copy share link". */
const startsWords = (text: string[], query: string[]) =>
  query.every((q) => text.some((w) => w.startsWith(q)));

/**
 * The commands matching a typed query, best first: a title that starts
 * with it, then titles with words that start with it, then keywords. A
 * query matches word starts only, so a letter or two doesn't list every
 * command above the notes.
 */
export function rankCommands<C extends Pick<Command, "title" | "keywords">>(
  commands: C[],
  query: string,
): C[] {
  const q = words(query);
  if (!q.length) return commands;
  const whole = q.join(" ");
  const scored: { c: C; score: number }[] = [];
  for (const c of commands) {
    const title = words(c.title);
    const score = title.join(" ").startsWith(whole)
      ? 0
      : startsWords(title, q)
        ? 1
        : startsWords([...title, ...(c.keywords ?? []).flatMap(words)], q)
          ? 2
          : -1;
    if (score >= 0) scored.push({ c, score });
  }
  return scored.sort((a, b) => a.score - b.score).map((s) => s.c);
}
