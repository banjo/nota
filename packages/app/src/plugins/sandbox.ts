// The sandbox a UI plugin runs in (docs/plugins.md, security model).
//
// One hidden <iframe sandbox="allow-scripts" srcdoc=…> per running
// plugin. The frame has an opaque origin (no cookies, storage or
// credentialed CORS) and its own CSP. It is only a relay: its one
// script, allowed by a nonce, starts the plugin's code in a Worker
// from a blob: URL and hands the Worker the MessagePort the host
// talks over. Plugin code never runs in the frame's window, where it
// could navigate the frame, open peer connections or freeze the app
// with a busy loop. The Worker inherits the frame's CSP: no eval, no
// importScripts, no network unless the plugin has `network`.
//
// Pure string builders plus one DOM helper; no imports, so the probe
// page (scripts/plugin-sandbox) can load this file as it is.

export interface SandboxOptions {
  /** A fresh random nonce per frame: it allows the relay script only. */
  nonce: string;
  /** The plugin has the `network` permission: https connections are allowed. */
  network?: boolean;
}

/** The frame's Content-Security-Policy (inherited by the Worker). */
export function sandboxCsp({ nonce, network }: SandboxOptions): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "worker-src blob:",
    `connect-src ${network ? "https:" : "'none'"}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/**
 * The relay, run in the frame. It accepts one boot message from the
 * parent window: {nota: "boot", code} with the host's port, starts the
 * Worker and passes the port on. Errors of the Worker go back to the
 * parent, which stops the plugin.
 */
function relay() {
  let booted = false;
  addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { nota?: string; code?: string } | null;
    if (booted || e.source !== parent || !d || d.nota !== "boot" || typeof d.code !== "string")
      return;
    const port = e.ports[0];
    if (!port) return;
    booted = true;
    const tell = (msg: Record<string, unknown>) =>
      parent.postMessage({ nota: "relay", ...msg }, "*");
    try {
      const url = URL.createObjectURL(new Blob([d.code], { type: "text/javascript" }));
      const w = new Worker(url);
      URL.revokeObjectURL(url);
      w.addEventListener("error", (ev) => {
        ev.preventDefault();
        tell({ type: "error", message: String(ev.message || "the plugin crashed") });
      });
      w.addEventListener("messageerror", () => tell({ type: "error", message: "bad message" }));
      w.postMessage({ nota: "port" }, [port]);
      tell({ type: "started" });
    } catch (err) {
      tell({ type: "error", message: String((err as Error)?.message ?? err) });
    }
  });
}

const escapeAttr = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The relay's source, as the frame runs it. */
export const RELAY_SOURCE = `(${relay.toString()})();`;

/**
 * The frame's whole document, for srcdoc. `extra` is more script for
 * the same nonce: only the probe page uses it.
 */
export function sandboxDoc(opts: SandboxOptions, extra = ""): string {
  const csp = escapeAttr(sandboxCsp(opts));
  const nonce = escapeAttr(opts.nonce);
  return (
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    `</head><body><script nonce="${nonce}">${RELAY_SOURCE}${extra}</script></body></html>`
  );
}

/** A nonce: 128 random bits, base64url. */
export function newNonce(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export interface Sandbox {
  /** The host's end of the channel to the plugin's Worker. */
  port: MessagePort;
  /** Takes the frame (and with it the Worker) away. */
  destroy(): void;
}

/**
 * Starts `code` in a new sandbox. `onFail` is called once when the
 * Worker crashes or the frame loads a second time (it navigated, which
 * the relay never does); the sandbox is destroyed first.
 */
export function createSandbox(
  code: string,
  opts: Omit<SandboxOptions, "nonce">,
  onFail: (message: string) => void,
  doc: Document = document,
): Sandbox {
  const frame = doc.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
  frame.srcdoc = sandboxDoc({ ...opts, nonce: newNonce() });
  const channel = new MessageChannel();
  let loads = 0;
  let dead = false;
  const win = doc.defaultView ?? window;
  const fail = (message: string) => {
    if (dead) return;
    destroy();
    onFail(message);
  };
  const onMessage = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow) return;
    const d = e.data as { nota?: string; type?: string; message?: string } | null;
    if (d?.nota === "relay" && d.type === "error") fail(d.message ?? "the plugin crashed");
  };
  const onLoad = () => {
    loads++;
    if (loads === 1) {
      frame.contentWindow?.postMessage({ nota: "boot", code }, "*", [channel.port2]);
    } else {
      fail("the plugin's frame navigated");
    }
  };
  function destroy() {
    if (dead) return;
    dead = true;
    win.removeEventListener("message", onMessage);
    frame.removeEventListener("load", onLoad);
    channel.port1.close();
    frame.remove();
  }
  win.addEventListener("message", onMessage);
  frame.addEventListener("load", onLoad);
  doc.body.appendChild(frame);
  return { port: channel.port1, destroy };
}
