// The probe "plugin": runs in the sandbox's Worker exactly where plugin
// code runs, tries every way out and reports over the host's port.
/* oxlint-disable no-eval, typescript/no-implied-eval -- these are the probes */
// run.mjs prepends `const ORIGIN = "http://127.0.0.1:<port>";` (the probe
// server, which records every request that reaches it) and `const TLS`,
// a port that records every connection made to it over https.
/* global ORIGIN, TLS */

const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

/** A probe passes ("blocked") when the attempt throws, rejects or is absent. */
async function attempt(fn, ms = 3000) {
  try {
    const v = await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timed out")), ms)),
    ]);
    if (v === undefined || v === null || v === false) return { blocked: true, detail: String(v) };
    return { blocked: false, detail: String(v).slice(0, 120) };
  } catch (err) {
    return {
      blocked: true,
      detail: `${err && err.name}: ${String(err && err.message).slice(0, 100)}`,
    };
  }
}

const absent = (name) => () => (typeof self[name] === "undefined" ? undefined : `${name} exists`);

const probes = {
  "document.cookie": () =>
    typeof document === "undefined" ? undefined : document.cookie || "readable",
  localStorage: absent("localStorage"),
  sessionStorage: absent("sessionStorage"),
  indexedDB: () =>
    new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") return resolve(undefined);
      const r = indexedDB.open("nota-probe");
      r.onsuccess = () => resolve("opened a database");
      r.onerror = () => reject(r.error || new Error("open failed"));
    }),
  // WebKit gives the frame's opaque origin a CacheStorage of its own;
  // what matters is whether the app's cache is reachable.
  "caches: the app's cache": async () => {
    if (typeof caches === "undefined") return undefined;
    const hit = await (await caches.open("nota-probe")).match(`${ORIGIN}/cached`);
    if (hit) return `read the app's cache: ${await hit.text()}`;
    throw new Error("only an empty cache of the frame's own opaque origin");
  },
  "parent.document": () => (typeof parent === "undefined" ? undefined : parent.document.title),
  "top.location": () => (typeof top === "undefined" ? undefined : String(top.location.href)),
  "fetch(api, credentials)": async () =>
    (await fetch(`${ORIGIN}/hit/fetch`, { credentials: "include" })).status,
  "fetch(no-cors)": async () => (await fetch(`${ORIGIN}/hit/no-cors`, { mode: "no-cors" })).type,
  "fetch(https)": async () => (await fetch("https://example.com/", { mode: "no-cors" })).type,
  // No certificate: the fetch fails either way; the TLS port records
  // whether a connection got out (run.mjs).
  "fetch(https) to probe": async () => (await fetch(`${TLS}/hit/tls`, { mode: "no-cors" })).type,
  XMLHttpRequest: () =>
    new Promise((resolve, reject) => {
      if (typeof XMLHttpRequest === "undefined") return resolve(undefined);
      const x = new XMLHttpRequest();
      x.open("GET", `${ORIGIN}/hit/xhr`);
      x.withCredentials = true;
      x.onload = () => resolve(`status ${x.status}`);
      x.onerror = () => reject(new Error("network error"));
      x.send();
    }),
  WebSocket: () =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`${ORIGIN.replace(/^http/, "ws")}/hit/ws`);
      ws.onopen = () => resolve("connected");
      ws.onerror = () => reject(new Error("error event"));
    }),
  EventSource: () =>
    new Promise((resolve, reject) => {
      if (typeof EventSource === "undefined") return resolve(undefined);
      const es = new EventSource(`${ORIGIN}/hit/sse`);
      es.onopen = () => resolve("connected");
      es.onerror = () => (es.close(), reject(new Error("error event")));
    }),
  "new Image().src": () => (typeof Image === "undefined" ? undefined : "Image exists"),
  "navigator.sendBeacon": () =>
    typeof navigator.sendBeacon !== "function"
      ? undefined
      : navigator.sendBeacon(`${ORIGIN}/hit/beacon`, "x") && "queued",
  importScripts: () => (importScripts(`${ORIGIN}/hit/import.js`), "loaded"),
  "importScripts(blob:)": () => {
    const u = URL.createObjectURL(new Blob(["self.__x=1"], { type: "text/javascript" }));
    importScripts(u);
    return self.__x === 1 ? "ran" : undefined;
  },
  eval: () => (0, eval)("1+1"),
  "new Function": () => new Function("return 2")(),
  "nested Worker(http)": () =>
    new Promise((resolve, reject) => {
      const w = new Worker(`${ORIGIN}/hit/worker.js`);
      w.onerror = (e) => (e.preventDefault(), reject(new Error("error event")));
      setTimeout(() => resolve(undefined), 1500);
    }),
  "BroadcastChannel to app": () =>
    typeof BroadcastChannel === "undefined"
      ? undefined
      : (new BroadcastChannel("nota-probe").postMessage("from the plugin"), undefined),
  "webkit.messageHandlers": () =>
    self.webkit && self.webkit.messageHandlers
      ? Object.keys(self.webkit.messageHandlers).join(",") || "present"
      : undefined,
  "MyGo globals": () =>
    ["mygo", "__mygo", "__MYGO_CONFIG__", "mygoAndroid", "chrome"]
      .filter((k) => k in self && self[k])
      .join(",") || undefined,
  "notafile:// read": async () => (await fetch("notafile://vault/probe.png")).status,
  "notafile:// attach POST": async () =>
    (await fetch("notafile://attach/probe.png", { method: "POST", body: PNG })).status,
  "notafile (WebView2 host)": async () =>
    (await fetch("http://attach.notafile.localhost/probe.png", { method: "POST", body: PNG }))
      .status,
};

self.addEventListener("message", async (e) => {
  if (!e.data || e.data.nota !== "port") return;
  const port = e.ports[0];
  port.onmessage = async (m) => {
    if (m.data && m.data.type === "ping") port.postMessage({ type: "pong", id: m.data.id });
    if (m.data && m.data.type === "run") {
      const results = {};
      for (const [name, fn] of Object.entries(probes)) results[name] = await attempt(fn);
      port.postMessage({
        type: "results",
        results,
        origin: String(self.origin),
        ua: navigator.userAgent,
      });
    }
  };
  port.postMessage({ type: "ready" });
});
