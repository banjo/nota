# Agents (MCP)

AI is not built into Nota. Agents work with your notes through the CLI or MCP, on the same
files you edit.

## Skill

[`skills/nota`](../skills/nota/SKILL.md) is an agent skill that teaches an agent to use Nota:
the CLI or the MCP tools (whichever it has), Markdown and images, find and replace, pinning,
export and import, settings, views, hooks, themes, sync, sharing and the server. Install
it into Claude Code, OpenCode, Codex, Cursor and others with:

```sh
npx skills add banjo/nota
```

An agent without the skill can read the same guide from the binary: `nota guide` prints it,
`nota guide <topic>` prints one of its references, `nota guide --list` lists them. The MCP
server sends the working rules as its `instructions` when a client connects, and tool errors
end with a `hint:` line when the next step is known.

An agent on the CLI edits notes the way the MCP tools do: `nota append` (like
`append_to_note`), `nota edit --body - --expected-hash <hash>` (like `update_note`, with the
`hash` from `nota cat --json`). Both stamp `updated` and run hooks, which a raw file write
does not.

## Usage log

To see how agents actually use Nota, every CLI command and MCP tool call appends one JSON line to
a local log, `$XDG_STATE_HOME/nota/usage.jsonl` (default `~/.local/state/nota/usage.jsonl` on
every OS). It never leaves the machine and is never inside a vault, so it never syncs.

By default a line holds metadata only: the command or tool, flag names, exit code or error kind,
duration, result count, the agent, a session, the `intent` and a short hash of the vault path.
No queries, note paths, titles or content. `NOTA_USAGE=full` also records argument values (for
debugging a session); `NOTA_USAGE=off`, or `usage = false` in `~/.config/nota/config.toml`,
turns the log off. It rotates at 10 MB and keeps one old file.

The agent comes from `NOTA_AGENT`, else the MCP client's name, else the variables agents set for
the commands they run (`CLAUDECODE`, `CODEX_THREAD_ID`/`CODEX_SANDBOX`/`CODEX_CI`,
`CURSOR_AGENT`, `OPENCODE`, then `AI_AGENT`), else `human` on a terminal and `unknown` otherwise.
CLI calls are grouped into sessions by `NOTA_SESSION`, the agent's own session id, or agent and
vault with a 30-minute idle gap.

```sh
nota usage                # summary of the last 7 days (--since 24h, --json)
nota usage tail           # follow new lines
nota usage path           # where the log is
nota usage clear          # delete it
```

The summary lists calls per surface and agent, each command's errors and durations, searches
with no results, how many calls carried an intent, the latest feedback, and patterns that point
at a problem: `--help` or a usage error followed by an error, the same command three times in a
row, a retry after an ambiguous note reference, and a CLI session that read a note but made no
Nota write (likely a raw file edit).

Agents leave feedback with `send_feedback` or `nota feedback "…" --tool <t> --kind
bug|missing|confusing|other`. It goes to the same log; nothing is sent anywhere.

## Over stdio

`nota mcp` is a Model Context Protocol server on stdio. Add it to your MCP client:

```json
{
  "mcpServers": {
    "nota": { "command": "nota", "args": ["mcp"] }
  }
}
```

With Claude Code: `claude mcp add nota -- nota mcp`. Add `"--vault", "/path/to/vault"` to the
args to pick a vault other than the default.

## Tools and resources

| Tool | What it does |
| --- | --- |
| `search_notes` | full-text search, with snippets |
| `read_note` | a note, its frontmatter, links and hash |
| `list_notes` | a folder, a tag, a `where` clause, `pinned` or a view |
| `create_note` | a new note, in the inbox by default |
| `append_to_note` | adds text to the end of a note |
| `attach_file` | saves a file (base64, up to 100 MB) to `Attachments/`; with `note`, links it at the end of that note |
| `update_note` | replaces a body; pass `expected_hash` from `read_note` to avoid overwriting newer edits |
| `update_frontmatter` | properties and tags, line by line |
| `replace_in_notes` | find and replace across note bodies; lists the matches unless `dry_run` is `false` |
| `move_note` | files a note into a folder and rewrites the links that would break |
| `create_folder` | an empty folder (`a/b` makes both); fails if it exists |
| `list_folders` | every folder, empty ones too, with note counts |
| `set_folder_icon` | a folder's icon and colour in the sidebar |
| `search_icons` | icons by name, for `set_folder_icon` |
| `list_tags` | every tag with its count |
| `list_views` | the saved views in `.nota/views` |
| `get_backlinks` | the notes that link to a note |
| `list_trash` | the deleted notes in `.trash/`, with where each came from and when |
| `restore_note` | puts a deleted note back where it was, or into another folder |
| `send_feedback` | writes the agent's feedback (`message`, `tool?`, `kind?`) to the usage log |

Every tool takes an optional `intent`: one sentence on what the agent is trying to achieve for
you. It changes nothing and is only written to the usage log.

Results are structured JSON; failures come back as tool errors. Each note is also a resource at
`nota://note/<path>` (percent-encode non-ASCII names, e.g. `nota://note/M%C3%B6ten/Plan.md`).

## Over HTTP

The sync server (`nota serve`, see [deploy.md](deploy.md)) offers the same tools at `/mcp`
(Streamable HTTP, stateless), on the server's copy of a synced vault. Authenticate with a device
token; pick the vault with `?vault=name` or the `Nota-Vault` header (default: your first vault).
Writes become versions of that token's device and sync to every machine:

```sh
claude mcp add --transport http nota https://nota.example.com/mcp \
  --header "Authorization: Bearer <device token>"
```
