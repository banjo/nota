---
"@nota/desktop": patch
---

UI plugins can do more: edit the open note's text (one undo step), listen for changes, show items in a status bar at the foot of the note page, put badges on notes in the sidebar, add panels under notes, keep their own data in the vault, and, with the `network` permission, connect to https addresses. A plugin can start with the app (`"activation": "startup"`). See docs/plugins.md and the new word-count example. Plugins have a log (`nota.log` and `console.*`, uncaught errors and why a plugin stopped) in Settings › Plugins and ⌘K "Plugins: Show log…". `nota plugins new <id>` makes a plugin to start from, with types for your editor (`nota-plugin.d.ts`). The docs are split into a guide (docs/plugins.md), a reference (docs/plugin-api.md) and the security model (docs/plugin-security.md).
