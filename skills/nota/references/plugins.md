# UI plugins

A UI plugin is a folder in the vault's `.nota/plugins/<id>/` with a `manifest.json` and one
JavaScript file (`main`). It adds ⌘K commands to the desktop and web app that can read and
change notes through a small API. The full reference is `docs/plugins.md` in the Nota repository;
a working example is `examples/plugins/daily-note`.

## What to know before writing one for the user

- The plugin syncs with the vault, but it does **not run** anywhere until the user enables it
  on that device (⌘K shows "<title> · Enable <plugin>…", or Settings › Plugins). Editing any of
  its files turns it off again until it is re-enabled. You can't enable it for them: say so.
- Plugins run only in the app's main window. Not in the CLI, MCP, the server or Quick Capture.
  For automation on note events use hooks instead ([views-and-hooks.md](views-and-hooks.md)).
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

- `permissions`: `notes:read` (list, search, get, tags), `notes:write` (create, save,
  setProperties, move). Ask only for what the plugin uses. `network` grants nothing yet.
- Command `icon` is one of: archive, bookmark, calendar, check, clipboard, clock, file-plus,
  file-text, flag, folder, hash, heart, inbox, lightbulb, link, list, pen-line, puzzle, search,
  sparkles, star, sun, tag, wand. Commands can't have keyboard shortcuts.
- Folder ≤ 5 MB, `main` ≤ 2 MB, no symlinks. The id is the folder name.

## main.js

Plain JavaScript in a sandboxed Worker: the global `nota`, no DOM, no `import`, no `eval`, no
network. Register a handler for every command in the manifest:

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

A command that throws, or a call that gets no answer for 10 s, stops the plugin with a toast;
it starts again on its next command.
