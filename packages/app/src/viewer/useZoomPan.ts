import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  FIT,
  type Pan,
  type Point,
  type Size,
  STEP,
  actualZoom,
  clampPan,
  fitScale,
  pinch,
  swipeAction,
  toggleZoom,
  wheelFactor,
  zoomAt,
} from "./zoom.ts";

export { MAX_ZOOM } from "./zoom.ts";

type Gesture = {
  /** One pointer: where it started, and when. */
  start: Point;
  at: number;
  pan: Pan;
  moved: boolean;
  onImage: boolean;
  /** Two pointers. */
  pinch?: { dist: number; mid: Point; pan: Pan };
};

const TAP_SLOP = 6;

/**
 * Pointer, wheel and keyboard zoom of one image in a stage: the math is in
 * zoom.ts, this turns events into it. At zoom 1 a drag is a swipe (down
 * closes, sideways steps); zoomed, it pans; two fingers pinch.
 */
export function useZoomPan(opts: {
  natural: Size | null;
  /** A new key (the image) goes back to fit. */
  resetKey: string;
  onSwipe: (a: "next" | "prev" | "close") => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  const [pan, setPan] = useState<Pan>(FIT);
  const [drag, setDrag] = useState<Point | null>(null);
  // Animate jumps (toggle, keys), not gestures that follow the hand.
  const [smooth, setSmooth] = useState(false);
  const nat = opts.natural ?? { w: 0, h: 0 };
  const fit = fitScale(nat, box);
  const live = useRef({ pan, nat, box, fit, onSwipe: opts.onSwipe });
  live.current = { pan, nat, box, fit, onSwipe: opts.onSwipe };
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<{ t: number; p: Point } | null>(null);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // A new image starts fitted.
  useEffect(() => {
    setPan(FIT);
    setDrag(null);
    gesture.current = null;
    pointers.current.clear();
  }, [opts.resetKey]);

  // The box changed (rotation, resize): keep the image inside it.
  useEffect(() => {
    setPan((p) => clampPan(p, nat, box, fit));
  }, [box.w, box.h, nat.w, nat.h, fit]);

  const centre = useCallback((p: Point): Point => {
    const r = stage.current?.getBoundingClientRect();
    return r ? { x: p.x - (r.left + r.width / 2), y: p.y - (r.top + r.height / 2) } : p;
  }, []);

  // React's onWheel is passive, so the page behind could still scroll.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { pan: p, nat: n, box: b, fit: f } = live.current;
      const factor = wheelFactor(e.deltaY, e.deltaMode, e.ctrlKey);
      setSmooth(false);
      setPan(zoomAt(p, p.zoom * factor, centre({ x: e.clientX, y: e.clientY }), n, b, f));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [centre]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-viewer-chrome]")) return;
    stage.current?.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const { pan: p } = live.current;
    setSmooth(false);
    if (pointers.current.size === 1) {
      gesture.current = {
        start: { x: e.clientX, y: e.clientY },
        at: e.timeStamp,
        pan: p,
        moved: false,
        onImage: !!target.closest("img"),
      };
    } else if (pointers.current.size === 2 && gesture.current) {
      const [a, b] = [...pointers.current.values()];
      gesture.current.moved = true;
      gesture.current.pinch = { ...pinch(a!, b!), pan: p };
      setDrag(null);
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const { nat: n, box: b, fit: f } = live.current;
    if (g.pinch && pointers.current.size >= 2) {
      const [a, c] = [...pointers.current.values()];
      const now = pinch(a!, c!);
      const mid0 = centre(g.pinch.mid);
      const zoomed = zoomAt(
        g.pinch.pan,
        (g.pinch.pan.zoom * now.dist) / g.pinch.dist,
        mid0,
        n,
        b,
        f,
      );
      const mid1 = centre(now.mid);
      setPan(
        clampPan(
          { ...zoomed, x: zoomed.x + mid1.x - mid0.x, y: zoomed.y + mid1.y - mid0.y },
          n,
          b,
          f,
        ),
      );
      return;
    }
    const d = { x: e.clientX - g.start.x, y: e.clientY - g.start.y };
    if (!g.moved && Math.hypot(d.x, d.y) > TAP_SLOP) g.moved = true;
    if (!g.moved) return;
    if (g.pan.zoom > 1) setPan(clampPan({ ...g.pan, x: g.pan.x + d.x, y: g.pan.y + d.y }, n, b, f));
    else setDrag({ x: d.x * 0.6, y: Math.max(d.y, 0) * 0.8 });
  };

  const end = (e: React.PointerEvent, cancelled: boolean) => {
    const g = gesture.current;
    pointers.current.delete(e.pointerId);
    if (!g) return;
    if (g.pinch) {
      if (pointers.current.size === 0) {
        gesture.current = null;
        setSmooth(true);
        setPan((p) => (p.zoom < 1.05 ? FIT : p));
      }
      return;
    }
    gesture.current = null;
    setDrag(null);
    setSmooth(true);
    if (cancelled) return;
    const { pan: p, nat: n, box: b, fit: f, onSwipe } = live.current;
    const d = { x: e.clientX - g.start.x, y: e.clientY - g.start.y };
    if (g.moved) {
      if (p.zoom <= 1) {
        const a = swipeAction(d, e.timeStamp - g.at);
        if (a) onSwipe(a);
      }
      return;
    }
    // A tap. Off the image it dismisses; on it, a click (mouse) or a
    // double-tap (finger) toggles fit and 100%.
    if (!g.onImage) {
      onSwipe("close");
      return;
    }
    const here = { x: e.clientX, y: e.clientY };
    if (e.pointerType === "mouse") {
      setPan(toggleZoom(p, centre(here), n, b, f));
      return;
    }
    const prev = lastTap.current;
    if (
      prev &&
      e.timeStamp - prev.t < 320 &&
      Math.hypot(prev.p.x - here.x, prev.p.y - here.y) < 40
    ) {
      lastTap.current = null;
      setPan(toggleZoom(p, centre(here), n, b, f));
    } else lastTap.current = { t: e.timeStamp, p: here };
  };

  const zoomBy = (factor: number) => {
    const { pan: p, nat: n, box: b, fit: f } = live.current;
    setSmooth(true);
    setPan(zoomAt(p, p.zoom * factor, { x: 0, y: 0 }, n, b, f));
  };

  return {
    stage,
    pan,
    drag,
    smooth,
    fit,
    /** Zoomed in at all (the image pans instead of swiping). */
    zoomed: pan.zoom > 1.01,
    reset: () => {
      setSmooth(true);
      setPan(FIT);
    },
    zoomIn: () => zoomBy(STEP),
    zoomOut: () => zoomBy(1 / STEP),
    actual: () => {
      const { pan: p, nat: n, box: b, fit: f } = live.current;
      setSmooth(true);
      setPan(zoomAt(p, actualZoom(f), { x: 0, y: 0 }, n, b, f));
    },
    stageProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (e: React.PointerEvent) => end(e, false),
      onPointerCancel: (e: React.PointerEvent) => end(e, true),
    },
  };
}
