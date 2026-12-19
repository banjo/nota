import {
  type CreateInput,
  type IconColor,
  type LinksUpdated,
  type NotesClient,
  NotaError,
  type PropertyPatch,
  type ReplacePick,
  type ReplaceQuery,
  type ReplaceResult,
  type Tree,
  type ViewInfo,
} from "@nota/client";
import { toast } from "@nota/ui/sonner";
import type { QueryClient } from "@tanstack/react-query";
import { rememberFolder } from "./lib/folders.ts";
import { routeHref } from "./lib/history.ts";
import { type IconTarget, withLook } from "./lib/icons.ts";
import {
  folderLabel,
  folderOf,
  joinTitle,
  noteLink,
  resolveLink,
  splitTitle,
  vaultPath,
} from "./lib/notes.ts";
import { isPinned, movePin, nextPin, PINNED_KEY, pinnedNotes } from "./lib/pinned.ts";
import { followedPath, remapFolder } from "./lib/rename.ts";
import { keys, noteBase, noteWritten, setNoteBase } from "./queries.ts";
import { type Route, useUI } from "./state.ts";

// What commands, menus and rows do, in one place.

const message = (e: unknown) =>
  e instanceof NotaError || e instanceof Error ? e.message : String(e);

export function fail(action: string, e: unknown) {
  toast.error(action, { description: message(e) });
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Updated 3 links in 2 notes", or undefined when a move changed no links. */
export function linksMessage(links: LinksUpdated | undefined): string | undefined {
  if (!links?.count) return undefined;
  return `Updated ${count(links.count, "link")} in ${count(links.notes.length, "note")}`;
}

/** Tells the user which links a rename or move rewrote, if any. */
export function reportLinks(links: LinksUpdated | undefined) {
  const m = linksMessage(links);
  if (m) toast(m);
}

/** Where a new note goes: the folder on screen, else the inbox. */
export function newNoteFolder(route: Route, inbox: string): string {
  if (route.kind === "note") {
    const f = folderOf(route.path);
    return f === "" ? "/" : f;
  }
  if (route.kind === "list" && route.list.type === "folder") return route.list.path || "/";
  return inbox;
}

export async function createNote(
  client: NotesClient,
  qc: QueryClient,
  folder?: string,
  title = "Untitled",
  /** Frontmatter to start with (a new board card's column, for one). */
  extra: Pick<CreateInput, "properties" | "tags"> = {},
) {
  try {
    const note = await client.create({ ...extra, title, folder });
    // A new note is for writing: leave reading mode.
    if (useUI.getState().noteMode === "reading") useUI.getState().setNoteMode("live");
    noteWritten(qc, note);
    void qc.invalidateQueries({ queryKey: keys.tree });
    void qc.invalidateQueries({ queryKey: keys.inbox });
    useUI.getState().navigate({ kind: "note", path: note.path });
    // The title field takes the focus (NotePage), selected, ready to type over.
    requestAnimationFrame(() =>
      document.dispatchEvent(new CustomEvent("nota:focus-title", { detail: { select: true } })),
    );
    return note;
  } catch (e) {
    fail("Couldn't create the note", e);
    return undefined;
  }
}

export async function moveNote(
  client: NotesClient,
  qc: QueryClient,
  path: string,
  folder: string,
  opts: { quiet?: boolean } = {},
) {
  try {
    const r = await client.move(path, folder);
    useUI.getState().moved(r.from, r.path);
    qc.removeQueries({ queryKey: keys.note(r.from) });
    void qc.invalidateQueries();
    if (!opts.quiet)
      toast.success(`Moved to ${folderLabel(folderOf(r.path))}`, {
        description: linksMessage(r.links),
      });
    else reportLinks(r.links);
    return r;
  } catch (e) {
    fail("Couldn't move the note", e);
    return undefined;
  }
}

/**
 * Makes an empty folder (nested paths make the parents) and shows it in the
 * tree. ⌘K "Add folder…" and the sidebar's new-folder row both end here;
 * the row passes `inline` to show the outcome in place instead of a toast.
 */
export async function addFolder(
  client: NotesClient,
  qc: QueryClient,
  path: string,
  inline?: { onError: (message: string) => void },
) {
  try {
    const p = await client.createFolder(path);
    await qc.invalidateQueries({ queryKey: keys.tree });
    useUI.getState().reveal(`${p}/_`);
    if (!inline) toast.success(`Created ${folderLabel(p)}`);
    return p;
  } catch (e) {
    if (inline) inline.onError(message(e));
    else fail("Couldn't create the folder", e);
    return undefined;
  }
}

/**
 * Renames a folder (its notes move with it) and keeps the screen on the
 * same things: unfolded folders stay unfolded, and the open note or list
 * follows. `inline` shows the outcome in the rename row instead of a toast.
 */
export async function renameFolder(
  client: NotesClient,
  qc: QueryClient,
  path: string,
  to: string,
  inline?: { onError: (message: string) => void },
) {
  try {
    const r = await client.renameFolder(path, to);
    const ui = useUI.getState();
    const expanded: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(ui.expanded))
      expanded[k.startsWith("folder:") ? `folder:${remapFolder(k.slice(7), path, r.path)}` : k] = v;
    const route: Route =
      ui.route.kind === "note"
        ? { kind: "note", path: remapFolder(ui.route.path, path, r.path) }
        : ui.route.kind === "list" && ui.route.list.type === "folder"
          ? {
              kind: "list",
              list: { type: "folder", path: remapFolder(ui.route.list.path, path, r.path) },
            }
          : ui.route;
    useUI.setState({ expanded, route });
    qc.removeQueries({ queryKey: ["note"] });
    void qc.invalidateQueries();
    reportLinks(r.links);
    return r.path;
  } catch (e) {
    if (inline) inline.onError(message(e));
    else fail("Couldn't rename the folder", e);
    return undefined;
  }
}

/**
 * Gives a folder or a saved view an icon and a colour; neither removes
 * them. The row changes at once, before the change event's refetch.
 */
export async function setIcon(
  client: NotesClient,
  qc: QueryClient,
  target: IconTarget,
  icon?: string,
  color?: IconColor,
) {
  try {
    if (target.kind === "folder") {
      const look = await client.setFolderIcon!(target.path, icon, color);
      qc.setQueryData<Tree>(
        keys.tree,
        (t) =>
          t && {
            ...t,
            folders: t.folders.map((f) => (f.path === target.path ? withLook(f, look) : f)),
          },
      );
      void qc.invalidateQueries({ queryKey: keys.tree });
      return look;
    }
    const look = await client.setViewIcon!(target.id, icon, color);
    qc.setQueryData<ViewInfo[]>(keys.views, (vs) =>
      vs?.map((v) => (v.id === target.id ? withLook(v, look) : v)),
    );
    void qc.invalidateQueries({ queryKey: keys.views });
    return look;
  } catch (e) {
    fail("Couldn't change the icon", e);
    return undefined;
  }
}

/**
 * Renames a note: its title (the first line) becomes `title`, and its
 * file follows when it was named after the old title, as in the page's
 * own title field.
 */
export async function renameNote(
  client: NotesClient,
  qc: QueryClient,
  path: string,
  title: string,
  inline?: { onError: (message: string) => void },
) {
  try {
    const note = await client.get(path);
    const parts = splitTitle(note.body);
    let cur = note;
    if (parts.title !== title) {
      const r = await client.save(path, joinTitle({ ...parts, title }), {
        version: note.version,
        hash: note.hash,
      });
      if (r.conflict) throw new Error("The note changed somewhere else. Try again.");
      cur = r.note;
      noteWritten(qc, cur);
    }
    const to = followedPath(path, parts.title, title);
    let at = path;
    if (to) {
      setNoteBase(cur);
      const m = await client.rename(path, to);
      useUI.getState().moved(m.from, m.path);
      qc.removeQueries({ queryKey: keys.note(m.from) });
      reportLinks(m.links);
      at = m.path;
    }
    void qc.invalidateQueries();
    return at;
  } catch (e) {
    if (inline) inline.onError(message(e));
    else fail("Couldn't rename the note", e);
    return undefined;
  }
}

/** Creates a folder, then moves a note into it. Nothing moves when the folder is refused. */
export async function createFolderAndMove(
  client: NotesClient,
  qc: QueryClient,
  path: string,
  folder: string,
) {
  let made: string;
  try {
    made = await client.createFolder(folder);
  } catch (e) {
    fail("Couldn't create the folder", e);
    return undefined;
  }
  rememberFolder(made);
  void qc.invalidateQueries({ queryKey: keys.tree });
  return moveNote(client, qc, path, made);
}

/** Creates a folder, then a new note in it. */
export async function addFolderThenNote(client: NotesClient, qc: QueryClient, folder: string) {
  const made = await addFolder(client, qc, folder);
  return made === undefined ? undefined : createNoteIn(client, qc, made);
}

/** Moves a note into a folder chosen in the palette and remembers the choice. */
export async function fileNote(client: NotesClient, qc: QueryClient, path: string, folder: string) {
  const r = await moveNote(client, qc, path, folder);
  if (r) rememberFolder(folder);
  return r;
}

/** Makes a note in a folder chosen in the palette and remembers the choice. */
export async function createNoteIn(
  client: NotesClient,
  qc: QueryClient,
  folder: string,
  extra?: Pick<CreateInput, "properties" | "tags">,
) {
  const n = await createNote(client, qc, folder, undefined, extra);
  if (n) rememberFolder(folder);
  return n;
}

export async function deleteNote(client: NotesClient, qc: QueryClient, path: string) {
  try {
    const id = await client.remove(path);
    const ui = useUI.getState();
    const open = ui.route.kind === "note" && ui.route.path === path;
    // The note is gone: Back must not lead to it.
    if (open) ui.navigate({ kind: "home" }, { replace: true });
    qc.removeQueries({ queryKey: keys.note(path) });
    void qc.invalidateQueries();
    toast("Moved to the trash", {
      action: {
        label: "Undo",
        onClick: () => void restoreFromTrash(client, qc, id, { reopen: open, quiet: true }),
      },
    });
  } catch (e) {
    fail("Couldn't delete the note", e);
  }
}

const noteName = (path: string) => path.split("/").pop()!.replace(/\.md$/i, "");

/**
 * Puts a deleted note back where it was. `reopen` shows it again (the
 * undo of deleting the open note); `quiet` skips the "Restored" toast.
 */
export async function restoreFromTrash(
  client: NotesClient,
  qc: QueryClient,
  id: string,
  opts: { reopen?: boolean; quiet?: boolean } = {},
): Promise<string | undefined> {
  try {
    const path = await client.restoreTrash(id);
    void qc.invalidateQueries();
    const open = () => useUI.getState().navigate({ kind: "note", path });
    // Undo puts the note back in the entry its delete took.
    if (opts.reopen) useUI.getState().navigate({ kind: "note", path }, { replace: true });
    if (!opts.quiet)
      toast(`Restored “${noteName(path)}”`, {
        description: path.includes("/") ? `In ${path.slice(0, path.lastIndexOf("/"))}` : undefined,
        action: { label: "Open", onClick: open },
      });
    return path;
  } catch (e) {
    const taken = e instanceof NotaError && (e.code === "exists" || e.code === "case_collision");
    fail(
      "Couldn't restore the note",
      taken ? "A note has taken its place since. Rename or move that note, then try again." : e,
    );
  }
}

/** Deletes a note in the trash for good. */
export async function purgeFromTrash(client: NotesClient, qc: QueryClient, id: string) {
  if (!client.purgeTrash) return;
  try {
    await client.purgeTrash(id);
    void qc.invalidateQueries({ queryKey: keys.trash });
  } catch (e) {
    fail("Couldn't delete the note", e);
  }
}

/** Deletes everything in the trash for good. */
export async function emptyTrash(client: NotesClient, qc: QueryClient) {
  if (!client.emptyTrash) return;
  try {
    await client.emptyTrash();
    void qc.invalidateQueries({ queryKey: keys.trash });
    toast("Emptied the trash");
  } catch (e) {
    fail("Couldn't empty the trash", e);
  }
}

/**
 * A [[wikilink]] in a new browser tab (⌘-click, middle button), when
 * the app has URLs and the note exists. False otherwise: then it opens
 * here as usual. Synchronous, from the tree already loaded, so the
 * browser still counts the click as the reason for the tab.
 */
export function openWikilinkInTab(
  qc: QueryClient,
  target: string,
  from?: string,
  open: (url: string) => void = (url) => void window.open(url, "_blank", "noopener"),
): boolean {
  const tree = qc.getQueryData<Tree>(keys.tree);
  const hit = tree && resolveLink(target, tree.notes, from);
  const url = hit ? routeHref({ kind: "note", path: hit.path }) : null;
  if (!url) return false;
  open(url);
  return true;
}

/** Opens the note a [[wikilink]] names, creating it when there is none. */
export async function openWikilink(
  client: NotesClient,
  qc: QueryClient,
  target: string,
  from?: string,
  heading?: string,
) {
  const tree = await qc.ensureQueryData({ queryKey: keys.tree, queryFn: () => client.tree() });
  const hit = resolveLink(target, tree.notes, from);
  if (hit) {
    useUI
      .getState()
      .navigate({ kind: "note", path: hit.path, ...(heading ? { anchor: heading } : {}) });
    return;
  }
  const folder = from ? folderOf(from) || "/" : undefined;
  await createNote(client, qc, folder, target);
}

/**
 * A [text](dest) link in a note: another note ("Plan.md", "../a/b.md#Mål")
 * opens in Nota, a web or mail link in the browser. Other files can't be
 * opened yet.
 */
/**
 * Opens a vault file that is not a note: in its app (desktop) or as a
 * download (web). An executable is only shown in its folder.
 */
export async function openVaultFile(
  client: NotesClient,
  path: string,
  opts: { reveal?: boolean } = {},
) {
  const name = path.split("/").pop() ?? path;
  if (!client.openFile) {
    toast("Files open from the desktop app or the web.");
    return;
  }
  try {
    const r = await client.openFile(path, opts);
    if (r.revealed && !opts.reveal)
      toast(`Shown ${name} in its folder`, {
        description: "Nota never opens apps or scripts from a note.",
      });
  } catch (e) {
    fail(`Couldn't open ${name}`, e);
  }
}

export async function openLink(client: NotesClient, qc: QueryClient, href: string, from: string) {
  const link = noteLink(href, from);
  if (!link) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href.trim()) || /^www\./i.test(href.trim()))
      return openExternal(href);
    const file = vaultPath(href, from);
    if (file && client.openFile) return openVaultFile(client, file.path);
    toast("Only links to notes and web pages open from a note.");
    return;
  }
  const tree = await qc.ensureQueryData({ queryKey: keys.tree, queryFn: () => client.tree() });
  const hit = resolveLink(link.target, tree.notes, from);
  if (!hit) {
    toast(`No note at “${link.target}”`);
    return;
  }
  useUI
    .getState()
    .navigate({ kind: "note", path: hit.path, ...(link.heading ? { anchor: link.heading } : {}) });
}

export function openExternal(href: string) {
  const url = /^[a-z][a-z0-9+.-]*:/i.test(href) ? href : `https://${href}`;
  window.open(url, "_blank", "noopener");
}

/**
 * Opens the vault wizard (Switch vault…, New vault…). With $NOTA_VAULT
 * set the variable decides which vault opens, so a switch would not
 * stick: say so instead.
 */
export async function openVaultFlow(client: NotesClient, mode: "create" | "open") {
  try {
    if ((await client.shell?.setup?.vaultSource()) === "env") {
      toast("NOTA_VAULT is set, so it decides which vault opens", {
        description: "Unset it to switch vaults from the app.",
      });
      return;
    }
  } catch {
    // Not knowing is not a reason to refuse.
  }
  useUI.getState().openVaultFlow(mode);
}

/** Shows new `pinned` values in the cached tree before the writes land. */
function showPins(qc: QueryClient, pins: Map<string, number | null>) {
  qc.setQueryData<Tree>(
    keys.tree,
    (t) =>
      t && {
        ...t,
        notes: t.notes.map((n) => {
          if (!pins.has(n.path)) return n;
          const { [PINNED_KEY]: _, ...rest } = n.properties;
          const v = pins.get(n.path);
          return { ...n, properties: v === null ? rest : { ...rest, [PINNED_KEY]: v } };
        }),
      },
  );
}

/** Writes only `pinned` (null unpins), whatever else changed in the note meanwhile. */
async function writePins(client: NotesClient, qc: QueryClient, pins: Map<string, number | null>) {
  showPins(qc, pins);
  try {
    for (const [path, v] of pins) {
      const patch: PropertyPatch =
        v === null ? { unset: [PINNED_KEY] } : { set: { [PINNED_KEY]: v } };
      let r = await client.patch(path, patch, noteBase(path));
      if (r.conflict) r = await client.patch(path, patch);
      if (!r.conflict) noteWritten(qc, r.note);
    }
  } finally {
    void qc.invalidateQueries({ queryKey: keys.tree });
  }
}

const loadTree = (client: NotesClient, qc: QueryClient) =>
  qc.ensureQueryData({ queryKey: keys.tree, queryFn: () => client.tree() });

/** Pins a note last in the pinned list, or unpins it. */
export async function setPinned(client: NotesClient, qc: QueryClient, path: string, pin: boolean) {
  try {
    const tree = await loadTree(client, qc);
    const note = tree.notes.find((n) => n.path === path);
    if (note && isPinned(note) === pin) return;
    await writePins(client, qc, new Map([[path, pin ? nextPin(tree.notes) : null]]));
  } catch (e) {
    fail(pin ? "Couldn't pin the note" : "Couldn't unpin the note", e);
  }
}

export async function togglePinned(client: NotesClient, qc: QueryClient, path: string) {
  const tree = await loadTree(client, qc);
  const note = tree.notes.find((n) => n.path === path);
  await setPinned(client, qc, path, !(note && isPinned(note)));
}

/** Moves a pinned note to `index` in the pinned list. */
export async function movePinned(
  client: NotesClient,
  qc: QueryClient,
  path: string,
  index: number,
) {
  try {
    const tree = await loadTree(client, qc);
    const changes = movePin(pinnedNotes(tree.notes), path, index);
    if (changes.length)
      await writePins(client, qc, new Map(changes.map((c) => [c.path, c.pinned])));
  } catch (e) {
    fail("Couldn't move the pinned note", e);
  }
}

const matches = (n: number) => `${n} ${n === 1 ? "match" : "matches"}`;

/**
 * Replaces the picked matches of a find across notes. The toast has
 * Undo, which saves each note's old body back unless it changed since.
 */
export async function replaceInNotes(
  client: NotesClient,
  qc: QueryClient,
  query: ReplaceQuery,
  picks: ReplacePick[],
): Promise<ReplaceResult | undefined> {
  if (!client.replace) return undefined;
  let r: ReplaceResult;
  try {
    r = await client.replace(query, picks);
  } catch (e) {
    fail("Couldn't replace", e);
    return undefined;
  }
  void qc.invalidateQueries();
  const stale = r.stale.length
    ? `${count(r.stale.length, "note")} changed meanwhile and ${r.stale.length === 1 ? "was" : "were"} left as ${r.stale.length === 1 ? "it was" : "they were"}.`
    : undefined;
  if (r.count === 0) {
    toast.error("Nothing was replaced", { description: stale });
    return r;
  }
  const undo = async () => {
    let kept = 0;
    for (const n of r.notes) {
      try {
        const w = await client.save(n.path, n.before, n.base);
        if (w.conflict) kept++;
        else noteWritten(qc, w.note);
      } catch {
        kept++;
      }
    }
    void qc.invalidateQueries();
    if (kept)
      toast.error(
        `${count(kept, "note")} changed since the replace and ${kept === 1 ? "was" : "were"} left as ${kept === 1 ? "it is" : "they are"}`,
      );
    else toast("Undid the replace");
  };
  toast.success(`Replaced ${matches(r.count)} in ${count(r.notes.length, "note")}`, {
    description: stale,
    duration: 10_000,
    action: { label: "Undo", onClick: () => void undo() },
  });
  return r;
}
