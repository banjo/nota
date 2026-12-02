import {
  Fullscreen,
  FullscreenClose,
  FullscreenContent,
  FullscreenTitle,
} from "@nota/ui/fullscreen";
import { cn } from "@nota/ui/utils";
import { ChevronLeft, ChevronRight, Download, ExternalLink, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { openVaultFile } from "../actions.ts";
import { useClient } from "../context.ts";
import { useViewer } from "./store.ts";
import { useZoomPan } from "./useZoomPan.ts";

const chrome =
  "grid size-9 shrink-0 place-items-center rounded-full bg-white/10 text-white outline-none transition-colors duration-150 hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/70 disabled:pointer-events-none disabled:opacity-30 pointer-coarse:size-11";

/** The image's own name, or what the alt text adds to it. */
const caption = (name: string, alt?: string) => {
  const a = alt?.trim();
  return a && a.toLowerCase() !== name.toLowerCase() ? a : "";
};

/**
 * The full-screen image viewer, mounted once: fit, zoom, pan, step through
 * the images the opener passed. A Radix dialog, so focus is trapped and
 * returns to where it was, Esc closes only this layer, and the page behind
 * does not scroll.
 */
export function ImageViewer() {
  const current = useViewer((s) => s.current);
  const close = useViewer((s) => s.close);
  // Kept after closing, so the content can fade out before it unmounts.
  const last = useRef(current);
  if (current) last.current = current;
  const data = last.current;
  const shell = useRef<HTMLDivElement>(null);
  return (
    <Fullscreen open={!!current} onOpenChange={(o) => !o && close()}>
      {data ? (
        <FullscreenContent
          aria-label={`Image ${data.index + 1} of ${data.items.length}: ${data.items[data.index]!.name}`}
          aria-describedby={undefined}
          ref={shell}
          // Radix would focus its trigger (there is none): give focus back to
          // what had it, so the editor keeps its cursor.
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const back = useViewer.getState().opener;
            if (back?.isConnected) back.focus({ preventScroll: true });
          }}
          // Focus the viewer's own root, after the dialog noted where focus was.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            shell.current?.querySelector<HTMLElement>("[data-viewer-root]")?.focus();
          }}
          data-slot="image-viewer"
          className="group fixed inset-0 z-[60] touch-none overflow-hidden bg-black/95 text-white outline-none select-none data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in"
        >
          <Viewer />
        </FullscreenContent>
      ) : null}
    </Fullscreen>
  );
}

function Viewer() {
  const client = useClient();
  const data = useViewer((s) => s.current);
  const last = useRef(data);
  if (data) last.current = data;
  const { items, index } = last.current!;
  const step = useViewer((s) => s.step);
  const close = useViewer((s) => s.close);
  const item = items[index]!;
  const content = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const zp = useZoomPan({
    natural,
    resetKey: item.url,
    onSwipe: (a) => (a === "close" ? close() : step(a === "next" ? 1 : -1)),
  });
  const many = items.length > 1;
  const note = caption(item.name, item.alt);
  const canOpen = !!item.path && !!client.openFile;
  const desktop = client.kind === "desktop";

  useEffect(() => {
    setNatural(null);
    setFailed(false);
  }, [item.url]);

  // The next and previous image load ahead.
  useEffect(() => {
    for (const i of [index - 1, index + 1]) {
      const u = items[i]?.url;
      if (u) new Image().src = u;
    }
  }, [index, items]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.key) {
      case "ArrowLeft":
        step(-1);
        break;
      case "ArrowRight":
        step(1);
        break;
      case "+":
      case "=":
        zp.zoomIn();
        break;
      case "-":
      case "_":
        zp.zoomOut();
        break;
      case "0":
        zp.reset();
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const w = natural ? natural.w * zp.fit : 0;
  const h = natural ? natural.h * zp.fit : 0;
  const x = zp.pan.x + (zp.drag?.x ?? 0);
  const y = zp.pan.y + (zp.drag?.y ?? 0);

  return (
    <div
      ref={content}
      data-viewer-root
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="absolute inset-0 outline-none"
    >
      <FullscreenTitle className="sr-only">{item.name}</FullscreenTitle>

      <div
        ref={zp.stage}
        {...zp.stageProps}
        data-testid="viewer-stage"
        className="absolute top-[calc(var(--safe-top)+52px)] bottom-(--safe-bottom) grid touch-none place-items-center overflow-hidden group-data-[state=open]:animate-pop-in"
        style={{ right: "var(--safe-right)", left: "var(--safe-left)" }}
      >
        {failed ? (
          <p className="rounded-md border border-dashed border-white/30 px-3 py-2 text-ui text-white/70">
            Image not found: {item.name}
          </p>
        ) : (
          <img
            key={item.url}
            src={item.url}
            alt={item.alt || item.name}
            draggable={false}
            onLoad={(e) => {
              const i = e.currentTarget;
              // An SVG with no size of its own reports 0: give it a size to fit.
              setNatural({ w: i.naturalWidth || 800, h: i.naturalHeight || 600 });
            }}
            onError={() => setFailed(true)}
            className="max-w-none"
            style={{
              width: natural ? w : undefined,
              height: natural ? h : undefined,
              maxWidth: natural ? undefined : "calc(100% - 32px)",
              maxHeight: natural ? undefined : "calc(100% - 32px)",
              opacity: natural ? 1 : 0,
              transform: `translate(${x}px, ${y}px) scale(${zp.pan.zoom})`,
              transition: zp.smooth ? "transform 180ms var(--ease-out)" : "none",
              willChange: "transform",
              cursor: zp.zoomed ? "grab" : "zoom-in",
            }}
          />
        )}
      </div>

      <div
        data-viewer-chrome
        className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-3 bg-linear-to-b from-black/60 to-transparent pt-[calc(var(--safe-top)+8px)] pr-[calc(var(--safe-right)+12px)] pb-6 pl-[calc(var(--safe-left)+16px)]"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-ui font-medium">{item.name}</p>
          {note ? <p className="truncate text-small text-white/70">{note}</p> : null}
        </div>
        {many ? (
          <span className="shrink-0 text-small text-white/80 tabular-nums" aria-live="polite">
            {index + 1} / {items.length}
          </span>
        ) : null}
        {canOpen ? (
          <button
            type="button"
            className={cn(chrome, "pointer-events-auto")}
            onClick={() => void openVaultFile(client, item.path!)}
            aria-label={desktop ? "Open file" : "Download file"}
            title={desktop ? "Open" : "Download"}
          >
            {desktop ? <ExternalLink className="size-4" /> : <Download className="size-4" />}
          </button>
        ) : null}
        <FullscreenClose
          className={cn(chrome, "pointer-events-auto")}
          aria-label="Close"
          title="Close (Esc)"
        >
          <X className="size-4" />
        </FullscreenClose>
      </div>

      {many ? (
        <>
          <button
            type="button"
            data-viewer-chrome
            disabled={index === 0}
            onClick={() => step(-1)}
            aria-label="Previous image"
            className={cn(
              chrome,
              "absolute top-1/2 left-[calc(var(--safe-left)+12px)] -translate-y-1/2 max-[720px]:left-[calc(var(--safe-left)+6px)] pointer-coarse:bg-white/15",
            )}
          >
            <ChevronLeft className="size-5" />
          </button>
          <button
            type="button"
            data-viewer-chrome
            disabled={index === items.length - 1}
            onClick={() => step(1)}
            aria-label="Next image"
            className={cn(
              chrome,
              "absolute top-1/2 right-[calc(var(--safe-right)+12px)] -translate-y-1/2 max-[720px]:right-[calc(var(--safe-right)+6px)] pointer-coarse:bg-white/15",
            )}
          >
            <ChevronRight className="size-5" />
          </button>
        </>
      ) : null}
    </div>
  );
}
