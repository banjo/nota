# Plugins

A plugin is a folder in your vault, in `.nota/plugins/`. It can add colour themes
([themes.md](themes.md)) and run its own JavaScript, in a sandbox, to:

- add commands to ⌘K, with a list to pick from or a text field;
- read, create and change notes, and type into the note you have open;
- show an item in the status bar, badges in the sidebar, and panels under notes;
- keep its own settings, and call https APIs if you allow it.

A plugin can't delete notes, can't reach `.nota/`, and runs only on the devices where you
enable it. This page shows you how to write one. The full API is in
[plugin-api.md](plugin-api.md), and how the sandbox keeps plugins in is in
[plugin-security.md](plugin-security.md).

## Your first plugin in 5 minutes

You need Nota and its CLI, `nota` (the desktop app on macOS installs both).

```sh
cd ~/Notes            # your vault
nota plugins new hello
```

This makes `.nota/plugins/hello/` with four files:

| File               | What it is                                                         |
| ------------------ | ------------------------------------------------------------------ |
| `manifest.json`    | The plugin's name, its permissions and its one command, "Hello".   |
| `main.js`          | The code. The "Hello" command asks for a name and shows a toast.   |
| `nota-plugin.d.ts` | The types of the plugin API, so your editor knows `nota`.          |
| `jsconfig.json`    | Tells your editor to check `main.js` against those types.          |

Now try it:

1. Open Nota and press ⌘K (Ctrl+K on Linux and Windows).
2. Type "Hello" and press Enter. Nota asks you to enable the plugin and shows what it may do.
   Choose **Enable**.
3. Type a name and press Enter. A toast says hello.

Open `main.js` in your editor (VS Code, Zed, anything with TypeScript support). Hover over `nota`
to see the API, and a typo such as `nota.ui.tost` is underlined. There is no build step.

`nota plugins new` takes a title and permissions too:

```sh
nota plugins new daily-links --title "Daily links" --permissions notes:read,notes:write
```

### Or by hand

A plugin is just a folder with a manifest and a script. Make `.nota/plugins/hello/` in your vault
and put two files in it.

`manifest.json`:

```json
{
  "name": "Hello",
  "version": "0.1.0",
  "description": "My first Nota plugin.",
  "apiVersion": 1,
  "main": "main.js",
  "permissions": [],
  "contributes": {
    "commands": [{ "id": "hello", "title": "Hello", "icon": "sparkles" }]
  }
}
```

`main.js`:

```js
// .nota/plugins/hello/main.js
nota.command("hello", async ({ notePath }) => {
  // Turns ⌘K into a text field; null when you press Esc.
  const name = await nota.ui.input({ placeholder: "Your name" });
  if (name === null) return;

  // Shows in Settings › Plugins › Log (and console.log does too).
  nota.log.info("hello ran", { name, notePath });

  await nota.ui.toast(`Hello, ${name || "there"}!`);
});
```

Each command in the manifest needs a handler: `nota.command(id, run)`, called when the script
first runs. `run` gets `{ notePath }`, the note on screen, if any.

For types in your editor, download
[nota-plugin.d.ts](https://nota.banjoanton.com/plugins/nota-plugin.d.ts) into the folder and add
a `jsconfig.json`:

```json
{
  "compilerOptions": {
    "checkJs": true,
    "strict": true,
    "noImplicitAny": false,
    "target": "ES2022",
    "lib": ["ES2022", "WebWorker"],
    "types": [],
    "noEmit": true
  },
  "include": ["*.js", "nota-plugin.d.ts"]
}
```

## Enabling a plugin

A plugin with code is **off** on every device until you enable it there. Its commands are in ⌘K
as "<title> · Enable <plugin>…". Running one opens a dialog with the plugin's name, author,
version, what it may do, and a short hash of its files. Choose Enable and the command runs.

You can also enable it in **Settings › Plugins**, which lists every plugin with its state.

**On your other devices:** plugins live in the vault, so they sync like your notes. They arrive
**off** on each device, desktop and web. Enable them there the same way. This is on purpose: a
plugin that someone changed on another device never runs on this one until you say so.

## Editing and Reload

After you change `main.js`:

1. Run **Plugins: Reload** in ⌘K.
2. Run your command again. Nota says the plugin changed since you enabled it; choose Enable.

Why again? Enabling pins a hash of **every** file in the plugin's folder. Any change, also to
`manifest.json`, `nota-plugin.d.ts` or `jsconfig.json`, turns the plugin off until you enable it
once more. Settings › Plugins says "Changed since you enabled it", with Review… and Enable. Only
`data.json`, where the plugin keeps its settings, is not part of the hash.

## Seeing logs and errors

Each plugin has a log on each device. Open it with ⌘K **Plugins: Show log…**, or in Settings ›
Plugins with **Log** under the plugin. It shows the time, the level and the text, and has Copy and
Clear. A red number beside the plugin's name counts the errors in it.

What lands in the log:

- what you write with `nota.log.info(…)`, `nota.log.warn(…)` and `nota.log.error(…)`;
- `console.log`, `console.warn` and the rest, from your code;
- errors your code doesn't catch, with their stack, and commands that throw;
- calls Nota refused, for example `notes.save: PermissionDenied: …` when the manifest lacks
  `notes:write`;
- when the plugin started, and why it stopped.

Strings are logged as they are. Objects are logged as JSON, so `{ name, notePath }` in the
example above shows as `hello ran {"name":"Ada","notePath":"Inbox/Idea.md"}`.

The log keeps the last 200 lines, in memory only. It is not synced and is gone after a restart.

## Keep your plugin light

A plugin runs in its own Worker, so a slow plugin never freezes the editor, but it can still burn
a CPU core, drain a laptop's battery or make the sidebar lag. Nota keeps an eye on every running
plugin and says so in Settings › Plugins, in the warning colour under the plugin's name. Each
warning also goes to the plugin's log once, when it starts.

What Nota measures, on each device and in memory only:

- **Start**: from making the sandbox to the plugin being ready, and how much of that your
  top-level code took. Over 500 ms: **Slow to start (1.2 s)**.
- **Commands**: how long the last one took, and the 95th percentile of the last 20. Time the user
  spends in a pick or an input step doesn't count. A p95 over 2 s: **Commands take 3.1 s**.
- **Calls**: API calls in the last minute. More than 600 over a full minute: **Very busy**.
- **The app's own work**: the time Nota spends on its main thread showing your status bar items,
  decorations and panels. More than 3 updates over 16 ms (one frame) in 10 s, or over 50 ms in
  total in 10 s: **Slows down the app**.
- **Answering**: every 5 s, while the window is visible, Nota pings each running plugin, and the
  plugin's runtime answers by itself. A plugin that can't answer within 3 s is stuck in its own
  code, a long loop in an event listener or a `setInterval` for example: **Busy**. Busy for 15 s
  without answering, it is **stopped**: its status bar items, decorations and panels go, the
  badge says **Stopped**, and the log says "busy for 15 s without answering (stuck in a loop?)".
  Reload starts it again. A hidden window or a sleeping laptop is never pinged, so it never
  counts.

Log open, Settings › Plugins shows the numbers in one line, for example "Started in 84 ms · last
command 120 ms · 12 calls/min", and above the list how long the plugins that start with the app
took.

Memory is not measured: browsers only report it per page with cross-origin isolation, and WebKit
not at all. A plugin that runs out of memory crashes its Worker, which is logged and stops the
plugin like any other crash.

Tips:

- **Debounce.** `change` and `open` can come several times a second while the user types or
  syncs. Wait until they stop for a moment (a `setTimeout` you reset on every event) before you
  read notes or redraw.
- **Don't poll with `setInterval`.** Listen for `change`, `open` and `sync` instead; they arrive
  when something happened, and cost nothing when nothing did.
- **Decorate in batches.** `nota.tree.decorate` replaces all your decorations in one call: build
  the whole map, then call it once, not once per note. The same for panels: one `panels.set`
  with every block.
- **Do the heavy work once.** Read what you need at start or on the first command and keep it,
  rather than calling `notes.list` or `notes.search` on every event.
- **Keep your top level short.** Register commands and listeners there; do the rest when a
  command runs or the first event comes.

## Install an example

The repository has three examples in
[examples/plugins](https://github.com/banjo/nota/tree/main/examples/plugins):

- [daily-note](../examples/plugins/daily-note): pick a template from `Templates/`, create today's
  note in `Journal/` and open it.
- [word-count](../examples/plugins/word-count): the open note's word count in the status bar, open
  todos as badges in the sidebar and in a panel, and a setting in its storage.
- [recipes](../examples/plugins/recipes): every recipe below, in one plugin.

To install one, copy its folder into your vault's `.nota/plugins/`:

```sh
git clone --depth 1 https://github.com/banjo/nota /tmp/nota && cp -R /tmp/nota/examples/plugins/word-count ~/Notes/.nota/plugins/
```

Then enable it as above.

## Recipes

Each recipe is a piece of [examples/plugins/recipes](../examples/plugins/recipes/main.js), which
the tests run. A command needs an entry in the manifest's `contributes.commands` with the same
`id`.

### A command with a pick

Needs `notes:read`. `nota.ui.pick` turns ⌘K into a list and gives back the chosen `value`, or
`null` on Esc.

```js
nota.command("open-tagged", async () => {
  const tags = await nota.notes.tags();
  const tag = await nota.ui.pick({
    placeholder: "Open the newest note with the tag…",
    items: tags.map((t) => ({ value: t.tag, label: `#${t.tag}`, detail: `${t.count} notes` })),
  });
  if (tag === null) return; // Esc
  const [newest] = await nota.notes.list({ tag, sort: "modified desc", limit: 1 });
  if (newest) await nota.ui.open(newest.path);
});
```

### Writing to the open note

Needs `notes:write`. The edit is one undo step and saves itself, like typing. With no note open,
or in Reading mode, the call fails with `NoEditor`.

```js
nota.command("insert-date", async () => {
  const today = new Date().toISOString().slice(0, 10);
  try {
    await nota.editor.replaceSelection(today);
  } catch (err) {
    // NoEditor: no note is open, or it is in Reading mode.
    nota.log.warn("insert-date:", err);
    await nota.ui.toast("Open a note in Live or Source mode first");
  }
});
```

To change a note that isn't open, use `nota.notes.save(path, body)` or
`nota.notes.setProperties(path, patch)`.

### A status bar item

Needs `notes:read` for the event. Add `"activation": "startup"` to the manifest, so the plugin
starts with the app instead of at its first command.

```js
nota.events.on("open", async ({ path }) => {
  if (!path) return nota.statusBar.clear("tags");
  const note = await nota.notes.get(path);
  const n = note.tags.length;
  await nota.statusBar.set({ id: "tags", text: `${n} tag${n === 1 ? "" : "s"}` });
});
```

Give the item a `command` (one of your plugin's command ids) and a click runs it.

### A panel

A panel shows under the note. This one lists the other notes with the open note's first tag.

```js
nota.events.on("open", async ({ path }) => {
  if (!path) return;
  const note = await nota.notes.get(path);
  const tag = note.tags[0];
  if (!tag) return nota.panels.clear("same-tag");
  const others = (await nota.notes.list({ tag, limit: 20 })).filter((n) => n.path !== path);
  await nota.panels.set({
    id: "same-tag",
    title: `Also tagged #${tag}`,
    blocks: others.length
      ? [{ type: "list", items: others.map((n) => ({ text: n.title, path: n.path })) }]
      : [{ type: "empty", text: "No other notes with this tag." }],
  });
});
```

A block can also be `{ type: "markdown", text }`. Badges in the sidebar work the same way, with
`nota.tree.decorate`; see [word-count](../examples/plugins/word-count/main.js).

### Storing a setting

`nota.storage` keeps one JSON value in the plugin's `data.json`. It syncs with the vault, and
changing it doesn't turn the plugin off.

```js
nota.command("greeting", async () => {
  const saved = /** @type {{ greeting?: string } | null} */ (await nota.storage.get()) ?? {};
  const greeting = await nota.ui.input({
    placeholder: "Greeting",
    value: saved.greeting ?? "Hello",
  });
  if (greeting === null) return;
  await nota.storage.set({ ...saved, greeting });
  await nota.ui.toast(`Saved. ${greeting}!`);
});
```

### Calling an https API

Needs `"network"` in `permissions`. Then `fetch` works for `https:` addresses. It never sends
your cookies, and `http:` stays blocked.

```js
nota.command("zen", async () => {
  const res = await fetch("https://api.github.com/zen");
  if (!res.ok) {
    nota.log.error("GitHub answered", res.status, await res.text());
    return nota.ui.toast(`GitHub answered ${res.status}`);
  }
  await nota.ui.toast(await res.text());
});
```

## Sharing a plugin

A plugin is just a folder. To share it, zip the folder, or put it in a git repository. Whoever
gets it copies the folder into their vault's `.nota/plugins/` and enables it. Leave out
`data.json` unless you want to share your settings too.

TypeScript or several files? Bundle them into one `main` file yourself, for example with
`bun build src/main.ts --outfile main.js`. The plugin can only load that one file.

## Troubleshooting

**"Changed since you enabled it."** A file in the plugin's folder changed: you edited it, or it
synced from another device. Look at Review… if you didn't change it yourself, then Enable.

**"This plugin needs a newer Nota."** The manifest asks for an `apiVersion` this Nota doesn't
have. Update Nota.

**The plugin is broken.** Settings › Plugins says why it did not load, for example an unknown key
in `manifest.json`, an unknown permission or icon, or a `main` that isn't there. `nota plugins`
in a terminal shows the same, and exits with status 1. Fix the file; Nota reads it again at once.

**A command does nothing.** Open its log (⌘K Plugins: Show log…). Common causes:

- the command's `id` in the manifest has no `nota.command("<id>", …)` in `main.js`
  (`UnknownCommand`);
- a call needs a permission the manifest doesn't ask for (`PermissionDenied`);
- the code threw: the log has the stack, and the plugin stopped. The next command starts it again.

**The plugin stopped.** A toast names it, Settings › Plugins says **Stopped**, and the log says
why. A plugin is stopped when a command throws, when a command doesn't answer for 10 seconds, when
it is busy for 15 seconds without answering the app's ping, or when it crashes. See
[Keep your plugin light](#keep-your-plugin-light).

**"Busy", "Slow to start" or "Slows down the app".** Nota measured that the plugin is heavy; the
log says what and how much. See [Keep your plugin light](#keep-your-plugin-light).

**Limits.** At most 200 calls a second, 1 MB per message, 1000 items in a pick, 3 status bar items
and 3 panels per plugin, 256 KB of storage, and 50 log lines a second. All limits are in
[plugin-api.md](plugin-api.md#limits).

## More

- [plugin-api.md](plugin-api.md): the manifest, the hash, every call, events, limits and error
  codes.
- [plugin-security.md](plugin-security.md): the sandbox, and what was checked on which engine.
- [themes.md](themes.md): plugins that add colour themes.
