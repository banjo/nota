# Plugins

A plugin is a folder in the vault's `.nota/plugins/` with a `manifest.json`. It can contribute
colour themes as data ([themes.md](themes.md)) and, since plugin API v1, run its own JavaScript in
a sandbox to add ⌘K commands that read and change notes.

## Manifest

`.nota/plugins/daily-note/manifest.json`:

```json
{
  "name": "Daily note",
  "version": "0.1.0",
  "author": "You",
  "description": "Today's journal note from a template.",
  "apiVersion": 1,
  "main": "main.js",
  "permissions": ["notes:read", "notes:write"],
  "contributes": {
    "commands": [
      { "id": "today", "title": "Daily note", "group": "Notes", "keywords": ["journal"], "icon": "calendar" }
    ]
  }
}
```

| Key                     | Meaning                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `id`                    | Lowercase letters, digits and dashes. Defaults to the folder's name.                          |
| `name`, `version`, `author`, `description` | Shown in Settings › Plugins and the enable dialog.                         |
| `apiVersion`            | `1`. Required with `main`. A higher number shows "this plugin needs a newer Nota".            |
| `main`                  | The plugin's code: one `.js` file, a relative path inside the folder (no `..`, nothing hidden). |
| `permissions`           | Any of `notes:read`, `notes:write`, `network`.                                                |
| `contributes.commands`  | ⌘K commands: `id`, `title` (≤ 80), optional `group` (≤ 40), `keywords`, `icon`.               |
| `contributes.themes`    | Colour themes, see [themes.md](themes.md).                                                    |

Command icons are lucide names from a fixed list (`internal/plugins/icons.json`): archive,
bookmark, calendar, check, clipboard, clock, file-plus, file-text, flag, folder, hash, heart,
inbox, lightbulb, link, list, pen-line, puzzle, search, sparkles, star, sun, tag, wand.

A manifest with an unknown key, a `main` outside the folder, an unknown permission or icon, or an
unsupported `apiVersion` does not load; `nota plugins`, Settings › Plugins and the API show why.
Commands cannot have keyboard shortcuts.

### Hash

Every plugin with code has a `hash`: sha256 over `path NUL length NUL bytes` of every file in its
folder, sorted by path (NFC, relative to the folder), except `data.json` at the folder's root
(the plugin's own storage, Phase 2). The desktop app, the server and the CLI compute it with the
same Go code, so the same files give the same hash everywhere. Enabling a plugin pins this hash on
the device; any change to any file turns the plugin off again until it is enabled once more.

The folder may hold at most 5 MB, `main` at most 2 MB. Only plain files and folders are allowed:
a symlink, or two names that are the same apart from Unicode normalisation or case, make the
plugin broken.

## Security model

Plugin code is untrusted: it syncs with the vault, so a file someone else changed reaches every
device. Nota therefore never runs it until it has been enabled on that device, and then only in a
sandbox whose one way out is Nota's message API, checked against the permissions in the manifest.

**Where the code runs.** For every running plugin the app makes one hidden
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
(Phase 2) `connect-src` becomes `https:`. The hash pins the plugin's files, not what an enabled
plugin with `network` downloads at run time.

**The MyGo bridge (desktop).** MyGo injects its bridge into the top frame only, and Go carries
out a call only when the message starts with the window's random secret, which no frame sees.
On macOS MyGo also drops script messages from frames other than the main one. On Linux
(WebKitGTK) `window.webkit.messageHandlers.mygo` is reachable from the relay frame, so there the
secret is the only check (MyGo v0.10.0, `internal/linux/window.go`); plugin code itself runs in
the Worker, which has no handler at all. `notafile://` (images in notes) is out of reach of the
sandbox's CSP, and its upload endpoint refuses requests from any origin but the app's.

### Checked on every target (T1)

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

**Decision: Worker, always.** A `blob:` Worker inside the sandboxed srcdoc frame works in all
engines tested, inherits the frame's CSP everywhere, and a round trip costs well under a
millisecond, so there is no reason to run plugin code in the frame.

Run it yourself (not part of CI: Playwright is not a dependency of the repo):

```sh
mkdir -p /tmp/pw && cd /tmp/pw && bun add playwright && bunx playwright install --with-deps chromium firefox webkit
cd - && node scripts/plugin-sandbox/run.mjs          # the three engines
node scripts/plugin-sandbox/run.mjs --serve 18777   # then open it in the desktop app:
MYGO_DEV_URL=http://127.0.0.1:18777/ go run ./apps/desktop
```
