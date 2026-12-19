import type { ViewInfo } from "@nota/client";
import { Info } from "lucide-react";

/**
 * A view file's warnings (unknown keys a newer client wrote, and the
 * like), quietly under the view's heading: the view still works, but
 * the file says something this version ignores.
 */
export function ViewNotice({ view }: { view: Pick<ViewInfo, "file" | "warnings"> }) {
  if (!view.warnings?.length) return null;
  return (
    <ul className="flex flex-col gap-0.5 text-small text-faint" aria-label="View file notes">
      {view.warnings.map((w) => (
        <li key={w} className="flex items-start gap-1.5">
          <Info className="mt-px size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {view.file.split("/").pop()}: {w}
          </span>
        </li>
      ))}
    </ul>
  );
}
