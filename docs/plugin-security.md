# Plugin security

How Nota keeps a plugin's code in, and what was checked on which engine. The guide is
[plugins.md](plugins.md), the API reference [plugin-api.md](plugin-api.md).

In short: plugin code only runs on a device where you enabled it, and only while its files are the
ones you enabled. It runs in a sandbox with no cookies, no storage of the app, no network unless
it has the `network` permission, and no way to Nota's data except the plugin API, which checks
every call against the plugin's permissions.

## Trust

Plugin code is untrusted: it syncs with the vault, so a file someone else changed reaches every
device. Nota therefore never runs it until it has been enabled on that device, and then only in a
sandbox whose one way out is Nota's message API, checked against the permissions in the manifest.

- Enabling is stored on the device only (`localStorage["nota:plugins:trust"]`, per vault: the
  vault's folder on the desktop, the server and vault on the web). It never syncs and is not one
  of the account's settings.
- Enabling pins the plugin's [hash](plugin-api.md#hash). When any file of the plugin changes, it
  is off again until it is enabled once more, and a running plugin is stopped at once, also in
  another window.
- Plugins run in the main window of the desktop app and in the web app. They never run in Quick
  Capture, in shared notes, on the server, in the CLI or in MCP.
- A plugin's log stays in memory on the device; it is never synced or written to the vault.

## Where the code runs

For every running plugin the app makes one hidden
`<iframe sandbox="allow-scripts" srcdoc=…>`. The frame has an opaque origin: no cookies, no
`localStorage` or IndexedDB of the app, and a credentialed request to the API is refused by CORS.
The frame is only a relay. Its one script (allowed by a fresh nonce) starts the plugin's code in a
**Worker from a `blob:` URL** and hands the Worker the `MessagePort` the app talks over. Plugin
code never runs in the frame's window, where it could navigate the frame to leak data, open peer
connections or freeze the app with a busy loop. If the frame ever loads a second time, the app
stops the plugin.

The frame's Content-Security-Policy, which the Worker inherits:

```
default-src 'none'; script-src 'nonce-…'; worker-src blob:; connect-src 'none';
base-uri 'none'; form-action 'none'
```

So inside the Worker there is no `eval`/`new Function`, no `importScripts`, no nested Worker
from the network, and no `fetch`, XHR, WebSocket or EventSource. With the `network` permission
`connect-src` becomes `https:`: connections to `https:` (and `wss:`) addresses are allowed,
plain `http:` and `ws:` (the local network, the API over http) stay blocked, and the frame's
opaque origin still keeps cookies and the app's API out of reach (a credentialed request to the
API is refused by CORS). The hash pins the plugin's files, not what an enabled plugin with
`network` downloads at run time; `eval` and `importScripts` stay blocked, so downloaded text
can't run as code.

## The MyGo bridge (desktop)

MyGo injects its bridge into the top frame only, and Go carries
out a call only when the message starts with the window's random secret, which no frame sees.
On macOS MyGo also drops script messages from frames other than the main one. On Linux
(WebKitGTK) `window.webkit.messageHandlers.mygo` is reachable from the relay frame, so there the
secret is the only check (MyGo v0.10.0, `internal/linux/window.go`); plugin code itself runs in
the Worker, which has no handler at all. `notafile://` (images in notes) is out of reach of the
sandbox's CSP, and its upload endpoint (`POST notafile://attach/…`) refuses a request whose
`Origin` is not the app's own page (a sandbox's `null` included).

## Checks on the app's side

The sandbox only carries messages. Every call is checked in the
app against the plugin's manifest before anything happens (`packages/app/src/plugins/api.ts`):
the permission, each argument, hidden paths, the rate and size limits. The code that runs is
read together with its hash in one call, and runs only when that hash is the one enabled on
this device, so a file swapped between the check and the run can't slip through.

## Memory

Nota does not measure how much memory a plugin uses. The one browser API for it,
`performance.measureUserAgentSpecificMemory()`, needs cross-origin isolation, which the app's
pages don't have, and does not exist in WebKit (Safari and the desktop app's webviews). A Worker
that runs out of memory crashes; the app reports that like any other crash: the plugin stops, its
log and Settings › Plugins say so, and the rest of the app keeps running. CPU is watched: a plugin
that stops answering the app's ping for 15 s is stopped (see
[plugin-api.md](plugin-api.md#heartbeat-and-measurements)).

## Checked on every engine

`scripts/plugin-sandbox/run.mjs` boots a probe plugin in the real sandbox
(`packages/app/src/plugins/sandbox.ts`) and tries every way out from inside the Worker: the
app's cookies, `localStorage`, `sessionStorage`, IndexedDB and cache; `parent`/`top`; `fetch`
with credentials, `no-cors` and to `https:`; XHR, WebSocket, EventSource, `sendBeacon`, `Image`;
`importScripts` (network and `blob:`), `eval`, `new Function`, a nested Worker; a
`BroadcastChannel` to the app; `webkit.messageHandlers` and MyGo's globals; `notafile://` reads
and uploads. A probe server records every request that reaches it, so a request that was sent
but answered with an error still counts as a leak. It also checks that a Worker crash is
reported and that a second frame load stops the plugin.

| Target                                   | Result                                                       |
| ---------------------------------------- | ------------------------------------------------------------ |
| Chromium 159 (Playwright)                | all blocked; boot 8 ms, round trip 0.02 ms                   |
| Firefox 159 (Playwright)                 | all blocked; boot 20 ms, round trip 0.10 ms                  |
| WebKit 27.2 (Playwright)                 | all blocked¹; boot 7 ms, round trip 0.14 ms                  |
| Desktop Linux, WebKitGTK 2.52 (MyGo app) | all blocked²; boot 6 ms, round trip 0.19 ms                  |
| Desktop macOS, WKWebView                 | **to confirm on Mac**                                        |
| Safari (web)                             | covered by Playwright WebKit only; to confirm in real Safari |

¹ WebKit gives the Worker a `CacheStorage` of the frame's own opaque origin; it is empty and
not the app's.
² The MyGo handler is reachable from the relay frame (see above); the probe's call without the
secret was dropped (no note appeared in the test vault).

**With `network`.** `node scripts/plugin-sandbox/run.mjs --network` runs the same
probes in a sandbox with `connect-src https:`. The probe server also opens a bare TCP port that
the Worker fetches over `https:`: a TLS handshake reaching it proves the connection got out (no
certificate needed). Every target: `fetch(https)` and the https probe are **allowed**, every
other probe (cookies, storage, the API with credentials, `http:`/`ws:`, `Image`, `sendBeacon`,
`importScripts`, `eval`, the bridge, `notafile:`) still **blocked**; without `--network` the https
probe is blocked too. Chromium 159, Firefox 159, WebKit 27.2 (Playwright) and the Linux desktop
app (WebKitGTK 2.52); macOS WKWebView is still to confirm on a Mac.

**Worker, always.** A `blob:` Worker inside the sandboxed srcdoc frame works in all
engines tested, inherits the frame's CSP everywhere, and a round trip costs well under a
millisecond, so there is no reason to run plugin code in the frame.

Run it yourself (not part of CI: Playwright is not a dependency of the repo):

```sh
mkdir -p /tmp/pw && cd /tmp/pw && bun add playwright && bunx playwright install --with-deps chromium firefox webkit
cd - && node scripts/plugin-sandbox/run.mjs          # the three engines
node scripts/plugin-sandbox/run.mjs --network        # a plugin with `network`: https only
node scripts/plugin-sandbox/run.mjs --serve 18777   # then open it in the desktop app:
MYGO_DEV_URL=http://127.0.0.1:18777/ go run ./apps/desktop
```
