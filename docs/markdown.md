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
| `[Contract.pdf](../Attachments/Contract.pdf)`, `[[Contract.pdf]]` | A file chip: a type icon, the name and the size. A click opens it (desktop) or downloads it (web) |
| `![](../Attachments/Contract.pdf)`, `![[Contract.pdf]]` | A preview card for the types below; a file chip for any other file (`.docx`, `.zip`, …) |
| `![[Note]]`, `![[Note#Heading]]`, `![[Note#^id]]` | The note, or that section or block, read-only. An embed in an embedded note is a link |

Pasting, dropping or attaching a file (⌘K "Attach file…", or "Attach file…" in the note's "…" menu
on a phone) saves it in **`Attachments/`** at the vault root (or an existing `attachments/`) under
its own name (`Contract 2.pdf` when that is taken; a nameless paste becomes
`Pasted image 20261125143012.png` or `Pasted file 20261125143012.pdf`). An image goes in as
`![](../Attachments/Pasted%20image%2020261125143012.png)`, and so does a file that previews
(`![](../Attachments/Contract.pdf)`); any other file goes in as a link,
`[Brev.docx](../Attachments/Brev.docx)`, which GitHub, Obsidian and any Markdown reader open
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

### Previews

An embedded file of one of these types shows inline in a card
([light](screenshots/previews-light.png), [dark](screenshots/previews-dark.png)). The card's header has the type
icon, the name, the size and a fact about the file (pages, lines, rows, length), a button that
opens (desktop) or downloads (web) the file, and **Show as link**. A plain link stays a chip, whose
**Show preview** button makes it an embed again. Both buttons, and ⌘K "Show file as preview or
link" for the file under the cursor, add or remove the one `!` (`![](a.pdf)` ↔ `[a.pdf](a.pdf)`,
`![[a.pdf]]` ↔ `[[a.pdf]]`) as one step that ⌘Z undoes.

| Type | Extensions | The card shows |
|---|---|---|
| PDF | `pdf` | The pages (drawn by pdf.js) in a frame 520 px high, 360 px on a narrow window, with a page counter |
| Text | `txt log json jsonl yaml yml toml xml ini conf cfg diff patch sql css scss js mjs cjs ts tsx jsx go py rb rs java kt swift c h cpp hpp cs php lua sh zsh fish` | The first 200 lines in the editor's mono font, then "Show N more lines" |
| Table | `csv tsv` | The header and the first 50 rows; quoted fields, `""` and CRLF are read as in RFC 4180, and a CSV whose first line has more `;` than `,` is split on `;` |
| Audio | `mp3 m4a wav ogg flac` | The browser's player |
| Video | `mp4 m4v webm mov` | The browser's player in a 16:9 frame |
| HTML | `html htm` | The page in a sandboxed frame 480 px high, with **Run scripts** and **Full screen** |

Cards load lazily: nothing is read until the card comes near the screen, and pdf.js loads with the
first PDF. A text or table preview reads at most the first 256 KB of the file. Audio and video load
only their metadata until they play, and seek with Range requests. A card has its height before
the file loads, so the text around it stays put. A file that can't be read or parsed (a damaged
PDF, a binary file named `.txt`) shows its chip with "Couldn't preview". Office documents, archives
and HEIC stay chips. The list of types is shared by the app and the server
(`internal/vault/testdata/preview-types.json`).

An HTML page (a prototype, a report) runs in a sandboxed frame with no access to the app, the
vault or its cookies. Its scripts are off until **Run scripts**; that choice is kept on this
device for the file's exact bytes (a SHA-256 hash), so any change to the file turns them off
again. With scripts off the page can still load images, CSS and fonts from the web. Links open in
a new window (the default browser in the desktop app); `#section` links stay in the page. With
scripts on, **Back** and **Forward** step through the page's own steps (`#section` links,
`location.hash`, `history.pushState`). **Start page** reloads the page as it opened. **Full screen** (or ⌘K "Open HTML full screen") opens the page over the window at
`/html/<path>`, and Back or Esc closes it. The page must be one file of at most 5 MB: files next
to it (`./style.css`) aren't loaded. A shared note shows the page too, with its scripts on.

The sidebar lists the folder as **Attachments**, outside the folder tree (as long as it holds no
notes), and it opens a page of its files: a thumbnail (or the file type), the size and the notes
that embed or link to each one, so the ones no note uses are easy to find. A file's details have
Open (desktop) or Download (web), and Copy link. It's also in ⌘K as "Open attachments".

Nota shows png, jpg, gif, webp, avif, svg and bmp files from the vault. Images from the web
(`![](https://…)`) are never loaded: they show as links. Previews of files outside the vault show
no images.

## Not yet

Maths and Mermaid diagrams show as code.
