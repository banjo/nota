import { describe, expect, test, vi } from "vite-plus/test";
import { useViewer } from "../src/viewer/store.ts";
import {
  FIT,
  MAX_ZOOM,
  actualZoom,
  clampPan,
  fitScale,
  swipeAction,
  toggleZoom,
  wheelFactor,
  zoomAt,
} from "../src/viewer/zoom.ts";

const box = { w: 1000, h: 800 };

describe("fitScale", () => {
  test("fits a big image inside the box with a margin", () => {
    expect(fitScale({ w: 4000, h: 1000 }, box, 20)).toBeCloseTo(960 / 4000);
    expect(fitScale({ w: 1000, h: 4000 }, box, 20)).toBeCloseTo(760 / 4000);
  });
  test("never enlarges a small image", () => {
    expect(fitScale({ w: 100, h: 50 }, box)).toBe(1);
  });
  test("a zero size or box does not blow up", () => {
    expect(fitScale({ w: 0, h: 0 }, box)).toBe(1);
    expect(fitScale({ w: 10, h: 10 }, { w: 0, h: 0 })).toBeGreaterThan(0);
  });
});

describe("zoomAt", () => {
  const nat = { w: 4000, h: 3000 };
  const fit = fitScale(nat, box);
  test("clamps to 1 and 8x", () => {
    expect(zoomAt(FIT, 20, { x: 0, y: 0 }, nat, box, fit).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(FIT, 0.2, { x: 0, y: 0 }, nat, box, fit)).toEqual(FIT);
  });
  test("keeps the point under the cursor still", () => {
    const at = { x: 100, y: 50 };
    const p = zoomAt(FIT, 2, at, nat, box, fit);
    // The image point under `at` before: at; after: at = x + (point * zoom).
    expect(p.x).toBeCloseTo(at.x - at.x * 2);
    expect(p.y).toBeCloseTo(at.y - at.y * 2);
  });
  test("zooming out to 1 recentres", () => {
    const p = zoomAt(FIT, 3, { x: 200, y: 100 }, nat, box, fit);
    expect(zoomAt(p, 1, { x: 200, y: 100 }, nat, box, fit)).toEqual(FIT);
  });
});

describe("clampPan", () => {
  const nat = { w: 2000, h: 1000 };
  const fit = fitScale(nat, box);
  test("the edges may reach the stage's, not pass them", () => {
    const w = nat.w * fit * 4;
    const p = clampPan({ zoom: 4, x: 99999, y: -99999 }, nat, box, fit);
    expect(p.x).toBeCloseTo((w - box.w) / 2);
    expect(p.y).toBeCloseTo(-Math.max(0, (nat.h * fit * 4 - box.h) / 2));
  });
  test("an image smaller than the stage on an axis stays centred on it", () => {
    const small = { w: 100, h: 100 };
    expect(clampPan({ zoom: 2, x: 50, y: 50 }, small, box, 1)).toEqual({ zoom: 2, x: 0, y: 0 });
  });
  test("zoom 1 is always fit", () => {
    expect(clampPan({ zoom: 1, x: 30, y: 30 }, nat, box, fit)).toEqual(FIT);
  });
});

describe("toggleZoom", () => {
  test("fit goes to 100% (1 image pixel per screen pixel)", () => {
    const nat = { w: 4000, h: 3000 };
    const fit = fitScale(nat, box);
    const p = toggleZoom(FIT, { x: 0, y: 0 }, nat, box, fit);
    expect(nat.w * fit * p.zoom).toBeCloseTo(nat.w);
  });
  test("a small image goes to 2x, and back", () => {
    const nat = { w: 300, h: 200 };
    expect(actualZoom(1)).toBe(2);
    const p = toggleZoom(FIT, { x: 0, y: 0 }, nat, box, 1);
    expect(p.zoom).toBe(2);
    expect(toggleZoom(p, { x: 0, y: 0 }, nat, box, 1)).toEqual(FIT);
  });
});

describe("wheelFactor / swipeAction", () => {
  test("wheel up zooms in, down out, bounded", () => {
    expect(wheelFactor(-100)).toBeGreaterThan(1);
    expect(wheelFactor(100)).toBeLessThan(1);
    expect(wheelFactor(-1e6)).toBeCloseTo(wheelFactor(-200));
  });
  test("a swipe down closes, sideways steps, a short or slow one does nothing", () => {
    expect(swipeAction({ x: 5, y: 120 }, 200)).toBe("close");
    expect(swipeAction({ x: -90, y: 10 }, 200)).toBe("next");
    expect(swipeAction({ x: 90, y: 10 }, 200)).toBe("prev");
    expect(swipeAction({ x: 5, y: -120 }, 200)).toBeNull();
    expect(swipeAction({ x: 30, y: 10 }, 200)).toBeNull();
    expect(swipeAction({ x: 5, y: 120 }, 2000)).toBeNull();
    expect(swipeAction({ x: 80, y: 80 }, 200)).toBeNull();
  });
});

describe("viewer store", () => {
  const items = ["a", "b", "c"].map((n) => ({ url: `/${n}.png`, name: `${n}.png` }));
  test("open, step stops at the ends, close", () => {
    const s = useViewer.getState();
    s.open(items, 1);
    expect(useViewer.getState().current?.index).toBe(1);
    s.step(1);
    s.step(1);
    expect(useViewer.getState().current?.index).toBe(2);
    s.step(-5);
    expect(useViewer.getState().current?.index).toBe(0);
    s.close();
    expect(useViewer.getState().current).toBeNull();
  });
  test("remembers what had focus, and keeps the first opener while open", () => {
    const el = { isConnected: true } as unknown as HTMLElement;
    const other = { isConnected: true } as unknown as HTMLElement;
    class Fake extends EventTarget {}
    let active: unknown = el;
    vi.stubGlobal("HTMLElement", Fake as never);
    Object.setPrototypeOf(el, Fake.prototype);
    Object.setPrototypeOf(other, Fake.prototype);
    vi.stubGlobal("document", {
      get activeElement() {
        return active;
      },
      body: {},
    });
    const s = useViewer.getState();
    s.open(items, 0);
    expect(useViewer.getState().opener).toBe(el);
    active = other;
    s.open(items, 1);
    expect(useViewer.getState().opener).toBe(el);
    s.close();
    vi.unstubAllGlobals();
  });
  test("an out-of-range index is clamped and an empty list opens nothing", () => {
    const s = useViewer.getState();
    s.open(items, 9);
    expect(useViewer.getState().current?.index).toBe(2);
    s.close();
    s.open([], 0);
    expect(useViewer.getState().current).toBeNull();
  });
});
