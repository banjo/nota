// Daily note: pick a template from Templates/, then create today's note
// in Journal/ and open it. Runs in Nota's plugin sandbox, where `nota` is
// the plugin API (docs/plugins.md). Plain JavaScript, no build step.

const pad = (n) => String(n).padStart(2, "0");

nota.command("today", async () => {
  const now = new Date();
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const path = `Journal/${day}.md`;

  // Today's note exists already: open it.
  const journal = await nota.notes.list({ folder: "Journal" });
  if (journal.some((n) => n.path === path)) {
    await nota.ui.open(path);
    return;
  }

  // Templates are the notes in Templates/; {{date}} becomes today's date.
  let body = "";
  const templates = await nota.notes.list({ folder: "Templates", sort: "title" });
  if (templates.length) {
    const choice = await nota.ui.pick({
      placeholder: "Template for today's note",
      items: [
        ...templates.map((t) => ({ value: t.path, label: t.title })),
        { value: "", label: "Blank note" },
      ],
    });
    if (choice === null) return; // Esc
    if (choice) {
      const t = await nota.notes.get(choice);
      // The template's own title line gives way to today's.
      body = t.body.replace(/^# .*\n?/, "").replaceAll("{{date}}", day);
    }
  }

  const note = await nota.notes.create({ title: day, folder: "Journal", body });
  await nota.ui.open(note.path);
  await nota.ui.toast(`Created ${note.path}`);
});
