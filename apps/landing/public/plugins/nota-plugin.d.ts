// Nota plugin API v1: types for a plugin's main.js.
// Generated from packages/plugin-api in the Nota repository; do not edit.
// https://nota.banjoanton.com/plugins/nota-plugin.d.ts
//
// Put this file next to main.js with a jsconfig.json that has
// "checkJs": true (`nota plugins new` makes both), and your editor
// checks main.js against the API with no build step. The global `nota`
// is the whole API; the guide is docs/plugins.md, the reference
// docs/plugin-api.md.

declare namespace NotaPlugin {
  type Properties = Record<string, unknown>;

  /** A note in lists and search results (no content). */
  interface NoteInfo {
    path: string;
    folder: string;
    title: string;
    tags: string[];
    properties: Properties;
    created?: string;
    updated?: string;
    modified: string;
    snippet?: string;
  }

  /** One note with its content. */
  interface Note extends NoteInfo {
    /** The markdown after the frontmatter. */
    body: string;
    /** The whole file. */
    content: string;
  }

  interface ListQuery {
    folder?: string;
    tag?: string;
    /** "key=value" or "key!=value". */
    where?: string[];
    /** "path|title|created|updated|modified [asc|desc]". */
    sort?: string;
    limit?: number;
  }

  interface CreateInput {
    title?: string;
    body?: string;
    /** Defaults to the inbox; "/" is the vault root. */
    folder?: string;
    tags?: string[];
    properties?: Properties;
  }

  interface PropertyPatch {
    set?: Properties;
    unset?: string[];
    tags?: { add?: string[]; remove?: string[] };
  }

  interface PickItem {
    /** What the pick resolves with. */
    value: string;
    label: string;
    /** Shown to the right, dimmed. */
    detail?: string;
  }

  /**
   * A block of a panel. Markdown is rendered by the app, without HTML:
   * tags show as text. [[Note]] and [text](Folder/Note.md) open notes,
   * https links open outside the app.
   */
  type PanelBlock =
    | { type: "markdown"; text: string }
    | { type: "list"; items: { text: string; path?: string; badge?: string }[] }
    | { type: "empty"; text: string };

  /** What a command gets when it runs. */
  interface CommandContext {
    /** The note on screen, if any. */
    notePath?: string;
  }

  /**
   * The plugin's log, shown in Settings › Plugins › Log on this device.
   * Strings are logged as they are, anything else as JSON. console.log,
   * info, debug, warn and error go to the same log. Kept in memory only:
   * the last 200 lines, each at most 2 KB, at most 50 lines a second.
   */
  interface Log {
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
  }

  interface Nota {
    readonly apiVersion: 1;
    /** Writes to the plugin's log. Needs no permission. */
    log: Log;
    /** Handles a command declared in the manifest's contributes.commands. */
    command(id: string, run: (ctx: CommandContext) => unknown): void;
    /** Needs notes:read (list, search, get, tags) or notes:write (the rest). No delete. */
    notes: {
      list(query?: ListQuery): Promise<NoteInfo[]>;
      search(q: string, query?: ListQuery): Promise<NoteInfo[]>;
      get(path: string): Promise<Note>;
      tags(): Promise<{ tag: string; count: number }[]>;
      create(input: CreateInput): Promise<Note>;
      save(path: string, body: string): Promise<Note>;
      setProperties(path: string, patch: PropertyPatch): Promise<Note>;
      /** Into a folder ("/" is the root); resolves to the new path. */
      move(path: string, folder: string): Promise<string>;
    };
    /**
     * Needs notes:read. At most 4 events a second reach a plugin; changes
     * that arrive meanwhile are merged. Returns the function that stops
     * listening.
     */
    events: {
      /** Notes changed: their paths (empty: anything may have changed). */
      on(name: "change", fn: (e: { paths: string[] }) => void): () => void;
      /** The sync state changed (desktop with sync on). */
      on(
        name: "sync",
        fn: (s: { state: string; time: string; conflicts: number; error?: string }) => void,
      ): () => void;
      /** The note on screen changed (null: none); once right away. */
      on(name: "open", fn: (e: { path: string | null }) => void): () => void;
    };
    /**
     * The note open in the editor, in Live or Source mode. Each edit is one
     * undo step and saves itself like typing. Rejects with NoEditor when
     * no note is open or it is in Reading mode.
     */
    editor: {
      /** Needs notes:read. Offsets are in the editor's text (Live mode: below the title). */
      selection(): Promise<{ path: string; text: string; from: number; to: number }>;
      /** Needs notes:write. Inserts after the selection. */
      insert(text: string): Promise<void>;
      /** Needs notes:write. Replaces the selection (at a cursor: inserts there). */
      replaceSelection(text: string): Promise<void>;
    };
    /**
     * Items in the status bar at the foot of the note page (wide layouts).
     * At most 3 per plugin, text up to 40 characters; `command` is one of
     * the plugin's own commands, run on a click. Setting an id again
     * replaces that item.
     */
    statusBar: {
      set(item: { id: string; text: string; tooltip?: string; command?: string }): Promise<void>;
      clear(id: string): Promise<void>;
    };
    tree: {
      /**
       * Replaces this plugin's decorations of the sidebar's rows, by vault
       * path (notes and folders). `dot` is a colour token, never a free
       * colour: ink, success, warning, danger, faint or icon-red, -orange,
       * -yellow, -green, -blue, -purple, -pink, -gray. `{}` clears them.
       */
      decorate(
        map: Record<string, { badge?: string | number; dot?: string; label?: string }>,
      ): Promise<void>;
    };
    /**
     * Panels under the note, below "Linked from". At most 3 per plugin;
     * setting an id again replaces that panel. `where` shows it only on
     * notes whose frontmatter matches, as a saved view's `where` does.
     */
    panels: {
      set(panel: {
        id: string;
        title: string;
        blocks: PanelBlock[];
        where?: Record<string, string | number | boolean>;
      }): Promise<void>;
      clear(id: string): Promise<void>;
    };
    /**
     * The plugin's own storage: its data.json in the vault, which syncs and
     * is not part of the plugin's hash. Any JSON value up to 256 KB; null
     * until something was set.
     */
    storage: {
      get<T = unknown>(): Promise<T | null>;
      set(value: unknown): Promise<void>;
    };
    ui: {
      /** Turns ⌘K into a list; the chosen value, or null on Esc. Only while a command runs. */
      pick(opts: { items: PickItem[]; placeholder?: string }): Promise<string | null>;
      /** Turns ⌘K into a text field; the text, or null on Esc. Only while a command runs. */
      input(opts: { placeholder?: string; value?: string }): Promise<string | null>;
      toast(text: string): Promise<void>;
      /** Opens a note. */
      open(path: string): Promise<void>;
    };
  }

  /** Error codes a call can reject with (the Error's name in the plugin). */
  type ErrorCode =
    | "PermissionDenied"
    | "InvalidArgument"
    | "NotFound"
    | "Conflict"
    | "TooLarge"
    | "RateLimited"
    | "UnknownMethod"
    | "UnknownCommand"
    | "NoCommand"
    | "Cancelled"
    | "NoEditor"
    | "TooMany"
    | "Stopped"
    | "Timeout"
    | "Failed";
}

/** Nota's plugin API: the one global of a plugin's Worker. */
declare const nota: NotaPlugin.Nota;
