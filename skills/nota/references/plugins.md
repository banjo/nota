# UI plugins

A UI plugin is a folder in the vault's `.nota/plugins/<id>/` with a `manifest.json` and one
JavaScript file (`main`). It adds ⌘K commands to the desktop and web app that can read and
change notes through a small API, and can show a status bar item, badges in the sidebar and
panels under notes. In the Nota repository the guide is `docs/plugins.md`, the API reference
`docs/plugin-api.md` and the security model `docs/plugin-security.md`; working examples are
`examples/plugins/daily-note` (a command with a pick step), `examples/plugins/word-count`
(status bar, badges, panel, events, storage) and `examples/plugins/recipes` (every recipe of the
guide).

## What to know before writing one for the user

- The plugin syncs with the vault, but it does **not run** anywhere until the user enables it
  on that device (⌘K shows "<title> · Enable <plugin>…", or Settings › Plugins). Editing any of
  its files turns it off again until it is re-enabled. You can't enable it for them: say so.
- Plugins run only in the app's main window. Not in the CLI, MCP, the server or Quick Capture.
  For automation on note events use hooks instead ([views-and-hooks.md](views-and-hooks.md)).
- Start a new plugin with `nota plugins new <id> [--title "…"] [--permissions notes:read,…]`
  (exit 5 if the id is taken): manifest, a hello command, `nota-plugin.d.ts` and a
  `jsconfig.json` so editors type-check `main.js`. Every file in the folder is in the hash.
- `nota plugins --json` lists the vault's plugins with their permissions, commands, hash and
  any error. Check it after writing a manifest: an unknown key, permission or icon, or a `main`
  outside the folder, makes the plugin broken.

## Manifest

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
    "commands": [{ "id": "today", "title": "Daily note", "group": "Notes", "icon": "calendar" }]
  }
}
```

- `permissions`: `notes:read` (list, search, get, tags, editor selection, events),
  `notes:write` (create, save, setProperties, move, editor insert/replace), `network` (https
  connections only). Ask only for what the plugin uses.
- `"activation": "startup"` starts the plugin when the app is idle, so its status bar item,
  badges and panels show without running a command. Without it the plugin starts on its first
  command. Either way only once the user enabled it on that device.
- Command `icon` is one of: archive, bookmark, calendar, check, clipboard, clock, file-plus,
  file-text, flag, folder, hash, heart, inbox, lightbulb, link, list, pen-line, puzzle, search,
  sparkles, star, sun, tag, wand. Commands can't have keyboard shortcuts.
- Folder ≤ 5 MB, `main` ≤ 2 MB, no symlinks. The id is the folder name.

## main.js

Plain JavaScript in a sandboxed Worker: the global `nota`, no DOM, no `import`, no `eval`, no
network unless the manifest asks for `network`. Register a handler for every command in the manifest:

```js
nota.command("today", async ({ notePath }) => {
  const choice = await nota.ui.pick({
    placeholder: "Template",
    items: [{ value: "a", label: "A" }],
  });
  if (choice === null) return; // Esc
  const note = await nota.notes.create({ title: "Today", folder: "Journal", body: "…" });
  await nota.ui.open(note.path);
});
```

API: `nota.notes.list(query?)`, `search(q, query?)`, `get(path)`, `tags()`, `create(input)`,
`save(path, body)`, `setProperties(path, { set, unset, tags: { add, remove } })`,
`move(path, folder)`; `nota.ui.pick({ items, placeholder })`, `input({ placeholder, value })`,
`toast(text)`, `open(path)`. There is no delete. Paths with a part starting with `.` are
refused. A call without the permission rejects with an error named `PermissionDenied`.

More of the API (details and limits in `docs/plugin-api.md`):

- `nota.editor.selection()`, `insert(text)`, `replaceSelection(text)`: the note open in the
  editor, one undo step each; `NoEditor` outside a note or in Reading mode.
- `nota.events.on("change" | "sync" | "open", fn)`: needs `notes:read`, at most 4 a second.
- `nota.statusBar.set({ id, text, tooltip?, command? })` / `clear(id)`: ≤ 3 items, text ≤ 40,
  `command` is one of the plugin's own commands. Hidden on phones.
- `nota.tree.decorate({ [path]: { badge?, dot?, label? } })`: replaces all its decorations;
  `dot` is a token (`ink`, `success`, `warning`, `danger`, `faint`, `icon-<colour>`).
- `nota.panels.set({ id, title, blocks, where? })` / `clear(id)`: ≤ 3 panels under the note;
  blocks `markdown` (no HTML; `[[Note]]` links open notes), `list` (`{ text, path?, badge? }`),
  `empty`.
- `nota.storage.get()` / `set(json)`: `.nota/plugins/<id>/data.json`, ≤ 256 KB, syncs, not part
  of the hash.

- `nota.log.info|warn|error(...args)`, and `console.*`: the plugin's log on that device
  (Settings › Plugins › Log, ⌘K "Plugins: Show log…"), with uncaught errors, refused calls and
  why it stopped. In memory only, 200 lines. Ask the user to read it when a command does nothing.

A command that throws, or a call that gets no answer for 10 s, stops the plugin with a toast;
it starts again on its next command (or with "Plugins: Reload").
