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

/** The message the frame and its card or full screen talk in. */
export const HTML_NAV = "nota:html-nav";

/** Whether the page in the frame can step back or forward. */
export type HtmlNavState = { back: boolean; forward: boolean };

// Runs first in a page with scripts on. The page's steps (hash links,
// location.hash, pushState) go on a history of its own, so Back and
// Forward step through them without touching the app's history: a step
// back is location.replace, a real fragment navigation (:target, scroll,
// hashchange) that adds no entry. A fragment link stays in the page
// despite the <base target="_blank">.
const BRIDGE = `(() => {
  const K = ${JSON.stringify(HTML_NAV)};
  const here = () => location.href.replace(/#$/, "");
  const replace = history.replaceState.bind(history);
  const stack = [here()];
  let at = 0;
  const post = () => parent.postMessage({ [K]: { back: at > 0, forward: at < stack.length - 1 } }, "*");
  const push = () => {
    if (here() === stack[at]) return;
    stack.splice(at + 1, stack.length, here());
    at = stack.length - 1;
    post();
  };
  const show = (url) => {
    const hash = url.includes("#") ? url.slice(url.indexOf("#")) : "#";
    location.replace(location.href.split("#")[0] + hash);
    if (hash === "#") scrollTo(0, 0);
  };
  history.pushState = function (state, title, url) {
    replace(state, title, url);
    push();
  };
  addEventListener("hashchange", push);
  addEventListener("click", (e) => {
    const a = e.target instanceof Element && e.target.closest("a[href]");
    if (!a || e.defaultPrevented || (a.target && a.target !== "_self")) return;
    const href = a.getAttribute("href") || "";
    if (!href.startsWith("#")) return;
    e.preventDefault();
    show(href);
  });
  addEventListener("message", (e) => {
    const go = e.source === parent && e.data && e.data[K] && e.data[K].go;
    if (go !== 1 && go !== -1) return;
    const next = at + go;
    if (next < 0 || next >= stack.length) return;
    at = next;
    show(stack[at]);
    post();
  });
  post();
})();`;

/**
 * The page as the frame shows it: links open in a new window (unless the
 * page sets its own <base>), and with scripts on the bridge for Back and
 * Forward runs before the page's own scripts. After the doctype, so the
 * page keeps its standards mode.
 */
export function htmlDocument(html: string, scripts: boolean): string {
  let head = /<base[\s>]/i.test(html) ? "" : '<base target="_blank">';
  if (scripts) head += `<script>${BRIDGE}</script>`;
  if (!head) return html;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  const at = doctype ? doctype[0].length : 0;
  return html.slice(0, at) + head + html.slice(at);
}

/** The Back/Forward state a message from a frame carries, if it is one. */
export function htmlNavState(data: unknown): HtmlNavState | undefined {
  if (!data || typeof data !== "object") return undefined;
  const s = (data as Record<string, unknown>)[HTML_NAV];
  if (!s || typeof s !== "object") return undefined;
  const { back, forward } = s as Record<string, unknown>;
  return { back: back === true, forward: forward === true };
}

/** Steps the page in a frame back (-1) or forward (1) in its own history. */
export function htmlNavigate(frame: HTMLIFrameElement, go: -1 | 1) {
  frame.contentWindow?.postMessage({ [HTML_NAV]: { go } }, "*");
}

/** An iframe showing html, with htmlFrameAttrs. */
export function htmlFrame(html: string, scripts: boolean, className = ""): HTMLIFrameElement {
  const f = document.createElement("iframe");
  if (className) f.className = className;
  for (const [k, v] of Object.entries(htmlFrameAttrs(scripts))) f.setAttribute(k, v);
  f.srcdoc = htmlDocument(html, scripts);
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

  const back = ctx.action("Back", "back", () => htmlNavigate(frame, -1));
  const forward = ctx.action("Forward", "forward", () => htmlNavigate(frame, 1));
  const home = ctx.action("Start page", "home", () => reload());
  const nav = (s: HtmlNavState) => {
    back.disabled = !s.back;
    forward.disabled = !s.forward;
  };
  const showNav = () => {
    for (const b of [back, forward, home]) b.hidden = !scripts;
    nav({ back: false, forward: false });
  };
  const onMessage = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow) return;
    const s = htmlNavState(e.data);
    if (s) nav(s);
  };
  window.addEventListener("message", onMessage);
  const reload = () => {
    frame = htmlFrame(html, scripts, "cm-preview-html");
    ctx.body.replaceChildren(frame);
    showNav();
  };
  showNav();

  if (trust) {
    const toggle = ctx.action("", "", () => {
      scripts = !scripts;
      trust.set(ctx.path, hash, scripts);
      reload();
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
    window.removeEventListener("message", onMessage);
    frame.remove();
  };
};
