# Markdown in Nota

Notes are plain Markdown files. Nota reads [GitHub Flavored Markdown](https://github.github.com/gfm/),
GitHub's alerts and footnotes, and the parts of Obsidian's syntax listed below, so a vault reads the
same in Nota, on GitHub and in Obsidian.

In Live mode the markers (`**`, `[[ ]]`, `> ` …) hide except on the line you're editing. Reading
mode hides them all, and Source shows the file as it is.

## GitHub Flavored Markdown

| Write | Shows |
|---|---|
| `# Heading`, or a line of `===` / `---` under text | A heading |
| `**bold**`, `*italic*`, `~~struck~~`, `` `code` `` | Formatting |
| `[text](https://…)`, `<https://…>`, `www.…` | A web link |
| `[text][label]` with `[label]: https://…` below | A web link (the definition is a quiet line) |
| `[text](Other.md)`, `[text](../Folder/Other.md#Heading)` | A link to a note, and a heading in it |
| `[text](#heading)` | A heading in this note (its text, or GitHub's `#my-heading`) |
| `- item`, `1. item`, `- [ ] task`, `- [x] done` | Lists and tasks |
| `> quote`, `> > nested` | Quotes, with a border per level |
| A table with a `\| --- \|` row | A table (its source while the cursor is in it) |
| ```` ```ts ```` … ```` ``` ```` | Code, coloured in its language |
| `[^1]` with `[^1]: text` below | A numbered footnote; click to jump to it and back |
| `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]` | A callout |
| `\*`, `&copy;`, `&rarr;`, `&#8594;` | The character itself |
| `<kbd>`, `<sup>`, `<sub>`, `<mark>`, `<u>`, `<s>`, `<b>`, `<i>`, `<small>`, `<br>` | Formatting. No other HTML is rendered |

## Obsidian

| Write | Shows |
|---|---|
| `[[Note]]`, `[[Note\|text]]`, `[[Folder/Note]]` | A link to a note |
| `[[Note#Heading]]`, `[[#Heading]]` | A heading in that note, or in this one |
| `text ^id`, `[[Note#^id]]`, `[[#^id]]` | A block id (hidden), and links to that block |
| `#tag`, `#area/sub` | A tag |
| `> [!info] Title` (and `tip`, `warning`, `bug` …) | A callout. Obsidian's types map onto GitHub's five colours |
| `==highlight==` | Highlighted text |
| `%%comment%%`, or `%%` lines around a block | Hidden in Reading mode, faint while writing |
| `^[inline footnote]` | A numbered footnote, its text shown on hover or tap |
| `- [/]`, `[-]`, `[>]`, `[<]`, `[!]`, `[?]`, `[*]` | Tasks in progress, cancelled, forwarded, scheduled, important, a question, starred |

## Images, files and embedded notes

| Write | Shows |
|---|---|
| `![alt](../Attachments/skiss.png)`, `![alt\|300](skiss.png)` | The image, 300 px wide; the path is relative to the note |
| `![[skiss.png]]`, `![[skiss.png\|300]]` | The image, found by name as Obsidian does: the note's folder, `Attachments/`, then anywhere |
| `[Contract.pdf](../Attachments/Contract.pdf)`, `![[Contract.pdf]]`, `![](Contract.pdf)` | A file chip: a type icon, the name and the size. A click opens it (desktop) or downloads it (web) |
| `![[Note]]`, `![[Note#Heading]]`, `![[Note#^id]]` | The note, or that section or block, read-only. An embed in an embedded note is a link |

Pasting, dropping or attaching a file (⌘K "Attach file…", or "Attach file…" in the note's "…" menu
on a phone) saves it in **`Attachments/`** at the vault root (or an existing `attachments/`) under
its own name (`Contract 2.pdf` when that is taken; a nameless paste becomes
`Pasted image 20261125143012.png` or `Pasted file 20261125143012.pdf`). An image goes in as
`![](../Attachments/Pasted%20image%2020261125143012.png)`, any other file as a link,
`[Contract.pdf](../Attachments/Contract.pdf)`, which GitHub, Obsidian and any Markdown reader open
too. Files sync like notes, up to 100 MB each; one over 10 MB saves with a warning that it takes
long to sync. From the command line: `nota attach <file> [--note <note>]`; for agents, the MCP
tool `attach_file`.

A file chip opens the file in its app on the desktop. Apps and scripts (`.app`, `.exe`,
`.command`, `.sh`, `.bat`, `.ps1`, `.jar`, `.msi`, `.dmg`, `.pkg` and the like, or anything with
the executable bit) are never opened from a note, since a vault syncs between devices: Nota shows
them in their folder instead. ⌘K "Show attachment in folder" does that for the file under the
cursor. On the web a chip downloads the file under its own name; the server sends every file but
an image as a download, so none opens on its origin. While the line is being edited (Live), the
link's source shows; Source mode always shows it. A missing file shows "File not found".

The sidebar lists the folder as **Attachments**, outside the folder tree (as long as it holds no
notes), and it opens a page of its files: a thumbnail (or the file type), the size and the notes
that embed or link to each one, so the ones no note uses are easy to find. A file's details have
Open (desktop) or Download (web), and Copy link. It's also in ⌘K as "Open attachments".

Nota shows png, jpg, gif, webp, avif, svg and bmp files from the vault. Images from the web
(`![](https://…)`) are never loaded: they show as links. Previews of files outside the vault show
no images.

## Not yet

Maths and Mermaid diagrams show as code.
