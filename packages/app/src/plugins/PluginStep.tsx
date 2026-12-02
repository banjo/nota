import { CommandGroup, CommandItem, CommandShortcut } from "@nota/ui/command";
import { CornerDownLeft } from "lucide-react";
import { fold } from "../lib/folders.ts";
import { answer, type PendingPrompt, usePluginPrompt } from "./prompt.ts";

export interface StepRow {
  /** What choosing the row answers with. */
  value: string;
  label: string;
  detail?: string;
}

/** The rows of a step for the typed query: the matching picks, or the one "use this text" row. */
export function stepRows(p: PendingPrompt, query: string): StepRow[] {
  if (p.kind === "input") {
    const text = query.trim();
    return [{ value: query, label: text ? `Use “${text}”` : "Continue" }];
  }
  const q = fold(query.trim());
  const items = q
    ? p.items.filter((it) => fold(`${it.label} ${it.detail ?? ""}`).includes(q))
    : p.items;
  return items.slice(0, 200);
}

/** ⌘K as a plugin's pick list or text field (mode "plugin"). */
export function PluginStep({ query }: { query: string }) {
  const p = usePluginPrompt((s) => s.prompt);
  if (!p) return null;
  const rows = stepRows(p, query);
  return rows.length ? (
    <CommandGroup heading={p.from}>
      {rows.map((r, i) => (
        <CommandItem
          // An input's one row keeps its key and value while you type: a
          // row re-made per keystroke could leave ⌘K's selection on the
          // old one, and Enter would do nothing.
          key={p.kind === "input" ? "input" : `${i}:${r.value}`}
          value={p.kind === "input" ? "step:input" : `step:${i}:${r.value}`}
          onSelect={() => answer(r.value)}
        >
          {p.kind === "input" ? (
            <CornerDownLeft className="size-[15px]" strokeWidth={1.75} />
          ) : null}
          <span className="min-w-0 flex-1 truncate">{r.label}</span>
          {r.detail ? (
            <span className="ml-3 shrink-0 text-small text-faint">{r.detail}</span>
          ) : null}
          {p.kind === "input" ? <CommandShortcut>↵</CommandShortcut> : null}
        </CommandItem>
      ))}
    </CommandGroup>
  ) : null;
}
