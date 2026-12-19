# Views and hooks

Both live in the vault's `.nota/` folder and sync like any other file, so a view or hook added
on one machine works on the others too. Nota's own state in `.nota/` (index, sync state) stays
local.

## Views

A view is a saved query, shown as a virtual folder in the app's sidebar and listed with
`nota ls --view <id>` (the id is the file name):

```yaml
# .nota/views/drafts.yaml
name: Drafts
icon: lucide:pen-line
color: blue
where: { status: draft }
tag: projects
folder: Projects
sort: updated desc
limit: 50
```

Every field except `name` is optional. `icon` and `color` are as for a folder's icon
([cli.md](cli.md#folder-icons)); the app's icon picker writes them too. `where` matches
frontmatter values (case-insensitive, list items included); `tag` includes nested tags.
`nota views` lists them.

`expand: folder` makes the view's folder notes unfold in the sidebar. A folder note is a note
named like the folder it is in (`Projects/Garden/Garden.md`, case and Unicode normalisation
ignored): its row gets a chevron that shows the rest of that folder (subfolders and notes) as in
the folder tree, without the note itself. Other notes in the view stay plain rows, and a folder
note alone in its folder has no chevron. It only changes the sidebar: `nota ls --view` lists the
same notes, and `nota views --json` includes the field. `folder` is the only value.

```yaml
# .nota/views/hubs.yaml
name: Hubs
icon: compass
where: { type: hub }
sort: title asc
expand: folder
```

### Boards

`layout: board` shows a view as columns: one per value of the frontmatter key in `group_by`,
the view's notes as cards, in the view's `sort` order within each column.

```yaml
# .nota/views/plans.yaml
name: Plans
where: { type: plan }
sort: updated desc
layout: board            # list (default) | board
group_by: status         # required for a board; any frontmatter key
columns:                 # optional; omitted = the values found, A–Z
  - draft
  - { value: active, label: In progress }
  - done
hidden: [dropped]        # values never shown as a column or a card
card: [parent, progress, tags, updated]   # optional; this is the default
```

- Notes without the key go in a "No status" column, first. `none` is reserved for it:
  `hidden: [none]` hides that column, and `none` cannot be a column of its own.
- With `columns` set, values outside the list (and not hidden) go in a trailing "Other" column
  that only shows when it has cards. Values match case-insensitively, like `where`.
- A key that holds a list (`group_by: tags`) gives a read-only board: a note shows in the
  column of its first value that has one, and cards cannot be moved.
- `card` items: `parent` (the nearest folder note above the note), `progress` (checkbox
  count), `tags`, `updated`, `created`, or any other property key (shown as `key: value`).
- A board without `group_by`, an unknown `layout`, a column listed twice or an empty item fails
  the load with the file and key named.

In the app, dragging a card to another column (or ⌘K "Move to column…" on an open note)
writes `<group_by>: <value>` into the note, or removes the key for No status; only that
line changes (and `updated`). The `+` on a column makes a note with the view's `where`
values, the column's value and the view's `tag`. ⌘K "New board…" writes a new view file,
and "Show as board" / "Show as list" edit the open view's `layout` line, keeping the rest
of the file and its comments. On a phone the columns scroll sideways and snap, and each card
has a "Move to…" menu instead of drag.

From a terminal or an agent, `nota board plans` prints the columns with their notes (`--json`:
the same grouping, each note with `tasks` and `parent`), and `nota set <note> status=done`
moves a card. `nota ls --view plans --json` and the MCP `list_notes` carry `tasks` and
`parent` as well; `list_views` carries the board keys.

### Unknown keys

A key Nota does not know is ignored, with a warning (`nota views` and `nota ls --view` print it
on stderr, `--json` and the app list it under `warnings`), so a view file written for a newer
version still loads. Versions before boards rejected the whole views folder instead: add board
keys to a synced vault only once every device runs a version that knows them.

## Hooks

Scripts in `.nota/hooks.toml` run when notes change, like git hooks. They get the event as JSON
on stdin (`event`, `vault`, `path`, `title`, `tags`, `frontmatter`, `body`) and `$NOTA_VAULT`,
`$NOTA_EVENT`, `$NOTA_NOTE`, `$NOTA_HOOK`, and run with the vault as working directory
(`sh -c`).

```toml
# File #work notes from the inbox into Work/ and tag them.
[[hook]]
name = "sort"
event = "inbox.added" # note.created note.saved note.moved note.deleted inbox.added sync.completed
mode = "transform" # "after" (default): async, never blocks
run = "sh scripts/sort.sh"
timeout = "2s" # default 2s for transform, 30s for after
match = { folder = "Inbox", tag = "work" }

# Log every save.
[[hook]]
event = "note.saved"
run = "cat >> .nota/saved.jsonl; echo >> .nota/saved.jsonl"
```

`scripts/sort.sh` prints a patch; empty output means no change:

```sh
#!/bin/sh
echo '{"folder": "Work", "tags": {"add": ["sorted"]}, "set": {"status": "todo"}}'
```

Transform hooks run only on `note.created` and `inbox.added`. Their patch (`set`, `unset`,
`tags.add`/`tags.remove`, `folder`) goes through the normal write path, so events fire and
`updated` is set, but a hook's own change never triggers it again. A hook that fails, times out
or prints something that is not a patch is logged and leaves the note unchanged.

`nota hooks list` shows the hooks; `nota hooks test inbox.added Inbox/x` runs them on a note
without applying anything. Hooks run in the CLI, `nota mcp` and the desktop app. Transform hooks
do not run on notes that arrive through sync (they ran on the device that made them); hooks on
`sync.completed` run after every sync pass. The server can run them too, see
`NOTA_SERVER_HOOKS` in [deploy.md](deploy.md).
