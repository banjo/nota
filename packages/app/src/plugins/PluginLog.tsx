import { Button } from "@nota/ui/button";
import { cn } from "@nota/ui/utils";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef } from "react";
import { type LogEntry, logTime } from "./log.ts";

// A plugin's log in Settings › Plugins: a disclosure under its row with
// time, level and text, and Copy and Clear. Pure: the row passes the
// entries and what the buttons do, so tests render it as it is.

const LEVEL_TONE: Record<LogEntry["level"], string> = {
  info: "text-faint",
  warn: "text-warning",
  error: "text-danger",
};

export function PluginLogView({
  entries,
  summary,
  open,
  onToggle,
  onCopy,
  onClear,
}: {
  entries: readonly LogEntry[];
  /** How heavy it is: "Started in 84 ms · last command 120 ms · 12 calls/min". */
  summary?: string;
  open: boolean;
  onToggle: () => void;
  onCopy: () => void;
  onClear: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // The newest line is the last: show it when the log opens or grows.
  useEffect(() => {
    if (open && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [open, entries.length]);
  return (
    <div className="mt-1">
      <button
        type="button"
        className="flex items-center gap-1 text-small text-muted-foreground hover:text-foreground"
        aria-expanded={open}
        onClick={onToggle}
      >
        <ChevronRight
          className={cn("size-3.5 transition-transform", open && "rotate-90")}
          aria-hidden
        />
        Log
        {entries.length ? <span className="text-faint">({entries.length})</span> : null}
      </button>
      {open ? (
        <div className="mt-1.5 flex flex-col gap-1.5">
          {summary ? (
            <p className="text-small text-muted-foreground tabular-nums" data-perf-stats="">
              {summary}
            </p>
          ) : null}
          {entries.length ? (
            <div
              ref={box}
              role="log"
              className="max-h-64 overflow-auto rounded-sm bg-code px-2 py-1.5 font-mono text-[12px] leading-[1.5]"
            >
              {entries.map((e, i) => (
                <div key={i} className="flex gap-2">
                  <span className="shrink-0 text-faint tabular-nums">{logTime(e.time)}</span>
                  <span className={cn("w-10 shrink-0", LEVEL_TONE[e.level])}>{e.level}</span>
                  <span className="min-w-0 whitespace-pre-wrap break-words text-text-soft">
                    {e.text}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-small text-faint">
              Nothing logged yet. Lines from <code className="font-mono">nota.log</code> and{" "}
              <code className="font-mono">console.log</code>, and the plugin's errors, show here.
              The log stays on this device and clears when the app closes.
            </p>
          )}
          {entries.length ? (
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={onCopy}>
                Copy
              </Button>
              <Button size="sm" variant="ghost" onClick={onClear}>
                Clear
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
