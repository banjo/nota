# Plugin API reference

The reference for Nota's UI plugin API v1: the manifest, the hash, every call with its permission,
events, limits and error codes. To write your first plugin, start with the guide,
[plugins.md](plugins.md). How the sandbox keeps a plugin in is in
[plugin-security.md](plugin-security.md).

Types for your editor: [`nota-plugin.d.ts`](https://nota.banjoanton.com/plugins/nota-plugin.d.ts)
(`nota plugins new` puts it in a new plugin). It is generated from `packages/plugin-api` in this
repository, so it is always the API the app runs.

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
| `permissions`           | Any of `notes:read`, `notes:write`, `network`. See [Permissions](#permissions).               |
| `activation`            | `"startup"`: start the code once the app is idle, so its status bar items, badges and panels show without running a command first. Leave it out and the code starts the first time one of its commands runs. |
| `contributes.commands`  | ⌘K commands: `id`, `title` (≤ 80), optional `group` (≤ 40), `keywords`, `icon`.               |
| `contributes.themes`    | Colour themes, see [themes.md](themes.md).                                                    |

Command icons are lucide names from a fixed list (`internal/plugins/icons.json`): archive,
bookmark, calendar, check, clipboard, clock, file-plus, file-text, flag, folder, hash, heart,
inbox, lightbulb, link, list, pen-line, puzzle, search, sparkles, star, sun, tag, wand.

A manifest with an unknown key, a `main` outside the folder, an unknown permission or icon, or an
unsupported `apiVersion` does not load; `nota plugins`, Settings › Plugins and the API show why.
Commands cannot have keyboard shortcuts.

### Permissions

| Permission    | Allows                                                                                  |
| ------------- | --------------------------------------------------------------------------------------- |
| `notes:read`  | `nota.notes.list`, `search`, `get`, `tags`; `nota.editor.selection`; `nota.events.on`.  |
| `notes:write` | `nota.notes.create`, `save`, `setProperties`, `move`; `nota.editor.insert`, `replaceSelection`. There is no delete. |
| `network`     | `fetch`, `WebSocket` and the like to `https:` and `wss:` addresses. Never `http:`, never with your cookies. |

Everything else (`nota.ui`, `nota.log`, `nota.statusBar`, `nota.tree`, `nota.panels`,
`nota.storage`) needs no permission.

### Hash

Every plugin with code has a `hash`: sha256 over `path NUL length NUL bytes` of every file in its
folder, sorted by path (NFC, relative to the folder), except `data.json` at the folder's root
(the plugin's own storage). The desktop app, the server and the CLI compute it with the same Go
code, so the same files give the same hash everywhere. Enabling a plugin pins this hash on the
device; any change to any file turns the plugin off again until it is enabled once more. That
includes `nota-plugin.d.ts` and `jsconfig.json`, which `nota plugins new` adds: they are files in
the folder like any other.

The folder may hold at most 5 MB, `main` at most 2 MB. Only plain files and folders are allowed:
a symlink, or two names that are the same apart from Unicode normalisation or case, make the
plugin broken.

## The code

`main` is plain JavaScript, run as a classic script in a Web Worker. The global `nota` is the
whole API; there is no DOM, no `import` and no `eval`, and no network unless the manifest asks for
`network`. Bundle TypeScript or several files into the one `main` file yourself.

| Call                                   | Needs         | Result                                                                    |
| -------------------------------------- | ------------- | ------------------------------------------------------------------------- |
| `nota.apiVersion`                      | none          | `1`.                                                                      |
| `nota.command(id, run)`                | none          | Registers the handler of a command in `contributes.commands`, while the script first runs. `run` gets `{ notePath }` (the note on screen, if any) and may return a promise. A handler that throws stops the plugin. |
| `nota.log.info(...args)`, `.warn`, `.error` | none     | A line in the plugin's log (Settings › Plugins › Log). Strings as they are, anything else as JSON. Returns nothing. See [Log](#log). |
| `nota.notes.list(query?)`              | `notes:read`  | Notes (no content). `query`: `folder`, `tag`, `where` (`["key=value", "key!=value"]`), `sort` (`path`, `title`, `created`, `updated`, `modified`, then `asc` or `desc`), `limit` (≤ 1000). |
| `nota.notes.search(q, query?)`         | `notes:read`  | Full-text matches, best first, with `snippet`.                            |
| `nota.notes.get(path)`                 | `notes:read`  | One note with `body` (after the frontmatter) and `content` (the file). `NotFound` if there is none. |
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
| `nota.events.on(name, fn)`             | `notes:read`  | Listens; returns the function that stops. See [Events](#events).          |
| `nota.statusBar.set({ id, text, tooltip?, command? })` | none | An item in the status bar at the foot of the note page. `command` is one of the plugin's own commands, run on a click. The same id replaces it. |
| `nota.statusBar.clear(id)`             | none          | Removes an item.                                                          |
| `nota.tree.decorate({ [path]: { badge?, dot?, label? } })` | none | Replaces all of the plugin's decorations of sidebar rows (notes and folders). `{}` clears them. |
| `nota.panels.set({ id, title, blocks, where? })` | none | A panel under the note, below "Linked from". The same id replaces it.     |
| `nota.panels.clear(id)`                | none          | Removes a panel.                                                          |
| `nota.storage.get()`                   | none          | The plugin's stored value (any JSON), `null` until set.                   |
| `nota.storage.set(value)`              | none          | Stores a JSON value of at most 256 KB.                                    |

Every call except `nota.command`, `nota.events.on` and `nota.log` returns a promise. A call that
is not allowed or fails rejects with an `Error` whose `name` is one of the
[error codes](#error-codes).

A note in a result is `{ path, folder, title, tags, properties, created?, updated?, modified }`,
plain JSON in camelCase. Writes go through the same code as the app's own, so they show up in
history and sync; a write to the note open in the editor goes through the editor, after anything
being typed.

Paths are vault paths such as `Projects/Plan.md`. Any path with a part that starts with a dot
(`.nota/…`, `.trash/…`, `a/.hidden/b.md`) is refused, so a plugin can't reach `.nota/` (hooks,
other plugins, the index).

### Editor

`nota.editor` acts on the note open in the editor, in Live and Source mode, through the editor
itself: each `insert` or `replaceSelection` is one change and one undo step (⌘Z takes it back as
a whole, never merged with typing around it), and it is saved the way typing is. In Reading mode,
or with no note open (Settings, a list), the calls reject with `NoEditor`.

### Events

| Event    | Data                                                                                       |
| -------- | ------------------------------------------------------------------------------------------ |
| `change` | `{ paths }`: notes changed (an empty list: anything may have changed).                     |
| `sync`   | `{ state, time, conflicts, error? }`: the sync state changed (desktop with sync on).       |
| `open`   | `{ path }`: the note on screen changed (`null` for none). Once right away.                 |

A plugin gets at most 4 events a second. Events that arrive while it waits are merged (the
`paths` of several changes become one list), so none is lost, and paths with a part starting with
`.` (the vault's `.nota/`) never reach a plugin. Listening needs `notes:read`; without it the
call is refused, logged, and nothing arrives.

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

What a running plugin shows goes away when it stops, and comes back when it starts again.

### Storage

`nota.storage` keeps one JSON value per plugin in `.nota/plugins/<id>/data.json` (at most
256 KB), read and written by Nota's core: the desktop app writes the file, the web app goes
through the server (`GET`/`PUT …/plugins/{id}/data`, [api.md](api.md)). It syncs with the vault
like any file and is the one file not in the plugin's hash, so writing it doesn't turn the plugin
off. A plugin can't reach any other file in `.nota/`.

### Log

Each plugin has a log on each device, shown in Settings › Plugins › Log and through ⌘K "Plugins:
Show log…". It gets:

- `nota.log.info`, `warn` and `error`, and `console.log`, `info`, `debug` (as info), `warn` and
  `error` in the plugin's code. Strings are logged as they are; anything else as JSON, with
  `[Circular]` for a cycle, at most 2000 characters per argument. An `Error` logs its stack.
- What the app logs for the plugin: when it started (with the start of its hash), uncaught
  errors and unhandled promise rejections with the plugin's stack, a command that threw, every
  call the app refused (`notes.save: PermissionDenied: …`), and why the plugin stopped (`Stopped:
  did not answer within 10 s`, `Stopped: reloaded`).

The log keeps the last 200 lines per plugin, each at most 2 KB, in memory only: it is never
synced or written to the vault, and it is empty after a restart. At most 50 lines a second per
plugin are kept; the rest are counted, and one line says how many were dropped.

## Limits

- A call or a command that gets no answer for 10 s (not counting time the user spends in a pick
  or input) stops the plugin. So does an uncaught error, a command that throws, a crash, or a
  message the app doesn't understand. The app shows a toast naming the plugin, lists the error in
  Settings › Plugins and logs it; other plugins keep running, and the next command starts it
  again.
- At most 200 calls a second per plugin (more reject with `RateLimited`), 1 MB per message, and
  1000 items in a pick.
- At most 4 events a second per plugin; 3 status bar items, 3 panels and 256 KB of storage.
- The log: 200 lines, 2 KB a line, 50 lines a second.

### Heartbeat and measurements

Measured on each device, in memory only (memory is not measured; see
[plugin-security.md](plugin-security.md#memory)). Each warning is shown in Settings › Plugins and
logged once at level `warn` when it starts; only the heartbeat stops a plugin.

| What                      | Limit                                                                          | Then                                |
| ------------------------- | ------------------------------------------------------------------------------ | ----------------------------------- |
| Heartbeat                 | A ping every 5 s while the window is visible; no answer within 3 s             | "Busy"                              |
| Heartbeat                 | A ping still unanswered after 15 s                                             | Stopped                             |
| Start (sandbox to ready)  | Over 500 ms                                                                    | "Slow to start"                     |
| Commands                  | p95 of the last 20 over 2 s (time in a pick or input step not counted)         | "Commands are slow"                 |
| API calls                 | More than 600 in the last minute, over a full minute                           | "Very busy"                         |
| Main-thread time showing status items, decorations and panels | More than 3 times over 16 ms, or over 50 ms in total, within 10 s | "Slows down the app" |

The numbers are `HEARTBEAT` in `packages/app/src/plugins/heartbeat.ts` and `PERF` in
`packages/app/src/plugins/meter.ts`. The ping is answered by the plugin's runtime, not by your
code; it is not a message your code can see.

## Error codes

The `name` (and `code`) of the `Error` a call rejects with:

| Code               | Meaning                                                                   |
| ------------------ | ------------------------------------------------------------------------- |
| `PermissionDenied` | The manifest doesn't ask for the permission the call needs.               |
| `InvalidArgument`  | An argument is missing, of the wrong type, too long (a pick of more than 1000 items too), or a hidden path. |
| `NotFound`         | No note at that path.                                                     |
| `Conflict`         | The note changed while the plugin was writing it.                        |
| `TooLarge`         | A message, result or stored value over its limit.                         |
| `TooMany`          | Over a count limit: status bar items, panels, decorated paths.            |
| `RateLimited`      | More than 200 calls in a second.                                           |
| `UnknownMethod`    | Not a call of API v1.                                                     |
| `UnknownCommand`   | The app ran a command the code registered no handler for.                 |
| `NoCommand`        | `nota.ui.pick` or `nota.ui.input` outside a running command.              |
| `Cancelled`        | A newer pick or input replaced this one.                                  |
| `NoEditor`         | No note is open in the editor, or it is in Reading mode.                  |
| `Stopped`          | The plugin was stopped while the call was open.                           |
| `Timeout`          | The plugin did not start in time.                                         |
| `Failed`           | Anything else; the message says what.                                     |

## Messages

Between the app and a plugin's Worker (`packages/plugin-api/src/protocol.ts`), over the
`MessagePort` the sandbox hands the Worker:

- plugin → app: `{t: "call", id, m, a}` (an API call), `{t: "reply", id, ok, v | e}` (a
  command's result), `{t: "ready", commands}` (the script ran), `{t: "log", level, text}`;
- app → plugin: `{t: "reply", id, ok, v | e}`, `{t: "run", id, cmd, ctx}`,
  `{t: "event", name, data}`.

The bootstrap that sets up `nota` (`packages/plugin-api/src/bootstrap.ts`) runs before the
plugin's code in the same script; plugins never see these messages.
