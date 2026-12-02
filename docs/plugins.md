# Plugins

A plugin is a folder in the vault's `.nota/plugins/` with a `manifest.json`. It can contribute
colour themes as data ([themes.md](themes.md)) and, since plugin API v1, run its own JavaScript in
a sandbox: ⌘K commands that read and change notes, text edits in the open note, items in the
note page's status bar, badges in the sidebar, panels under notes, and storage of its own.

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
| `permissions`           | Any of `notes:read`, `notes:write`, `network` (https connections, see the security model). |
| `activation`            | `"startup"`: start the code once the app is idle, so its status bar items, badges and panels show without running a command first. Leave it out and the code starts the first time one of its commands runs. |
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

## Writing a plugin

`main` is plain JavaScript, run as a classic script in a Web Worker (see the security model
below). The global `nota` is the whole API; there is no DOM, no `import` and no `eval`, and no
network unless the manifest asks for `network`. Bundle TypeScript or several files into the one `main` file yourself; the types are in
`@nota/plugin-api` (`packages/plugin-api` in this repository), with a `definePlugin()` helper.

```js
// .nota/plugins/hello/main.js
nota.command("hello", async ({ notePath }) => {
  const name = await nota.ui.input({ placeholder: "Your name" });
  if (name === null) return; // Esc
  await nota.ui.toast(`Hello, ${name}${notePath ? `, from ${notePath}` : ""}`);
});
```

Each command in `contributes.commands` needs a handler registered with
`nota.command(id, run)` while the script first runs. `run` gets `{ notePath }` (the note on
screen, if any) and may return a promise. A full example is
[examples/plugins/daily-note](../examples/plugins/daily-note): pick a template from
`Templates/`, create today's note in `Journal/` and open it.
[examples/plugins/word-count](../examples/plugins/word-count) uses the rest: it starts with the
app, shows the open note's word count in the status bar (a click runs its command), a badge with
the open todos on each note in the sidebar, an "Open todos" panel under every note, and keeps a
setting in its storage.

### In the app

- A plugin with code is **off** on every device until it is enabled there. Its commands show in
  ⌘K as "<title> · Enable <plugin>…"; running one opens a dialog with the plugin's name, author,
  version, permissions in plain words and a short hash. After Enable the command runs.
- Enabling is stored on the device only (`localStorage["nota:plugins:trust"]`, per vault: the
  vault's folder on the desktop, the server and vault on the web). It never syncs and is not
  one of the account's settings.
- When any file of the plugin changes, it is off again and Settings › Plugins says "Changed
  since you enabled it", with Review… and Enable. A running plugin is stopped at once when its
  files change or it is disabled, also from another window.
- Settings › Plugins lists every plugin (themes-only ones too) with its state, permissions and
  error, and Enable / Disable / Reload. ⌘K has "Plugins: Manage…" and "Plugins: Reload".
- Plugins run in the main window of the desktop app and in the web app. They never run in Quick
  Capture, in shared notes, on the server, in the CLI or in MCP.
- Nothing is loaded for plugins until the vault has one with code. A plugin's sandbox starts the
  first time one of its commands runs, or, for a plugin with `"activation": "startup"`, once the
  app is idle after it opens (`requestIdleCallback`). Only plugins enabled on this device ever
  start: with none enabled, no plugin code, sandbox or engine is loaded at all. "Plugins: Reload"
  starts the startup ones again; one that stopped with an error waits for Reload.
- What a running plugin shows (status bar items, badges, panels) goes away when it stops, and
  comes back when it starts again.

### API v1

Every call returns a promise. A call that is not allowed or fails rejects with an `Error` whose
`name` is one of the codes below.

| Call                                   | Needs         | Result                                                                    |
| -------------------------------------- | ------------- | ------------------------------------------------------------------------- |
| `nota.notes.list(query?)`              | `notes:read`  | Notes (no content). `query`: `folder`, `tag`, `where`, `sort`, `limit`.   |
| `nota.notes.search(q, query?)`         | `notes:read`  | Full-text matches, best first, with `snippet`.                            |
| `nota.notes.get(path)`                 | `notes:read`  | One note with `body` (after the frontmatter) and `content` (the file).    |
| `nota.notes.tags()`                    | `notes:read`  | `[{ tag, count }]`.                                                       |
| `nota.notes.create(input)`             | `notes:write` | The new note. `input`: `title`, `body`, `folder` (default: the inbox; `/` is the root), `tags`, `properties`. |
| `nota.notes.save(path, body)`          | `notes:write` | The note. Rewrites the body, keeping the frontmatter.                     |
| `nota.notes.setProperties(path, patch)`| `notes:write` | The note. `patch`: `set`, `unset`, `tags: { add, remove }`.               |
| `nota.notes.move(path, folder)`        | `notes:write` | The new path.                                                             |
| `nota.ui.pick({ items, placeholder? })`| none          | Turns ⌘K into a list of `{ value, label, detail? }` (at most 1000); the chosen `value`, or `null` on Esc. Only while a command runs. |
| `nota.ui.input({ placeholder?, value? })` | none       | Turns ⌘K into a text field; the text, or `null` on Esc. Only while a command runs. |
| `nota.ui.toast(text)`                  | none          | Shows a short message (≤ 200 characters) with the plugin's name.          |
| `nota.ui.open(path)`                   | none          | Opens a note.                                                             |
| `nota.editor.selection()`              | `notes:read`  | `{ path, text, from, to }` of the note open in the editor (offsets in the editor's text; in Live mode that is the body below the title). |
| `nota.editor.insert(text)`             | `notes:write` | Inserts after the selection. One undo step; it saves itself like typing.  |
| `nota.editor.replaceSelection(text)`   | `notes:write` | Replaces the selection (at a cursor: inserts there). One undo step.       |
| `nota.events.on(name, fn)`             | `notes:read`  | Listens; returns the function that stops. `change` → `{ paths }` (empty: anything), `sync` → `{ state, time, conflicts, error? }`, `open` → `{ path }` (the note on screen, `null` for none; once right away). |
| `nota.statusBar.set({ id, text, tooltip?, command? })` | none | An item in the status bar at the foot of the note page. `command` is one of the plugin's own commands, run on a click. The same id replaces it. |
| `nota.statusBar.clear(id)`             | none          | Removes an item.                                                          |
| `nota.tree.decorate({ [path]: { badge?, dot?, label? } })` | none | Replaces all of the plugin's decorations of sidebar rows (notes and folders). `{}` clears them. |
| `nota.panels.set({ id, title, blocks, where? })` | none | A panel under the note, below "Linked from". The same id replaces it.     |
| `nota.panels.clear(id)`                | none          | Removes a panel.                                                          |
| `nota.storage.get()`                   | none          | The plugin's stored value (any JSON), `null` until set.                   |
| `nota.storage.set(value)`              | none          | Stores a JSON value of at most 256 KB.                                    |

A note in a result is `{ path, folder, title, tags, properties, created?, updated?, modified }`,
plain JSON in camelCase. There is no delete. Writes go through the same code as the app's own,
so they show up in history and sync; a write to the note open in the editor goes through the
editor, after anything being typed.

Paths are vault paths such as `Projects/Plan.md`. Any path with a part that starts with a dot
(`.nota/…`, `.trash/…`, `a/.hidden/b.md`) is refused, so a plugin can't reach `.nota/` (hooks,
other plugins, the index).

Error codes: `PermissionDenied` (the manifest doesn't ask for it), `InvalidArgument`,
`NotFound`, `Conflict` (the note changed while the plugin was writing it), `TooLarge`,
`RateLimited`, `UnknownMethod`, `NoCommand` (`pick`/`input` outside a command), `Cancelled`
(a newer pick or input replaced this one), `NoEditor` (no note is open in the editor, or it is
in Reading mode), `TooMany` (over a limit below), `Stopped`, `Failed`.

### Editor

`nota.editor` acts on the note open in the editor, in Live and Source mode, through the editor
itself: each `insert` or `replaceSelection` is one change and one undo step (⌘Z takes it back as
a whole, never merged with typing around it), and it is saved the way typing is. In Reading mode,
or with no note open (Settings, a list), the calls reject with `NoEditor`.

### Events

A plugin gets at most 4 events a second. Events that arrive while it waits are merged (the
`paths` of several changes become one list), so none is lost, and paths with a part starting with
`.` (the vault's `.nota/`) never reach a plugin. Listening needs `notes:read`; without it the
call is refused and nothing arrives.

### Status bar, badges and panels

- **Status bar**: a strip at the foot of the note page with the items of every running plugin,
  on wide windows on the desktop and the web; it is hidden on phones and narrow windows. At most
  3 items per plugin, `text` up to 40 characters, `tooltip` up to 200.
- **Badges**: `badge` is a short text (≤ 12 characters) or a number, `dot` a colour token, never a
  free colour: `ink`, `success`, `warning`, `danger`, `faint`, `icon-red`, `icon-orange`,
  `icon-yellow`, `icon-green`, `icon-blue`, `icon-purple`, `icon-pink`, `icon-gray`. They follow
  the theme. `label` (≤ 100) is read by screen readers. At most 10 000 paths.
- **Panels**: at most 3 per plugin, under the built-in panels. `blocks` (at most 50) are data:
  - `{ type: "markdown", text }` (≤ 20 000 characters), rendered by the app: headings,
    paragraphs, lists and tasks, code, `**bold**`, `*italic*`, links. There is no HTML: a tag
    such as `<script>` shows as text. `[[Note]]` and `[text](Folder/Note.md)` open the note,
    `https:` links open outside the app, any other scheme stays text.
  - `{ type: "list", items: [{ text, path?, badge? }] }` (at most 200 items): an item with a
    `path` opens that note.
  - `{ type: "empty", text }`: a quiet line for "nothing here".

  `where` shows the panel only on notes whose frontmatter matches, the way a saved view's
  `where` does: `{ "status": "active" }` (case-insensitive; a list property matches when one of
  its items does; `tags` matches the note's tags).

### Storage

`nota.storage` keeps one JSON value per plugin in `.nota/plugins/<id>/data.json` (at most
256 KB), read and written by Nota's core: the desktop app writes the file, the web app goes
through the server (`GET`/`PUT …/plugins/{id}/data`, [api.md](api.md)). It syncs with the vault
like any file and is the one file not in the plugin's hash, so writing it doesn't turn the plugin
off. A plugin can't reach any other file in `.nota/`.

### Limits

- A call or a command that gets no answer for 10 s (not counting time the user spends in a pick
  or input) stops the plugin. So does an uncaught error, a crash, or a message the app doesn't
  understand. The app shows a toast naming the plugin and lists the error in Settings ›
  Plugins; other plugins keep running, and the next command starts it again.
- At most 200 calls a second per plugin (more reject with `RateLimited`), 1 MB per message, and
  1000 items in a pick.
- At most 4 events a second per plugin; 3 status bar items, 3 panels and 256 KB of storage.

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
`connect-src` becomes `https:`: connections to `https:` (and `wss:`) addresses are allowed,
plain `http:` and `ws:` (the local network, the API over http) stay blocked, and the frame's
opaque origin still keeps cookies and the app's API out of reach (a credentialed request to the
API is refused by CORS). The hash pins the plugin's files, not what an enabled plugin with
`network` downloads at run time; `eval` and `importScripts` stay blocked, so downloaded text
can't run as code.

**The MyGo bridge (desktop).** MyGo injects its bridge into the top frame only, and Go carries
out a call only when the message starts with the window's random secret, which no frame sees.
On macOS MyGo also drops script messages from frames other than the main one. On Linux
(WebKitGTK) `window.webkit.messageHandlers.mygo` is reachable from the relay frame, so there the
secret is the only check (MyGo v0.10.0, `internal/linux/window.go`); plugin code itself runs in
the Worker, which has no handler at all. `notafile://` (images in notes) is out of reach of the
sandbox's CSP, and its upload endpoint (`POST notafile://attach/…`) refuses a request whose
`Origin` is not the app's own page (a sandbox's `null` included).

**Checks on the app's side.** The sandbox only carries messages. Every call is checked in the
app against the plugin's manifest before anything happens (`packages/app/src/plugins/api.ts`):
the permission, each argument, hidden paths, the rate and size limits. The code that runs is
read together with its hash in one call, and runs only when that hash is the one enabled on
this device, so a file swapped between the check and the run can't slip through.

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

**With `network` (Phase 2).** `node scripts/plugin-sandbox/run.mjs --network` runs the same
probes in a sandbox with `connect-src https:`. The probe server also opens a bare TCP port that
the Worker fetches over `https:`: a TLS handshake reaching it proves the connection got out (no
certificate needed). Every target: `fetch(https)` and the https probe are **allowed**, every
other probe (cookies, storage, the API with credentials, `http:`/`ws:`, `Image`, `sendBeacon`,
`importScripts`, `eval`, the bridge, `notafile:`) still **blocked**; without `--network` the https
probe is blocked too. Chromium 159, Firefox 159, WebKit 27.2 (Playwright) and the Linux desktop
app (WebKitGTK 2.52); macOS WKWebView is still to confirm on a Mac.

**Decision: Worker, always.** A `blob:` Worker inside the sandboxed srcdoc frame works in all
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
