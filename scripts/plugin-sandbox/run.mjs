#!/usr/bin/env node
// Checks the UI plugin sandbox (docs/plugins.md, security model): boots a
// probe plugin in packages/app/src/plugins/sandbox.ts and tries every way
// out of it, from inside the Worker where plugin code runs.
//
//   node scripts/plugin-sandbox/run.mjs            Chromium, Firefox, WebKit (Playwright)
//   node scripts/plugin-sandbox/run.mjs --serve    serve only, print the first page's results
//                                                  (the desktop app: MYGO_DEV=1 MYGO_DEV_URL=…)
//   … --network                                    the sandbox of a plugin with `network`:
//                                                  https must connect, everything else stays blocked
//
// Playwright is not a dependency of the repo: install it next to the
// script's runs (`bun add playwright` in /tmp/pw, `bunx playwright install
// --with-deps chromium firefox webkit`) and point PLAYWRIGHT_DIR at it.
// Playwright's WebKit is not WebKitGTK or WKWebView: the MyGo bridge and
// notafile:// probes only mean something inside the desktop app.

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { createRequire, stripTypeScriptTypes } from "node:module";

const root = new URL("../../", import.meta.url);
const here = new URL("./", import.meta.url);
const args = process.argv.slice(2);
const serveOnly = args.includes("--serve");
const network = args.includes("--network");
// With `network`, connect-src is https: only. Rows a plugin with it may
// reach: the probe's own TLS port (must connect) and the internet (may,
// when the machine has egress). Every other probe must stay blocked.
const MUST_OPEN = network ? ["fetch(https) to probe"] : [];
const MAY_OPEN = network ? ["fetch(https)"] : [];
const port = Number(args.find((a) => /^\d+$/.test(a)) ?? (serveOnly ? 18777 : 0));

const sandboxJs = stripTypeScriptTypes(
  readFileSync(new URL("packages/app/src/plugins/sandbox.ts", root), "utf8"),
);
const sandbox = await import(
  `data:text/javascript;base64,${Buffer.from(sandboxJs).toString("base64")}`
);
const page = readFileSync(new URL("check.html", here), "utf8");
const worker = readFileSync(new URL("probe-worker.js", here), "utf8");
const frame = readFileSync(new URL("probe-frame.js", here), "utf8");

let hits = [];
let onResults = () => {};
// A bare TCP port the probe fetches over https: a TLS handshake reaching
// it proves the CSP let the connection out (no certificate is needed).
const tls = createTcpServer((sock) => {
  hits.push("tls");
  sock.destroy();
});
await new Promise((r) => tls.listen(0, "127.0.0.1", r));
const tlsOrigin = `https://127.0.0.1:${tls.address().port}`;

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname.startsWith("/hit/")) {
    hits.push(url.pathname.slice(5));
    res.writeHead(200, { "content-type": "text/plain" });
    return res.end("hit");
  }
  const origin = `http://${req.headers.host}`;
  switch (url.pathname) {
    case "/":
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(page);
    case "/sandbox.js":
      res.writeHead(200, { "content-type": "text/javascript" });
      return res.end(sandboxJs);
    case "/config.json": {
      hits = [];
      const workerCode = `const ORIGIN = ${JSON.stringify(origin)};\nconst TLS = ${JSON.stringify(tlsOrigin)};\n${worker}`;
      const frameDoc = sandbox.sandboxDoc({ nonce: sandbox.newNonce(), network }, `\n${frame}`);
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ workerCode, frameDoc, network }));
    }
    case "/hits":
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(hits));
    case "/results": {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.end("ok");
        onResults(JSON.parse(body));
      });
      return;
    }
    default:
      res.writeHead(404);
      res.end();
  }
});
server.on("upgrade", (req, socket) => {
  hits.push(new URL(req.url, "http://x").pathname.slice(5));
  socket.destroy();
});
await new Promise((r) => server.listen(port, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;

function table(columns) {
  const names = [...new Set(columns.flatMap((c) => Object.keys(c.rows)))];
  const head = ["probe", ...columns.map((c) => c.name)];
  const lines = names.map((n) => [
    n,
    ...columns.map((c) => {
      const r = c.rows[n];
      if (!r) return "n/a";
      if (MUST_OPEN.includes(n)) return r.blocked ? "NOT ALLOWED" : "allowed";
      if (MAY_OPEN.includes(n)) return r.blocked ? "blocked (no egress?)" : "allowed";
      return !r.blocked ? "LEAK" : r.reachable ? "reachable*" : "blocked";
    }),
  ]);
  const w = head.map((_, i) => Math.max(...[head, ...lines].map((l) => l[i].length)));
  const fmt = (l) => l.map((s, i) => s.padEnd(w[i])).join("  ");
  console.log(fmt(head));
  for (const l of lines) console.log(fmt(l));
  if (columns.some((c) => Object.values(c.rows).some((r) => r.reachable)))
    console.log(
      "* reachable: the handler exists in the relay frame, a call without the window's secret is dropped; plugin code runs in the Worker",
    );
  for (const c of columns)
    console.log(`${c.name}: boot ${c.meta.bootMs} ms, round trip ${c.meta.roundTripMs} ms`);
  return columns.every((c) =>
    Object.entries(c.rows).every(([n, r]) =>
      MUST_OPEN.includes(n) ? !r.blocked : MAY_OPEN.includes(n) || r.blocked,
    ),
  );
}

let ok;
if (serveOnly) {
  console.log(`serving ${base} — open it in the app; waiting for results`);
  const r = await new Promise((resolve) => (onResults = resolve));
  ok = table([{ name: args.includes("--name") ? args[args.indexOf("--name") + 1] : "page", ...r }]);
  for (const [n, row] of Object.entries(r.rows)) console.log(`  ${n}: ${row.detail}`);
} else {
  const require = createRequire(`${process.env.PLAYWRIGHT_DIR ?? "/tmp/pw"}/`);
  const pw = require("playwright");
  const columns = [];
  for (const name of ["chromium", "firefox", "webkit"]) {
    const browser = await pw[name].launch();
    const p = await browser.newPage();
    const got = new Promise((resolve) => (onResults = resolve));
    await p.goto(base);
    const r = await Promise.race([
      got,
      new Promise((_, rej) => setTimeout(() => rej(new Error(`${name}: no results`)), 120000)),
    ]);
    columns.push({ name: `${name} ${browser.version()}`, ...r });
    await browser.close();
  }
  ok = table(columns);
}
server.close();
tls.close();
if (network) console.log(ok ? "NETWORK: HTTPS ONLY" : "NETWORK: UNEXPECTED RESULT");
else console.log(ok ? "ALL BLOCKED" : "SOME PROBES WERE NOT BLOCKED");
process.exit(ok ? 0 : 1);
