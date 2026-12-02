import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import type { Decoration, DecorationSet } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import {
  activeLines,
  extensions,
  imageSpecs,
  previewSpecs,
  toDecorations,
  type ImageGallery,
  type PreviewHandlers,
} from "../src/index.ts";

// The editor tests run without a DOM: a very small one, enough for the
// image widget (elements, classes, listeners).
class El {
  className = "";
  type = "";
  title = "";
  src = "";
  alt = "";
  innerHTML = "";
  style: Record<string, string> = {};
  children: El[] = [];
  parent: El | null = null;
  listeners = new Map<string, ((e: any) => void)[]>();
  attrs = new Map<string, string>();
  constructor(readonly tagName: string) {}
  classList = {
    add: (c: string) => {
      if (!this.has(c)) this.className = `${this.className} ${c}`.trim();
    },
    remove: (c: string) => {
      this.className = this.className
        .split(/\s+/)
        .filter((x) => x && x !== c)
        .join(" ");
    },
    contains: (c: string) => this.has(c),
  };
  has(c: string) {
    return this.className.split(/\s+/).includes(c);
  }
  append(...kids: El[]) {
    for (const k of kids) {
      k.parent = this;
      this.children.push(k);
    }
  }
  replaceChildren() {
    this.children = [];
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
  }
  addEventListener(type: string, fn: (e: any) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  closest(sel: string): El | null {
    const cls = sel.replace(/^\./, "");
    const up = (e: El | null): El | null => (!e ? null : e.has(cls) ? e : up(e.parent));
    return up(this);
  }
  find(pred: (e: El) => boolean): El | undefined {
    if (pred(this)) return this;
    for (const k of this.children) {
      const f = k.find(pred);
      if (f) return f;
    }
  }
  /** Fires an event the way the browser does: the listener may stop it. */
  fire(type: string, init: Record<string, unknown> = {}) {
    const e = {
      target: this,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      defaultPrevented: false,
      propagationStopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this.propagationStopped = true;
      },
      ...init,
    };
    for (const fn of this.listeners.get(type) ?? []) fn(e);
    return e;
  }
}

beforeEach(() => {
  vi.stubGlobal("document", { createElement: (tag: string) => new El(tag) });
});
afterEach(() => vi.unstubAllGlobals());

function state(doc: string) {
  const s = EditorState.create({ doc, extensions, selection: EditorSelection.cursor(doc.length) });
  ensureSyntaxTree(s, s.doc.length, 5000);
  return s.update({}).state;
}

const DOC = "Intro\n\n![first](a.png)\n\ntext ![[b.png]] more\n\n![](sub/c.svg)\n";

/** The widget DOM of the first image of DOC's `which`-th image, built as the editor does. */
function build(
  handlers: PreviewHandlers,
  opts: { reading: boolean; which?: number; docText?: string } = { reading: false },
) {
  const s = state(opts.docText ?? DOC);
  const specs = previewSpecs(s, {
    activeLines: opts.reading ? new Set<number>() : activeLines(s, false),
    reading: opts.reading,
    images: true,
  });
  const set: DecorationSet = toDecorations(specs, { handlers, reading: opts.reading });
  const widgets: { from: number; value: Decoration }[] = [];
  for (const it = set.iter(); it.value; it.next()) widgets.push({ from: it.from, value: it.value });
  const imgs = widgets.filter((w) => w.value.spec.widget?.constructor.name === "ImageWidget");
  const w = imgs[opts.which ?? 0]!;
  const view = { state: s, posAtDOM: () => w.from };
  const dom = w.value.spec.widget.toDOM(view) as unknown as El;
  return { dom, widget: w.value.spec.widget, count: imgs.length };
}

const resolve = (src: string) => `/files/${src}`;

describe("imageSpecs", () => {
  test("lists the images of a document in reading order, as written", () => {
    const list = imageSpecs(state(DOC));
    expect(list.map(({ src, wiki, alt }) => ({ src, wiki, alt }))).toEqual([
      { src: "a.png", wiki: false, alt: "first" },
      { src: "b.png", wiki: true, alt: "" },
      { src: "sub/c.svg", wiki: false, alt: "" },
    ]);
  });

  test("does not list web images, code or files that are not images", () => {
    const doc =
      "![w](https://x.test/y.png)\n\n```\n![c](code.png)\n```\n\n[f](doc.pdf)\n\n![](ok.gif)";
    expect(imageSpecs(state(doc)).map((i) => i.src)).toEqual(["ok.gif"]);
  });

  test("an image on the line being edited is still listed once", () => {
    const s = state("![a](x.png)");
    expect(imageSpecs(s)).toHaveLength(1);
  });
});

describe("image widget: Reading mode", () => {
  test("a click on the image opens it with the note's images and its place", () => {
    const calls: [string, boolean, ImageGallery?][] = [];
    const { dom } = build(
      { resolveAsset: resolve, onImageOpen: (...a) => calls.push(a) },
      { reading: true, which: 1 },
    );
    const img = dom.find((e) => e.tagName === "img")!;
    const e = img.fire("click");
    expect(e.defaultPrevented).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe("b.png");
    expect(calls[0]![1]).toBe(true);
    expect(calls[0]![2]!.index).toBe(1);
    expect(calls[0]![2]!.images.map((i) => i.src)).toEqual(["a.png", "b.png", "sub/c.svg"]);
  });

  test("modified clicks and other buttons do nothing", () => {
    const open = vi.fn();
    const { dom } = build({ resolveAsset: resolve, onImageOpen: open }, { reading: true });
    const img = dom.find((e) => e.tagName === "img")!;
    img.fire("click", { metaKey: true });
    img.fire("click", { button: 1 });
    expect(open).not.toHaveBeenCalled();
  });

  test("has no expand button (the image is the target)", () => {
    const { dom } = build({ resolveAsset: resolve, onImageOpen: vi.fn() }, { reading: true });
    expect(dom.find((e) => e.className.includes("cm-image-expand"))).toBeUndefined();
    expect(dom.has("cm-image-openable")).toBe(true);
  });
});

describe("image widget: Live mode", () => {
  const live = (open = vi.fn(), which = 0) => ({
    open,
    ...build({ resolveAsset: resolve, onImageOpen: open }, { reading: false, which }),
  });

  test("a plain click does not open it: it reaches the editor and puts the cursor in the line", () => {
    const { open, dom } = live();
    const img = dom.find((e) => e.tagName === "img")!;
    expect(img.listeners.has("click")).toBe(false);
    img.fire("mousedown");
    expect(open).not.toHaveBeenCalled();
  });

  test("a double-click opens it", () => {
    const { open, dom } = live(vi.fn(), 2);
    dom.find((e) => e.tagName === "img")!.fire("dblclick");
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0]).toBe("sub/c.svg");
    expect(open.mock.calls[0]![2].index).toBe(2);
  });

  test("the expand button opens it without moving the cursor or letting the editor see the click", () => {
    const { open, dom } = live();
    const button = dom.find((e) => e.tagName === "button")!;
    expect(button.attrs.get("aria-label")).toBe("View image full screen");
    expect(button.type).toBe("button");
    const down = button.fire("mousedown");
    expect(down.defaultPrevented).toBe(true);
    expect(down.propagationStopped).toBe(true);
    const click = button.fire("click");
    expect(click.propagationStopped).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0]).toBe("a.png");
  });

  test("the editor leaves events inside the button alone, and sees the rest", () => {
    const { dom, widget } = live();
    const button = dom.find((e) => e.tagName === "button")!;
    const img = dom.find((e) => e.tagName === "img")!;
    expect(widget.ignoreEvent({ target: button } as unknown as Event)).toBe(true);
    expect(widget.ignoreEvent({ target: img } as unknown as Event)).toBe(false);
  });
});

describe("image widget: missing or not openable", () => {
  test("an image that cannot be found is a placeholder with no button and no click", () => {
    const open = vi.fn();
    const { dom } = build({ resolveAsset: () => null, onImageOpen: open }, { reading: true });
    expect(dom.className).toContain("cm-media-missing");
    expect(dom.has("cm-image-openable")).toBe(false);
    expect(dom.find((e) => e.tagName === "img" || e.tagName === "button")).toBeUndefined();
    dom.fire("click");
    expect(open).not.toHaveBeenCalled();
  });

  test("an image that fails to load turns into the placeholder and stops opening", () => {
    const open = vi.fn();
    const { dom } = build({ resolveAsset: resolve, onImageOpen: open }, { reading: true });
    const img = dom.find((e) => e.tagName === "img")!;
    img.fire("error");
    expect(dom.className).toContain("cm-media-missing");
    expect(dom.has("cm-image-openable")).toBe(false);
    img.fire("click");
    expect(open).not.toHaveBeenCalled();
  });

  test("without onImageOpen an image is just an image", () => {
    for (const reading of [true, false]) {
      const { dom } = build({ resolveAsset: resolve }, { reading });
      expect(dom.has("cm-image-openable")).toBe(false);
      expect(dom.find((e) => e.tagName === "button")).toBeUndefined();
    }
  });

  test("the widget is rebuilt when the handler or the mode changes", () => {
    const a = build({ resolveAsset: resolve, onImageOpen: vi.fn() }, { reading: true }).widget;
    const b = build({ resolveAsset: resolve, onImageOpen: vi.fn() }, { reading: true }).widget;
    const c = build({ resolveAsset: resolve, onImageOpen: a.open }, { reading: false }).widget;
    expect(a.eq(b)).toBe(false);
    expect(a.eq(c)).toBe(false);
  });
});
