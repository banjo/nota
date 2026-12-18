import type { PreviewRender } from "../preview.ts";
import { previewStyles } from "./styles.ts";
import { decodeText } from "./text.ts";

/** The largest HTML file a card or full screen shows. */
export const HTML_LIMIT = 5 * 1024 * 1024;

/**
 * The attributes of the frame an HTML file shows in. It is always
 * sandboxed without allow-same-origin, so the page has an opaque origin:
 * no cookies, storage or DOM of the app, and no credentialed requests to
 * its API. Scripts run only when allowed for the file on this device;
 * links open in a new window either way.
 */
export function htmlFrameAttrs(scripts: boolean): Record<string, string> {
  const sandbox = ["allow-popups", "allow-popups-to-escape-sandbox"];
  if (scripts) sandbox.unshift("allow-scripts");
  const attrs: Record<string, string> = {
    sandbox: sandbox.join(" "),
    referrerpolicy: "no-referrer",
  };
  if (scripts) attrs.allow = "clipboard-write";
  return attrs;
}

/** A file's bytes as the page to show, or undefined when it isn't one (too large, binary). */
export function htmlSource(buf: ArrayBuffer): string | undefined {
  if (buf.byteLength > HTML_LIMIT) return undefined;
  return decodeText(buf, false);
}

/** The SHA-256 of a file's bytes, as hex: what allowing its scripts is pinned to. */
export async function htmlHash(buf: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** An iframe showing html, with htmlFrameAttrs. */
export function htmlFrame(html: string, scripts: boolean, className = ""): HTMLIFrameElement {
  const f = document.createElement("iframe");
  if (className) f.className = className;
  for (const [k, v] of Object.entries(htmlFrameAttrs(scripts))) f.setAttribute(k, v);
  f.srcdoc = html;
  return f;
}

/**
 * An HTML file in a sandboxed frame. Its scripts run after "Run scripts",
 * which is remembered on this device for the file's current bytes
 * (handlers.htmlTrust); without that handler they never run.
 */
export const renderHtml: PreviewRender = async (ctx) => {
  // One byte over the limit tells a file that is too large from one that fits.
  const buf = await ctx.read(HTML_LIMIT + 1);
  const html = htmlSource(buf);
  if (html === undefined) throw new Error(`can't preview ${ctx.path}`);
  if (ctx.gone()) return;
  previewStyles();
  const trust = ctx.handlers.htmlTrust;
  const hash = trust ? await htmlHash(buf) : "";
  if (ctx.gone()) return;
  let scripts = !!trust?.allowed(ctx.path, hash);
  let frame = htmlFrame(html, scripts, "cm-preview-html");
  ctx.body.replaceChildren(frame);

  if (trust) {
    const toggle = ctx.action("", "", () => {
      scripts = !scripts;
      trust.set(ctx.path, hash, scripts);
      frame = htmlFrame(html, scripts, "cm-preview-html");
      ctx.body.replaceChildren(frame);
      label();
    });
    const label = () => {
      const text = scripts ? "Stop scripts" : "Run scripts";
      toggle.dataset.action = scripts ? "stop" : "run";
      toggle.title = text;
      toggle.setAttribute("aria-label", text);
      toggle.setAttribute("aria-pressed", String(scripts));
    };
    label();
  }
  const full = ctx.handlers.onHtmlFullScreen;
  if (full) ctx.action("Full screen", "fullscreen", () => full(ctx.path));
  return () => {
    frame.remove();
  };
};
