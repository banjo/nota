import { describe, expect, test } from "vite-plus/test";
import {
  HTML_LIMIT,
  htmlDocument,
  htmlFrameAttrs,
  htmlHash,
  htmlNavState,
  htmlSource,
} from "../src/index.ts";

const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe("HTML previews", () => {
  test("never give the frame the app's origin", () => {
    for (const scripts of [false, true])
      expect(htmlFrameAttrs(scripts).sandbox).not.toContain("allow-same-origin");
  });

  test("run scripts only when allowed", () => {
    const off = htmlFrameAttrs(false);
    expect(off.sandbox.split(" ")).not.toContain("allow-scripts");
    expect(off.allow).toBeUndefined();
    const on = htmlFrameAttrs(true);
    expect(on.sandbox.split(" ")).toContain("allow-scripts");
    expect(on.allow).toBe("clipboard-write");
  });

  test("open links in a new window, without a referrer", () => {
    const a = htmlFrameAttrs(false);
    expect(a.sandbox.split(" ")).toEqual(["allow-popups", "allow-popups-to-escape-sandbox"]);
    expect(a.referrerpolicy).toBe("no-referrer");
  });

  test("show text up to 5 MB, nothing larger or binary", () => {
    expect(htmlSource(bytes("<h1>Hej</h1>"))).toBe("<h1>Hej</h1>");
    expect(HTML_LIMIT).toBe(5 * 1024 * 1024);
    expect(htmlSource(new ArrayBuffer(HTML_LIMIT + 1))).toBeUndefined();
    expect(htmlSource(new Uint8Array([0x3c, 0, 1]).buffer)).toBeUndefined();
  });

  test("hash the bytes, so one changed byte is another file", async () => {
    const a = await htmlHash(bytes("<p>a</p>"));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await htmlHash(bytes("<p>b</p>"))).not.toBe(a);
  });

  test("open links in a new window, after the doctype", () => {
    const doc = htmlDocument("<!DOCTYPE html><p>Hej</p>", false);
    expect(doc).toBe('<!DOCTYPE html><base target="_blank"><p>Hej</p>');
    expect(htmlDocument("<p>Hej</p>", false)).toBe('<base target="_blank"><p>Hej</p>');
  });

  test("keep a page's own <base>", () => {
    const html = '<base href="https://example.com/"><p>Hej</p>';
    expect(htmlDocument(html, false)).toBe(html);
  });

  test("add the Back and Forward bridge only with scripts on", () => {
    expect(htmlDocument("<p>Hej</p>", false)).not.toContain("<script>");
    const doc = htmlDocument("<!doctype html><p>Hej</p>", true);
    expect(doc.indexOf("<script>")).toBeLessThan(doc.indexOf("<p>Hej</p>"));
    expect(doc.startsWith("<!doctype html>")).toBe(true);
  });

  test("read Back and Forward from the frame's messages only", () => {
    expect(htmlNavState({ "nota:html-nav": { back: true, forward: false } })).toEqual({
      back: true,
      forward: false,
    });
    expect(htmlNavState({ other: 1 })).toBeUndefined();
    expect(htmlNavState("nota:html-nav")).toBeUndefined();
    expect(htmlNavState(null)).toBeUndefined();
  });
});
