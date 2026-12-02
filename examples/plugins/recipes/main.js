// The recipes of docs/plugins.md, one after the other. Every snippet in
// the guide's Recipes section is a piece of this file, and
// packages/app/tests/plugin-e2e-recipes.test.ts runs each of them.

// --- A command with a pick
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

// --- Writing to the open note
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

// --- A status bar item
nota.events.on("open", async ({ path }) => {
  if (!path) return nota.statusBar.clear("tags");
  const note = await nota.notes.get(path);
  const n = note.tags.length;
  await nota.statusBar.set({ id: "tags", text: `${n} tag${n === 1 ? "" : "s"}` });
});

// --- A panel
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

// --- Storing a setting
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

// --- Calling an https API (needs "network")
nota.command("zen", async () => {
  const res = await fetch("https://api.github.com/zen");
  if (!res.ok) {
    nota.log.error("GitHub answered", res.status, await res.text());
    return nota.ui.toast(`GitHub answered ${res.status}`);
  }
  await nota.ui.toast(await res.text());
});
