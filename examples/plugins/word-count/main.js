// Word count and open todos (docs/plugins.md, Phase 2): a word count of
// the open note in the status bar, a badge with the number of open todos
// on each note in the sidebar, and an "Open todos" panel under every
// note. Whether the badges show is kept in the plugin's data.json.

const TODO = /^\s*[-*+] \[ \] (.+)$/gm;
const words = (text) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The note on screen. @type {string | null} */
let current = null;
let settings = { badges: true };
/** Open todos per note path. */
const todos = new Map();

async function showCount() {
  if (!current) return nota.statusBar.clear("words");
  try {
    const n = await nota.notes.get(current);
    const w = words(n.body);
    await nota.statusBar.set({
      id: "words",
      text: `${w.toLocaleString("en")} word${w === 1 ? "" : "s"}`,
      tooltip: "Words in this note",
      command: "count",
    });
  } catch {
    await nota.statusBar.clear("words");
  }
}

async function scan(paths) {
  const list = paths?.length
    ? paths.filter((p) => p.endsWith(".md"))
    : (await nota.notes.list({ limit: 1000 })).map((n) => n.path);
  for (const path of list) {
    try {
      const n = await nota.notes.get(path);
      const open = [...n.body.matchAll(TODO)].map((m) => m[1].trim());
      if (open.length) todos.set(path, { title: n.title, open });
      else todos.delete(path);
    } catch {
      todos.delete(path); // moved or deleted
    }
    await sleep(5); // stay well under the API's 200 calls a second
  }
  await render();
}

async function render() {
  const decorations = {};
  if (settings.badges)
    for (const [path, t] of todos)
      decorations[path] = {
        badge: t.open.length,
        dot: "ink",
        label: `${t.open.length} open todo${t.open.length === 1 ? "" : "s"}`,
      };
  await nota.tree.decorate(decorations);

  const total = [...todos.values()].reduce((s, t) => s + t.open.length, 0);
  const notes = [...todos].sort((a, b) => b[1].open.length - a[1].open.length);
  await nota.panels.set({
    id: "todos",
    title: "Open todos",
    blocks: total
      ? [
          {
            type: "markdown",
            text: `**${total}** open in ${notes.length} note${notes.length === 1 ? "" : "s"}. Tick them off in the note.`,
          },
          {
            type: "list",
            items: notes.slice(0, 50).map(([path, t]) => ({
              text: `${t.title || path}: ${t.open[0]}`,
              path,
              badge: String(t.open.length),
            })),
          },
        ]
      : [{ type: "empty", text: "No open todos." }],
  });
}

nota.command("count", async ({ notePath }) => {
  if (!notePath) return nota.ui.toast("Open a note to count its words");
  const n = await nota.notes.get(notePath);
  const w = words(n.body);
  await nota.ui.toast(
    `${w.toLocaleString("en")} words, ${n.body.length.toLocaleString("en")} characters, about ${Math.max(1, Math.round(w / 230))} min to read`,
  );
});

nota.command("badges", async () => {
  settings = { ...settings, badges: !settings.badges };
  await nota.storage.set(settings);
  await render();
  await nota.ui.toast(settings.badges ? "Todo badges on" : "Todo badges off");
});

nota.events.on("open", ({ path }) => {
  current = path;
  void showCount();
});

nota.events.on("change", ({ paths }) => {
  if (current && (!paths.length || paths.includes(current))) void showCount();
  void scan(paths);
});

void (async () => {
  settings = { ...settings, ...(await nota.storage.get()) };
  await scan();
})();
