// The viewer's transform math, apart from pointer events so it is tested
// on its own. `zoom` is relative to the fitted size (1 = fits the window);
// x and y move the image's centre away from the stage's centre, in px.

export interface Size {
  w: number;
  h: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface Pan {
  zoom: number;
  x: number;
  y: number;
}

export const MAX_ZOOM = 8;
/** Space kept free around a fitted image. */
export const FIT_MARGIN = 16;

export const FIT: Pan = { zoom: 1, x: 0, y: 0 };

export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** The scale that fits an image inside the stage with a margin; never enlarges past 100%. */
export function fitScale(natural: Size, box: Size, margin = FIT_MARGIN): number {
  if (natural.w <= 0 || natural.h <= 0) return 1;
  const w = Math.max(box.w - margin * 2, 1);
  const h = Math.max(box.h - margin * 2, 1);
  return Math.min(1, w / natural.w, h / natural.h);
}

/** Keeps a zoomed image from leaving the stage: its edges may reach the stage's, not pass them. */
export function clampPan(p: Pan, natural: Size, box: Size, fit: number): Pan {
  const zoom = clamp(p.zoom, 1, MAX_ZOOM);
  if (zoom <= 1) return FIT;
  const maxX = Math.max(0, (natural.w * fit * zoom - box.w) / 2);
  const maxY = Math.max(0, (natural.h * fit * zoom - box.h) / 2);
  return { zoom, x: clamp(p.x, -maxX, maxX), y: clamp(p.y, -maxY, maxY) };
}

/** Zooms to `zoom` keeping the image point under `at` (relative to the stage's centre) still. */
export function zoomAt(
  p: Pan,
  zoom: number,
  at: Point,
  natural: Size,
  box: Size,
  fit: number,
): Pan {
  const next = clamp(zoom, 1, MAX_ZOOM);
  const k = next / p.zoom;
  return clampPan(
    { zoom: next, x: at.x - (at.x - p.x) * k, y: at.y - (at.y - p.y) * k },
    natural,
    box,
    fit,
  );
}

/** The zoom at which one image pixel is one screen pixel; at least 2 for small images. */
export function actualZoom(fit: number): number {
  const z = 1 / fit;
  return Math.min(MAX_ZOOM, z < 1.25 ? 2 : z);
}

/** Click or double-tap: fitted goes to 100% (2x for small images) at the point, zoomed goes back to fit. */
export function toggleZoom(p: Pan, at: Point, natural: Size, box: Size, fit: number): Pan {
  return p.zoom > 1.01 ? FIT : zoomAt(p, actualZoom(fit), at, natural, box, fit);
}

/** `+` and `-`: one step of 1.5x around the centre of the stage. */
export const STEP = 1.5;

/** A wheel turn as a zoom factor (a trackpad pinch arrives as ctrl + wheel, with small deltas). */
export function wheelFactor(deltaY: number, deltaMode = 0, ctrl = false): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-clamp(px, -200, 200) * (ctrl ? 0.012 : 0.0035));
}

/** What a finger or mouse gesture that ended at `d` (px, from where it started) at zoom 1 asks for. */
export function swipeAction(d: Point, ms: number): "next" | "prev" | "close" | null {
  const ax = Math.abs(d.x);
  const ay = Math.abs(d.y);
  if (ms > 900) return null;
  if (ay > 80 && ay > ax * 1.4 && d.y > 0) return "close";
  if (ax > 60 && ax > ay * 1.4) return d.x < 0 ? "next" : "prev";
  return null;
}

/** The midpoint and distance of two pointers, for a pinch. */
export function pinch(a: Point, b: Point) {
  return {
    mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    dist: Math.hypot(a.x - b.x, a.y - b.y),
  };
}
