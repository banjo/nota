import type { NoteInfo } from "@nota/client";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@nota/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@nota/ui/dialog";
import { cn } from "@nota/ui/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Folder, FolderPlus, FolderRoot, Hash, Inbox, Pin, Plus } from "lucide-react";
import {
  type KeyboardEvent,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  addFolder,
  addFolderThenNote,
  createFolderAndMove,
  createNote,
  createNoteIn,
  fileNote,
} from "../actions.ts";
import { noteInRequest } from "../board/newCard.ts";
import { useClient } from "../context.ts";
import { sharesQuery } from "./Share.tsx";
import { rankCommands } from "../lib/commands.ts";
import { confirmMove, saveToVault, useOpened } from "../external.ts";
import {
  choiceLabel,
  fold,
  folderChoices,
  readRecentFolders,
  resolveNewFolder,
} from "../lib/folders.ts";
import { folderLabel, folderOf } from "../lib/notes.ts";
import { cycleScope, highlight, parseScope, SCOPES, type Scope, shortAge } from "../lib/palette.ts";
import { isPinned, pinnedNotes } from "../lib/pinned.ts";
import { label } from "../lib/shortcuts.ts";
import { useList, useSearch, useTags, useTree, useTreeValue } from "../queries.ts";
import {
  type Command as RegisteredCommand,
  type CommandContext,
  useContributions,
} from "../registry.ts";
import { currentPath, type PaletteMode, useUI } from "../state.ts";
import { PluginStep } from "../plugins/PluginStep.tsx";
import { pluginEnterHint, promptValue, usePluginPrompt } from "../plugins/prompt.ts";

// ⌘K (the "Fokus" prototype): search notes, run commands, move notes.
// It opens instantly: keyboard-driven, used all day, so no animation.

/** Debounced search text, so typing never waits on the index. */
function useDebounced(value: string, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** `text` with the words of the query in bold ink. */
function Hit({ text, query }: { text: string; query: string }) {
  return highlight(text, query).map((p, i) =>
    p.hit ? (
      <mark key={i} className="bg-transparent font-semibold text-ink-strong">
        {p.text}
      </mark>
    ) : (
      p.text
    ),
  );
}

// Rows are memoised: a keystroke re-renders the rows whose note, command
// or query changed, not every row in the list.

const NoteItem = memo(function NoteItem({
  note,
  query,
  open,
}: {
  note: NoteInfo;
  query: string;
  open: (path: string) => void;
}) {
  // A full-text hit shows the matching line; a title hit needs none.
  const snippet =
    query && note.snippet && !fold(note.title).includes(fold(query))
      ? note.snippet.replace(/\s+/g, " ").trim()
      : "";
  const age = shortAge(note.modified);
  return (
    <CommandItem
      value={`note:${note.path}`}
      onSelect={() => open(note.path)}
      className={snippet ? "h-auto min-h-9 items-start py-1.5" : undefined}
    >
      <FileText className={cn("size-[15px]", snippet && "mt-[3px]")} strokeWidth={1.75} />
      <span className="min-w-0 flex-1">
        <span className="block truncate">
          <Hit text={note.title} query={query} />
        </span>
        {snippet ? (
          <span className="block truncate text-small text-muted-foreground">
            <Hit text={snippet} query={query} />
          </span>
        ) : null}
      </span>
      <span className="ml-3 flex shrink-0 items-center gap-2 text-small text-faint">
        {isPinned(note) ? <Pin className="size-3 text-ink" strokeWidth={1.75} /> : null}
        <span>{folderLabel(note.folder)}</span>
        {age ? <span className="w-6 text-right">{age}</span> : null}
      </span>
    </CommandItem>
  );
});

const FolderItem = memo(function FolderItem({
  path,
  notes,
  query,
  open,
}: {
  path: string;
  notes: number;
  query: string;
  open: (path: string) => void;
}) {
  return (
    <CommandItem value={`folder:${path}`} onSelect={() => open(path)}>
      <Folder className="size-[15px]" strokeWidth={1.75} />
      <span className="min-w-0 flex-1 truncate">
        <Hit text={folderLabel(path)} query={query} />
      </span>
      <span className="ml-3 shrink-0 text-small text-faint">
        {notes === 1 ? "1 note" : `${notes} notes`}
      </span>
    </CommandItem>
  );
});

const TagItem = memo(function TagItem({
  tag,
  count,
  query,
  open,
}: {
  tag: string;
  count: number;
  query: string;
  open: (tag: string) => void;
}) {
  return (
    <CommandItem value={`tag:${tag}`} onSelect={() => open(tag)}>
      <Hash className="size-[15px]" strokeWidth={1.75} />
      <span className="min-w-0 flex-1 truncate">
        <Hit text={tag} query={query} />
      </span>
      <span className="ml-3 shrink-0 text-small text-faint">
        {count === 1 ? "1 note" : `${count} notes`}
      </span>
    </CommandItem>
  );
});

const CommandRow = memo(function CommandRow({
  command: c,
  ctx,
  query,
  close,
}: {
  command: RegisteredCommand;
  ctx: CommandContext;
  query: string;
  close: () => void;
}) {
  return (
    <CommandItem
      value={`cmd:${c.id}`}
      onSelect={() => {
        close();
        void c.run(ctx);
      }}
    >
      {c.icon ? <c.icon className="size-[15px]" strokeWidth={1.75} /> : null}
      <span className="flex-1 truncate">
        <Hit text={c.title} query={query} />
      </span>
      {c.source ? <span className="ml-3 shrink-0 text-small text-faint">{c.source}</span> : null}
      {c.shortcut ? <CommandShortcut>{label(c.shortcut)}</CommandShortcut> : null}
    </CommandItem>
  );
});

/** The notes with the pinned ones first, otherwise in the same order. */
const pinnedFirst = (notes: NoteInfo[]) => [
  ...notes.filter(isPinned),
  ...notes.filter((n) => !isPinned(n)),
];

const LIST_CLASS = "max-[720px]:max-h-none max-[720px]:min-h-0 max-[720px]:flex-1";

function ScopeChips({
  scope,
  counts,
  onPick,
}: {
  scope: Scope;
  counts: Partial<Record<Scope, number>>;
  onPick: (scope: Scope) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Show"
      className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-divider px-2.5 py-2 [scrollbar-width:none]"
    >
      {SCOPES.map((s) => {
        const on = s.id === scope;
        const n = counts[s.id];
        return (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={-1}
            // Keeps the focus in the field.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(s.id)}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-small outline-none pointer-coarse:py-2",
              on ? "bg-ink-soft text-ink-strong" : "text-muted-foreground hover:bg-hover",
            )}
          >
            {s.label}
            {n === undefined ? null : (
              <span className={cn("text-micro", on ? "text-ink" : "text-faint")}>{n}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const SearchMode = memo(function SearchMode({
  raw,
  chosen,
  pick,
  close,
}: {
  raw: string;
  chosen: Scope;
  pick: (scope: Scope) => void;
  close: () => void;
}) {
  const client = useClient();
  const qc = useQueryClient();
  const tree = useTree();
  const tagList = useTags();
  const recent = useList({ sort: "modified desc", limit: 6 });
  const { scope, query } = parseScope(raw, chosen);
  const debounced = useDebounced(query, 120);
  // Only notes need the index; commands, folders and tags match in memory.
  const search = useSearch(scope === "all" || scope === "note" ? debounced : "");
  const commands = useContributions("command");
  // The share commands read it: whether the note on screen is shared.
  const shares = useQuery(sharesQuery(client)).data;
  const navigate = useUI((s) => s.navigate);
  const route = useUI((s) => s.route);
  const q = fold(query);

  // Stable between keystrokes, so the memoised rows skip re-rendering.
  // Spelled out rather than left to the React Compiler: measured, the rows
  // re-rendered on every keystroke without it. A new one when the shares
  // load, so the share commands' `when` (read from the cache) runs again.
  const ctx = useMemo<CommandContext>(
    () => ({ client, queryClient: qc, route, notePath: currentPath(route), navigate }),
    [client, qc, route, navigate, shares],
  );
  const open = useCallback(
    (path: string) => {
      close();
      navigate({ kind: "note", path });
    },
    [close, navigate],
  );
  const openFolder = useCallback(
    (path: string) => {
      close();
      navigate({ kind: "list", list: { type: "folder", path } });
    },
    [close, navigate],
  );
  const openTag = useCallback(
    (tag: string) => {
      close();
      navigate({ kind: "list", list: { type: "tag", tag } });
    },
    [close, navigate],
  );

  // Titles match instantly from the tree; full text follows from the index.
  // Pinned notes come first: all of them before typing, then the matches.
  const pinned = useMemo(() => pinnedNotes(tree.data?.notes ?? []), [tree.data]);
  const { notes, noteCount } = useMemo(() => {
    if (!q) {
      const isTop = new Set(pinned.map((n) => n.path));
      return {
        notes: (recent.data ?? []).filter((n) => !isTop.has(n.path)),
        noteCount: tree.data?.notes.length,
      };
    }
    const byTitle = pinnedFirst((tree.data?.notes ?? []).filter((n) => fold(n.title).includes(q)));
    const seen = new Set(byTitle.map((n) => n.path));
    const fromIndex = debounced ? (search.data ?? []).filter((n) => !seen.has(n.path)) : [];
    const narrow = scope === "note";
    return {
      notes: pinnedFirst([...byTitle.slice(0, narrow ? 20 : 8), ...fromIndex]).slice(
        0,
        narrow ? 30 : 12,
      ),
      noteCount: byTitle.length + fromIndex.length,
    };
  }, [q, recent.data, tree.data, search.data, debounced, pinned, scope]);

  const cmds = rankCommands(
    commands.filter((c) => !c.when || c.when(ctx)),
    q,
  );
  const folders = useMemo(
    () => (tree.data?.folders ?? []).filter((f) => !q || fold(f.path).includes(q)),
    [tree.data, q],
  );
  const tags = useMemo(
    () => (tagList.data ?? []).filter((t) => !q || fold(t.tag).includes(q)),
    [tagList.data, q],
  );

  const commandGroup = cmds.length ? (
    <CommandGroup heading="Commands">
      {cmds.map((c) => (
        <CommandRow key={c.id} command={c} ctx={ctx} query={query} close={close} />
      ))}
    </CommandGroup>
  ) : null;
  const noteGroups = (
    <>
      {!q && pinned.length ? (
        <CommandGroup heading="Pinned">
          {pinned.map((n) => (
            <NoteItem key={n.path} note={n} query="" open={open} />
          ))}
        </CommandGroup>
      ) : null}
      {notes.length ? (
        <CommandGroup heading={q ? "Notes" : "Recent"}>
          {notes.map((n) => (
            <NoteItem key={n.path} note={n} query={query} open={open} />
          ))}
        </CommandGroup>
      ) : null}
    </>
  );
  // Narrowed to folders or tags with nothing typed, a long list is cut short.
  const cap = scope === "all" ? 3 : 50;
  const folderGroup = folders.length ? (
    <CommandGroup heading="Folders">
      {folders.slice(0, cap).map((f) => (
        <FolderItem key={f.path} path={f.path} notes={f.notes} query={query} open={openFolder} />
      ))}
    </CommandGroup>
  ) : null;
  const tagGroup = tags.length ? (
    <CommandGroup heading="Tags">
      {tags.slice(0, cap).map((t) => (
        <TagItem key={t.tag} tag={t.tag} count={t.count} query={query} open={openTag} />
      ))}
    </CommandGroup>
  ) : null;
  const createGroup = q ? (
    <CommandGroup
      heading={
        notes.length || cmds.length || folders.length || tags.length ? undefined : "Nothing found"
      }
    >
      <CommandItem
        value="create"
        onSelect={() => {
          close();
          const inbox = tree.data?.inbox ?? "Inbox";
          void createNote(client, qc, inbox, query);
        }}
      >
        <Plus className="size-[15px]" strokeWidth={1.75} />
        <span className="flex-1 truncate">Create “{query}”</span>
        <CommandShortcut>↵</CommandShortcut>
      </CommandItem>
    </CommandGroup>
  ) : null;

  const counts: Partial<Record<Scope, number>> = {
    note: noteCount,
    cmd: cmds.length,
    folder: folders.length,
    tag: tags.length,
  };

  // Typing, the matching commands come first: "share" is an action, not
  // a search for notes about sharing.
  return (
    <>
      <ScopeChips scope={scope} counts={counts} onPick={pick} />
      <CommandList className={LIST_CLASS}>
        <CommandEmpty>Nothing found</CommandEmpty>
        {scope === "cmd" ? (
          commandGroup
        ) : scope === "folder" ? (
          folderGroup
        ) : scope === "tag" ? (
          tagGroup
        ) : scope === "note" ? (
          <>
            {noteGroups}
            {createGroup}
          </>
        ) : (
          <>
            {q ? commandGroup : null}
            {noteGroups}
            {q ? null : commandGroup}
            {q ? folderGroup : null}
            {q ? tagGroup : null}
            {createGroup}
          </>
        )}
      </CommandList>
    </>
  );
});

/**
 * Lists folders to file a note in (mode "move"), to make a note in
 * ("noteIn"), or to save an outside file in (`external`).
 */
function FolderMode({
  query,
  path,
  external,
  close,
}: {
  query: string;
  path?: string;
  external?: { id: string; move: boolean };
  close: () => void;
}) {
  const client = useClient();
  const qc = useQueryClient();
  const tree = useTree();
  const suggesters = useContributions("inboxSuggester");
  const inbox = tree.data?.inbox ?? "Inbox";
  const note = path && !external ? tree.data?.notes.find((n) => n.path === path) : undefined;
  // "+" on a board column: a new note for that column (board/newCard.ts).
  const card = !path && !external ? noteInRequest() : null;
  const suggestion = card
    ? { folder: card.folder, reason: card.reason, score: 1 }
    : external
      ? { folder: inbox, reason: "Inbox", score: 1 }
      : tree.data && note && note.folder === inbox
        ? suggesters
            .flatMap((s) => s.suggest(note, { tree: tree.data! }))
            .sort((a, b) => b.score - a.score)[0]
        : undefined;
  const choices = folderChoices({
    tree: tree.data ?? { inbox, folders: [] },
    query,
    from: path && !external ? folderOf(path) : undefined,
    recent: readRecentFolders(),
    suggestion,
  });
  const pick = (folder: string) => {
    close();
    if (external?.move) confirmMove(client, qc, external.id, folder);
    else if (external) void saveToVault(client, qc, external.id, folder);
    else if (path) void fileNote(client, qc, path, folder);
    else if (card) void card.create(client, qc, folder);
    else void createNoteIn(client, qc, folder);
  };
  const row = (f: string, hint?: string) => (
    <CommandItem key={f} value={`folder:${f}`} onSelect={() => pick(f)}>
      {f === "/" ? (
        <FolderRoot className="size-[15px]" strokeWidth={1.75} />
      ) : f === inbox ? (
        <Inbox className="size-[15px]" strokeWidth={1.75} />
      ) : (
        <Folder className="size-[15px]" strokeWidth={1.75} />
      )}
      <span className="flex-1 truncate">{choiceLabel(f)}</span>
      {hint ? <span className="ml-3 shrink-0 text-small text-faint">{hint}</span> : null}
    </CommandItem>
  );
  return (
    <>
      {choices.suggested ? (
        <CommandGroup heading="Suggested">
          {row(choices.suggested.folder, choices.suggested.reason)}
        </CommandGroup>
      ) : null}
      {choices.recent.length ? (
        <CommandGroup heading="Recent">{choices.recent.map((f) => row(f))}</CommandGroup>
      ) : null}
      <CommandGroup
        heading={
          external
            ? external.move
              ? "Move into"
              : "Save in"
            : path
              ? "Add to folder"
              : (card?.heading ?? "New note in")
        }
      >
        {choices.rest.map((f) => row(f))}
      </CommandGroup>
      {choices.create ? (
        <CommandGroup>
          <CommandItem
            value="create-folder"
            onSelect={() => {
              if (external) return pick(choices.create!);
              close();
              if (path) void createFolderAndMove(client, qc, path, choices.create!);
              else if (card)
                void addFolder(client, qc, choices.create!).then(
                  (f) => f !== undefined && card.create(client, qc, f),
                );
              else void addFolderThenNote(client, qc, choices.create!);
            }}
          >
            <Plus className="size-[15px]" strokeWidth={1.75} />
            <span className="flex-1 truncate">
              Create “{choices.create}” and{" "}
              {external
                ? external.move
                  ? "move it there"
                  : "save it there"
                : path
                  ? "move here"
                  : "add a note"}
            </span>
          </CommandItem>
        </CommandGroup>
      ) : null}
    </>
  );
}

/** "Add folder…": the typed name, relative to the selected folder, is the one choice. */
function NewFolderMode({ query, base, close }: { query: string; base: string; close: () => void }) {
  const client = useClient();
  const qc = useQueryClient();
  const target = resolveNewFolder(query, base);
  return target ? (
    <CommandGroup
      heading={base && !query.trim().startsWith("/") ? `In ${folderLabel(base)}` : "In the vault"}
    >
      <CommandItem
        value="add-folder"
        onSelect={() => {
          close();
          void addFolder(client, qc, target);
        }}
      >
        <FolderPlus className="size-[15px]" strokeWidth={1.75} />
        <span className="flex-1 truncate">Create “{folderLabel(target)}”</span>
        <CommandShortcut>↵</CommandShortcut>
      </CommandItem>
    </CommandGroup>
  ) : (
    <div className="px-3.5 py-6 text-center text-small text-faint">
      {base ? `New folder in ${folderLabel(base)}. ` : ""}Use / for subfolders
      {base ? ", or start with / for the vault root" : ""}.
    </div>
  );
}

export function Palette() {
  const palette = useUI((s) => s.palette);
  const closePalette = useUI((s) => s.closePalette);
  const moving = palette.mode === "move" && palette.path ? palette.path : undefined;
  // Only the moved note's title: the closed palette ignores tree refetches.
  const movingTitle =
    useTreeValue((t) => (moving ? t.notes.find((n) => n.path === moving)?.title : undefined)) ??
    moving ??
    "";
  // A "move" palette without a note has nothing to move: fall back to search.
  const mode = palette.mode === "move" && !moving ? "all" : palette.mode;
  const fileName = useOpened(
    (s) => s.previews.find((p) => p.id === palette.path)?.name ?? "the file",
  );
  const promptText = usePluginPrompt((s) => s.prompt?.placeholder ?? s.prompt?.from ?? "");
  const title = {
    all: "Search and commands",
    move: "Add note to folder",
    noteIn: "New note in folder",
    newFolder: "Add folder",
    saveExternal: "Save to vault",
    moveExternal: "Move into vault",
    plugin: "Plugin",
  }[mode];
  const placeholder = {
    all: "Search notes or type a command",
    move: `Add “${movingTitle}” to folder…`,
    noteIn: "New note in folder…",
    newFolder: "Folder name, e.g. Projects/Ideas",
    saveExternal: `Save “${fileName}” in folder…`,
    moveExternal: `Move “${fileName}” into folder…`,
    plugin: promptText,
  }[mode];

  return (
    <Dialog open={palette.open} onOpenChange={(o) => !o && closePalette()}>
      <DialogContent
        instant
        className={cn(
          "top-[14vh] max-w-[580px] translate-y-0 overflow-hidden p-0",
          // A phone: a sheet from the bottom edge, as tall as the space
          // above the keyboard, the field on top where the eye is.
          "max-[720px]:top-auto max-[720px]:bottom-(--keyboard-inset,0px) max-[720px]:left-0 max-[720px]:flex max-[720px]:h-[calc(var(--visual-height,100dvh)-var(--safe-top)-8px)] max-[720px]:w-full max-[720px]:max-w-none max-[720px]:translate-x-0 max-[720px]:flex-col max-[720px]:rounded-b-none max-[720px]:pr-(--safe-right) max-[720px]:pb-(--safe-bottom) max-[720px]:pl-(--safe-left) max-[720px]:in-data-keyboard:pb-0",
        )}
        aria-describedby="palette-help"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription id="palette-help" className="sr-only">
          Type to search; arrow keys select, Enter opens, Escape closes.
        </DialogDescription>
        {/* Mounted while open, once per mode: each open starts from an
            empty query, and typing re-renders this, not the dialog. */}
        <PaletteBody
          key={palette.mode === "plugin" ? `plugin:${palette.path}` : palette.mode}
          mode={mode}
          path={palette.path}
          moving={moving}
          placeholder={placeholder}
          close={closePalette}
        />
      </DialogContent>
    </Dialog>
  );
}

/** What Enter does on the selected row, from the row's cmdk value ("note:…", "cmd:…"). */
function enterHint(mode: PaletteMode, selected: string) {
  if (mode === "plugin") return pluginEnterHint();
  if (mode !== "all") return "↵ open";
  switch (selected.split(":")[0]) {
    case "cmd":
      return "↵ run";
    case "folder":
      return "↵ show folder";
    case "tag":
      return "↵ list notes";
    case "create":
      return "↵ create note";
    default:
      return "↵ open";
  }
}

function PaletteBody({
  mode,
  path,
  moving,
  placeholder,
  close,
}: {
  mode: PaletteMode;
  path?: string;
  moving?: string;
  placeholder: string;
  close: () => void;
}) {
  const [query, setQuery] = useState(() => (mode === "plugin" ? promptValue() : ""));
  // The scope picked with the chips or Tab; a typed prefix narrows on top of it.
  const [chosen, setChosen] = useState<Scope>("all");
  const [selected, setSelected] = useState("");
  const deferred = useDeferredValue(query);
  const search = mode === "all";

  // Choosing a scope replaces a typed prefix (">") instead of stacking on it.
  const pick = useCallback(
    (next: Scope) => {
      if (chosen === "all") {
        const typed = parseScope(query, "all");
        if (typed.scope !== "all") setQuery(typed.query);
      }
      setChosen(next);
    },
    [chosen, query],
  );
  const onKeyDown = (e: KeyboardEvent) => {
    if (!search) return;
    if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      pick(cycleScope(parseScope(query, chosen).scope, e.shiftKey));
    } else if (e.key === "Backspace" && !query && chosen !== "all") {
      setChosen("all");
    }
  };

  return (
    <Command
      shouldFilter={false}
      loop
      onKeyDown={onKeyDown}
      value={selected}
      onValueChange={setSelected}
      className="max-[720px]:min-h-0 max-[720px]:flex-1"
    >
      <CommandInput
        value={query}
        onValueChange={setQuery}
        placeholder={placeholder}
        enterKeyHint="go"
        trailing={
          <button
            type="button"
            onClick={close}
            className="-mr-2 hidden h-11 shrink-0 px-2 text-[16px] text-ink outline-none active:opacity-60 max-[720px]:block"
          >
            Cancel
          </button>
        }
      />
      {search ? (
        <SearchMode raw={deferred} chosen={chosen} pick={pick} close={close} />
      ) : (
        <CommandList className={LIST_CLASS}>
          {mode === "newFolder" ? null : <CommandEmpty>Nothing found</CommandEmpty>}
          {mode === "saveExternal" || mode === "moveExternal" ? (
            <FolderMode
              query={deferred}
              external={{ id: path ?? "", move: mode === "moveExternal" }}
              close={close}
            />
          ) : mode === "move" ? (
            <FolderMode query={deferred} path={moving} close={close} />
          ) : mode === "noteIn" ? (
            <FolderMode query={deferred} close={close} />
          ) : mode === "plugin" ? (
            <PluginStep query={deferred} />
          ) : (
            <NewFolderMode query={deferred} base={path ?? ""} close={close} />
          )}
        </CommandList>
      )}
      <div className="flex gap-3.5 border-t border-divider px-3.5 py-[9px] text-micro text-faint max-[720px]:hidden">
        <span>↑↓ select</span>
        <span>{enterHint(mode, selected)}</span>
        {search ? <span>⇥ scope</span> : null}
        <span>esc close</span>
      </div>
    </Command>
  );
}
