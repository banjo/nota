import type { PreviewContext, PreviewRender } from "../preview.ts";
import { previewStyles } from "./styles.ts";

/** Seconds as "1:05" or "1:02:05"; "" when unknown. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** How long a player waits for its metadata before it shows anyway. */
const WAIT_MS = 8000;

/**
 * A native player that loads only the file's metadata until it plays
 * (and seeks with Range requests). Rejects when the file can't be played.
 */
function player(ctx: PreviewContext, tag: "audio" | "video"): ReturnType<PreviewRender> {
  if (!ctx.url) return Promise.reject(new Error("no URL"));
  previewStyles();
  const media = document.createElement(tag);
  media.className = `cm-preview-${tag}`;
  media.controls = true;
  media.preload = "metadata";
  if (tag === "video") (media as HTMLVideoElement).playsInline = true;
  const stop = () => {
    media.pause();
    media.removeAttribute("src");
    media.load();
  };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(stop), WAIT_MS);
    media.addEventListener(
      "loadedmetadata",
      () => {
        clearTimeout(timer);
        const d = formatDuration(media.duration);
        if (d) ctx.meta(d);
        resolve(stop);
      },
      { once: true },
    );
    media.addEventListener(
      "error",
      () => {
        clearTimeout(timer);
        reject(new Error(`can't play ${ctx.path}`));
      },
      { once: true },
    );
    media.src = ctx.url!;
    ctx.body.replaceChildren(media);
  });
}

export const renderAudio: PreviewRender = (ctx) => player(ctx, "audio");
export const renderVideo: PreviewRender = (ctx) => player(ctx, "video");
