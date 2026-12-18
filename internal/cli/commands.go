package cli

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/goccy/go-yaml"
	"github.com/spf13/cobra"

	"github.com/banjo/nota/internal/edit"
	"github.com/banjo/nota/internal/frontmatter"
	"github.com/banjo/nota/internal/icons"
	"github.com/banjo/nota/internal/index"
	"github.com/banjo/nota/internal/markdown"
	"github.com/banjo/nota/internal/mcp"
	"github.com/banjo/nota/internal/plugins"
	"github.com/banjo/nota/internal/relink"
	"github.com/banjo/nota/internal/vault"
	"github.com/banjo/nota/internal/views"
)

// filterFlags are the selection flags shared by ls, inbox and search.
type filterFlags struct {
	folder string
	tag    string
	where  []string
	sort   string
	limit  int
}

func (f *filterFlags) register(cmd *cobra.Command, withSort bool, defaultSort string) {
	fl := cmd.Flags()
	fl.StringVar(&f.folder, "folder", "", "only notes in this folder and its subfolders")
	fl.StringVar(&f.tag, "tag", "", "only notes with this tag (nested tags included)")
	fl.StringArrayVar(&f.where, "where", nil, "only notes whose property matches `key=value` (or key!=value); repeatable")
	fl.IntVar(&f.limit, "limit", 0, "show at most this many notes")
	if withSort {
		fl.StringVar(&f.sort, "sort", defaultSort, "sort by path, title, created, updated, modified or pinned, optionally followed by asc or desc")
	}
}

// apply overlays the flags that were given onto q.
func (f *filterFlags) apply(cmd *cobra.Command, q *index.Query) error {
	fl := cmd.Flags()
	if fl.Changed("folder") {
		c, err := vault.CleanPath(f.folder)
		if err != nil {
			return err
		}
		q.Folder = c
	}
	if fl.Changed("tag") {
		q.Tag = f.tag
	}
	for _, w := range f.where {
		c, err := index.ParseCond(w)
		if err != nil {
			return usageErr("--where %q: want key=value or key!=value", w)
		}
		q.Where = append(q.Where, c)
	}
	if fl.Lookup("sort") != nil && (fl.Changed("sort") || q.Sort.Field == "") {
		s, err := index.ParseSort(f.sort)
		if err != nil {
			return usageErr("--sort %q: want path, title, created, updated, modified or pinned, then asc or desc", f.sort)
		}
		q.Sort = s
	}
	if fl.Changed("limit") {
		q.Limit = f.limit
	}
	return nil
}

func (a *app) printEntries(es []index.Entry) error {
	if a.json {
		return a.printJSON(es)
	}
	rows := make([][]string, len(es))
	for i, e := range es {
		rows[i] = []string{e.Path, e.Title, hashTags(e.Tags)}
	}
	return table(a.stdout, rows)
}

func (a *app) addCmd() *cobra.Command {
	var folder string
	var tags []string
	cmd := &cobra.Command{
		Use:   "add [text...|-]",
		Short: "Create a note (in the inbox by default)",
		Long: `Create a note. The first line becomes its title and file name.
With "-" (or no text and piped input) the note is read from stdin.
Notes go to the inbox folder unless --folder is given; use --folder / for
the vault root. The printed path is where the note ended up, after any
transform hooks (.nota/hooks.toml) filed it.`,
		Example: `  nota add "Köp mjölk" --tag handla
  nota add --folder Projekt "# Plan" 
  pbpaste | nota add -`,
		RunE: func(cmd *cobra.Command, args []string) error {
			text, err := a.addText(args)
			if err != nil {
				return err
			}
			if err := a.openVault(true); err != nil {
				return err
			}
			if !cmd.Flags().Changed("folder") {
				folder = a.vault.Inbox()
			}
			content, err := edit.New(text, tags, nil, a.vault.Now())
			if err != nil {
				return err
			}
			if _, err := a.index(); err != nil {
				return err
			}
			where, stop := a.bus.Follow() // a transform hook may file the note
			n, err := a.vault.Create(folder, content)
			stop()
			if err != nil {
				return err
			}
			p := where(n.Path)
			a.attrs = append(a.attrs, "path", p)
			if !a.json {
				fmt.Fprintln(a.stdout, p)
				return nil
			}
			e, err := a.ix.Get(p)
			if err != nil {
				return err
			}
			return a.printJSON(e)
		},
	}
	cmd.Flags().StringVar(&folder, "folder", "", "folder for the note (default: the inbox)")
	cmd.Flags().StringArrayVarP(&tags, "tag", "t", nil, "add a tag; repeatable")
	return cmd
}

// addText collects the note text from the arguments or stdin.
func (a *app) addText(args []string) (string, error) {
	fromStdin := len(args) == 1 && args[0] == "-"
	if len(args) == 0 {
		if f, ok := a.stdin.(*os.File); ok {
			if st, err := f.Stat(); err == nil && st.Mode()&os.ModeCharDevice != 0 {
				return "", usageErr("nothing to add: give the text as arguments or pipe it in with -")
			}
		}
		fromStdin = true
	}
	if !fromStdin {
		return strings.Join(args, " "), nil
	}
	b, err := io.ReadAll(a.stdin)
	if err != nil {
		return "", err
	}
	if len(bytes.TrimSpace(b)) == 0 {
		return "", usageErr("nothing to add: stdin was empty")
	}
	return string(b), nil
}

func (a *app) lsCmd() *cobra.Command {
	var f filterFlags
	var view string
	var pinned bool
	cmd := &cobra.Command{
		Use:   "ls",
		Short: "List notes",
		Example: `  nota ls --folder Projekt
  nota ls --tag projekt --where status=draft --sort "updated desc"
  nota ls --view drafts --json
  nota ls --pinned`,
		Args: exactArgs(0, "no arguments"),
		RunE: func(cmd *cobra.Command, _ []string) error {
			ix, err := a.index()
			if err != nil {
				return err
			}
			q := index.Query{}
			if view != "" {
				vs, err := a.loadViews()
				if err != nil {
					return err
				}
				vw, ok := views.Find(vs, view)
				if !ok {
					return &Error{Code: ExitNotFound, Kind: "not_found", Message: fmt.Sprintf("no view %q", view),
						Hint: "nota views lists the saved views"}
				}
				if q, err = vw.Query(); err != nil {
					return err
				}
			}
			if pinned {
				q.Pinned = true
				q.Sort = index.Sort{Field: "pinned"}
			}
			if err := f.apply(cmd, &q); err != nil {
				return err
			}
			es, err := ix.Query(q)
			if err != nil {
				return err
			}
			a.setResults(len(es))
			return a.printEntries(es)
		},
	}
	f.register(cmd, true, "path")
	cmd.Flags().StringVar(&view, "view", "", "start from a saved view (.nota/views/NAME.yaml)")
	cmd.Flags().BoolVar(&pinned, "pinned", false, "only pinned notes, in their pinned order unless --sort is given")
	return cmd
}

func (a *app) inboxCmd() *cobra.Command {
	var f filterFlags
	cmd := &cobra.Command{
		Use:   "inbox",
		Short: "List unsorted notes in the inbox, newest first",
		Args:  exactArgs(0, "no arguments"),
		RunE: func(cmd *cobra.Command, _ []string) error {
			ix, err := a.index()
			if err != nil {
				return err
			}
			q := index.Query{Folder: a.vault.Inbox()}
			if err := f.apply(cmd, &q); err != nil {
				return err
			}
			es, err := ix.Query(q)
			if err != nil {
				return err
			}
			a.setResults(len(es))
			return a.printEntries(es)
		},
	}
	f.register(cmd, true, "created desc")
	cmd.Flags().MarkHidden("folder")
	return cmd
}

func (a *app) searchCmd() *cobra.Command {
	var f filterFlags
	cmd := &cobra.Command{
		Use:   "search <query...>",
		Short: "Full-text search over titles and bodies",
		Long: `Search notes. All words must occur (the last one as a prefix);
"quoted phrases" match exactly, -word excludes, OR between words means
either. Best matches first; title matches weigh more.`,
		Args: minArgs(1, "a search query"),
		RunE: func(cmd *cobra.Command, args []string) error {
			ix, err := a.index()
			if err != nil {
				return err
			}
			q := index.Query{Limit: 50}
			if err := f.apply(cmd, &q); err != nil {
				return err
			}
			es, err := ix.Search(strings.Join(args, " "), q)
			if err != nil {
				return err
			}
			a.setResults(len(es))
			if a.json {
				return a.printJSON(es)
			}
			for _, e := range es {
				fmt.Fprintf(a.stdout, "%s\t%s\n", e.Path, e.Title)
				if s := strings.Join(strings.Fields(e.Snippet), " "); s != "" {
					fmt.Fprintf(a.stdout, "    %s\n", s)
				}
			}
			return nil
		},
	}
	f.register(cmd, false, "")
	return cmd
}

// noteJSON is a note with its content, for cat --json.
type noteJSON struct {
	index.Entry
	Body    string `json:"body"`
	Content string `json:"content"`
	Hash    string `json:"hash"`
}

// printNoteJSON prints a note as cat --json does. hash is the value MCP
// read_note returns, for edit --expected-hash and update_note.
func (a *app) printNoteJSON(n *vault.Note) error {
	ix, err := a.index()
	if err != nil {
		return err
	}
	e, err := ix.Get(n.Path)
	if err != nil {
		// An ignored note can be read by path but is not indexed.
		e = index.Entry{Path: n.Path, Folder: n.Folder(), Title: n.Title, Props: n.Props, Tags: []string{}, Modified: n.ModTime, Size: n.Size}
	}
	return a.printJSON(noteJSON{Entry: e, Body: n.Body, Content: string(n.Raw), Hash: mcp.Hash(n.Raw)})
}

func (a *app) catCmd() *cobra.Command {
	return &cobra.Command{
		Use:               "cat <note>",
		Short:             "Print a note",
		Args:              exactArgs(1, "a note"),
		ValidArgsFunction: a.completeNotes,
		RunE: func(_ *cobra.Command, args []string) error {
			p, err := a.resolve(args[0])
			if err != nil {
				return err
			}
			n, err := a.vault.Read(p)
			if err != nil {
				return err
			}
			if !a.json {
				_, err := a.stdout.Write(n.Raw)
				return err
			}
			return a.printNoteJSON(n)
		},
	}
}

func (a *app) openCmd() *cobra.Command {
	var inApp bool
	cmd := &cobra.Command{
		Use:   "open <note>",
		Short: "Open a note in $VISUAL or $EDITOR, or in the Nota app",
		Long: `Open a note in $VISUAL, else $EDITOR, else vi (notepad on Windows).
The editor value is split on spaces, so "code --wait" works.

With --app, open it in the Nota desktop app instead: a note of the vault
opens as that note, in Reading mode. --app also takes any Markdown file
(.md, .markdown) by its path, in the vault or not; a file outside the
vault opens as a read-only preview and is never changed or copied unless
you choose to in the app. On macOS this goes through Launch Services
(open -b ` + appBundleID + `), on Linux through ` + linuxApp + `; $` + EnvApp + ` overrides it.`,
		Args:              exactArgs(1, "a note"),
		ValidArgsFunction: a.completeNotes,
		RunE: func(_ *cobra.Command, args []string) error {
			if inApp {
				return a.openInApp(args[0])
			}
			p, err := a.resolve(args[0])
			if err != nil {
				return err
			}
			disk, err := a.vault.DiskPath(p)
			if err != nil {
				return err
			}
			editor := strings.Fields(firstNonEmpty(os.Getenv("VISUAL"), os.Getenv("EDITOR"), defaultEditor()))
			c := exec.Command(editor[0], append(editor[1:], disk)...)
			c.Stdin, c.Stdout, c.Stderr = a.stdin, a.stdout, a.stderr
			if a.json {
				c.Stdout = a.stderr // keep stdout valid JSON
			}
			a.log.Debug("editor", "cmd", c.Args)
			if err := c.Run(); err != nil {
				return fmt.Errorf("editor %s: %w", editor[0], err)
			}
			if a.ix != nil {
				if err := a.ix.Update(a.vault, p); err != nil {
					return err
				}
			}
			if a.json {
				return a.printJSON(map[string]string{"path": p})
			}
			return nil
		},
	}
	cmd.Flags().BoolVarP(&inApp, "app", "a", false, "open in the Nota desktop app (a note, or any Markdown file by path)")
	return cmd
}

func defaultEditor() string {
	if runtime.GOOS == "windows" {
		return "notepad"
	}
	return "vi"
}

func firstNonEmpty(ss ...string) string {
	for _, s := range ss {
		if strings.TrimSpace(s) != "" {
			return s
		}
	}
	return ""
}

func (a *app) mvCmd() *cobra.Command {
	var keepLinks bool
	cmd := &cobra.Command{
		Use:   "mv <note> <folder|new-path.md>",
		Short: "Move or rename a note, and update the links to it",
		Long: `Move a note into a folder, keeping its file name; use / for the vault root.
A second argument that ends in .md is the note's new path instead, which
renames it: nota mv Plan Projects/Roadmap.md.

Links to the note in other notes are rewritten so they still point to it,
and so are the note's own relative links; only the link targets change.
The moved file's content is otherwise not touched, so its "updated"
timestamp stays. --no-update-links leaves every other note as it is.`,
		Example: `  nota mv Plan Archive
  nota mv Plan Projects/Roadmap.md
  nota mv --no-update-links Plan /`,
		Args: exactArgs(2, "a note and a folder or new path"),
		ValidArgsFunction: func(cmd *cobra.Command, args []string, prefix string) ([]string, cobra.ShellCompDirective) {
			return a.completeNotes(cmd, args, prefix)
		},
		RunE: func(_ *cobra.Command, args []string) error {
			p, err := a.resolve(args[0])
			if err != nil {
				return err
			}
			var planned string
			if vault.IsNote(args[1]) {
				if planned, err = vault.NotePath(args[1]); err != nil {
					return err
				}
			} else {
				folder, err := vault.CleanPath(args[1])
				if err != nil {
					return err
				}
				planned = path.Join(folder, path.Base(p))
			}
			var pending *relink.Pending
			if !keepLinks {
				ix, err := a.index()
				if err != nil {
					return err
				}
				if pending, err = relink.Prepare(a.vault, ix, map[string]string{p: planned}); err != nil {
					return err
				}
			}
			where, stop := a.bus.Follow() // moving into the inbox runs inbox.added hooks
			to, err := a.vault.Rename(p, planned)
			stop()
			if err != nil {
				return err
			}
			to = where(to)
			links, err := a.relink(pending, map[string]string{p: to})
			if err != nil {
				return err
			}
			if a.json {
				return a.printJSON(moveOutput{From: p, Path: to, Links: links})
			}
			fmt.Fprintln(a.stdout, to)
			return nil
		},
	}
	cmd.Flags().BoolVar(&keepLinks, "no-update-links", false, "leave links to the note as they are")
	return cmd
}

// moveOutput is the JSON of nota mv and nota folder rename.
type moveOutput struct {
	From  string         `json:"from"`
	Path  string         `json:"path"`
	Links *relink.Result `json:"links,omitempty"`
}

// relink rewrites the links a move recorded in pending (nil when links
// are kept) and tells the user on stderr how many changed.
func (a *app) relink(pending *relink.Pending, moved map[string]string) (*relink.Result, error) {
	if pending == nil {
		return nil, nil
	}
	res, err := pending.Apply(moved)
	if err != nil {
		return nil, err
	}
	a.attrs = append(a.attrs, "links_updated", res.Count, "notes_relinked", len(res.Notes))
	if !a.json && res.Count > 0 {
		fmt.Fprintf(a.stderr, "Updated %s in %s.\n", plural(res.Count, "link"), plural(len(res.Notes), "note"))
	}
	return &res, nil
}

func plural(n int, word string) string {
	if n == 1 {
		return "1 " + word
	}
	return strconv.Itoa(n) + " " + word + "s"
}

func (a *app) folderCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "folder",
		Short: "Make, list and rename folders",
		Long: `Folders are real directories in the vault. "nota folder add" makes empty ones,
which stay local until a note lands in them (see docs/sync.md); notes are moved
into folders with "nota mv", and folders renamed with "nota folder rename".`,
	}
	add := &cobra.Command{
		Use:   "add <path>...",
		Short: "Create empty folders (nested paths like a/b make the parents too)",
		Example: `  nota folder add Projects/Ideas
  nota folder add --json Archive/2026`,
		Args: cobra.MinimumNArgs(1),
		RunE: func(_ *cobra.Command, args []string) error {
			if err := a.openVault(false); err != nil {
				return err
			}
			made := []string{}
			for _, arg := range args {
				p, err := a.vault.Mkdir(arg)
				if err != nil {
					return err
				}
				made = append(made, p)
			}
			a.attrs = append(a.attrs, "folders", len(made))
			if a.json {
				if len(made) == 1 {
					return a.printJSON(map[string]string{"path": made[0]})
				}
				return a.printJSON(map[string][]string{"paths": made})
			}
			for _, p := range made {
				fmt.Fprintln(a.stdout, p)
			}
			return nil
		},
	}
	ls := &cobra.Command{
		Use:   "ls",
		Short: "List every folder, empty ones too, with its note count",
		Args:  exactArgs(0, "no arguments"),
		RunE: func(_ *cobra.Command, _ []string) error {
			ix, err := a.index()
			if err != nil {
				return err
			}
			fs, err := ix.Folders(a.vault)
			if err != nil {
				return err
			}
			if a.json {
				return a.printJSON(fs)
			}
			rows := make([][]string, len(fs))
			for i, f := range fs {
				rows[i] = []string{f.Path, strconv.Itoa(f.Notes)}
			}
			return table(a.stdout, rows)
		},
	}
	var keepLinks bool
	rename := &cobra.Command{
		Use:   "rename <folder> <new-path>",
		Short: "Rename a folder, or move it under another one",
		Long: `Rename a folder by moving every file in it to the new path, so each note
moves like with "nota mv". Links that name a note or a file by its path
([[Work/Plan]], [plan](Work/Plan.md), ![](Work/img.png)) are rewritten
to the new path; --no-update-links leaves them as they are.
The new path is a full vault path: nota folder rename Work Projects, or
nota folder rename Work Archive/2026 to move it as well.`,
		Example: `  nota folder rename Projects Work
  nota folder rename --json Inbox/Old Archive/Old`,
		Args: exactArgs(2, "a folder and its new path"),
		RunE: func(_ *cobra.Command, args []string) error {
			if err := a.openVault(false); err != nil {
				return err
			}
			from, err := vault.CleanPath(args[0])
			if err != nil {
				return err
			}
			var pending *relink.Pending
			if planned, err := vault.CleanPath(args[1]); err == nil && !keepLinks && from != "" {
				ix, err := a.index()
				if err != nil {
					return err
				}
				if pending, err = relink.PrepareFolder(a.vault, ix, from, planned); err != nil {
					return err
				}
			}
			to, err := a.vault.RenameFolder(from, args[1])
			if err != nil {
				return err
			}
			links, err := a.relink(pending, nil)
			if err != nil {
				return err
			}
			if a.json {
				return a.printJSON(moveOutput{From: from, Path: to, Links: links})
			}
			fmt.Fprintln(a.stdout, to)
			return nil
		},
	}
	rename.Flags().BoolVar(&keepLinks, "no-update-links", false, "leave links into the folder as they are")
	cmd.AddCommand(add, ls, rename, a.folderIconCmd())
	return cmd
}

// folderIconOutput is the JSON of nota folder icon.
type folderIconOutput struct {
	Path  string `json:"path"`
	Icon  string `json:"icon,omitempty"`
	Color string `json:"color,omitempty"`
}

func (a *app) folderIconCmd() *cobra.Command {
	var color string
	var remove bool
	cmd := &cobra.Command{
		Use:   "icon <folder> [icon]",
		Short: "Show, set or remove a folder's icon and colour",
		Long: `Give a folder an icon in the sidebar, and a colour for it. The icon is
"<set>:<name>" from Lucide, Tabler or Simple Icons (lucide:briefcase,
tabler:home, simple-icons:github; a bare name is Lucide's), or an emoji.
Find one with "nota icons <words>". The colour is one of ` + strings.Join(icons.Colors, ", ") + `;
the app draws it from the theme. --color alone colours the folder's
own icon. The icons are kept in .nota/folders.yaml, which syncs, and
follow a folder that is renamed. Without an icon or a flag it prints
what the folder has.`,
		Example: `  nota folder icon Work lucide:briefcase --color blue
  nota folder icon Personal 🏠
  nota folder icon Work --remove`,
		Args: rangeArgs(1, 2, "a folder and an icon"),
		RunE: func(c *cobra.Command, args []string) error {
			if err := a.openVault(false); err != nil {
				return err
			}
			folder, err := vault.CleanPath(args[0])
			if err != nil {
				return err
			}
			all, err := a.vault.FolderIcons()
			if err != nil {
				return err
			}
			fi := all[folder]
			switch {
			case remove:
				if len(args) > 1 || c.Flags().Changed("color") {
					return usageErr("--remove takes no icon or colour")
				}
				fi = vault.FolderIcon{}
			case len(args) > 1 || c.Flags().Changed("color"):
				if len(args) > 1 {
					fi.Icon = args[1]
				}
				if c.Flags().Changed("color") {
					fi.Color = color
				}
			default:
				dirs, err := a.vault.Folders()
				if err != nil {
					return err
				}
				if !slices.Contains(dirs, folder) {
					return &vault.PathError{Op: "icon", Path: folder, Err: vault.ErrNotFound}
				}
				return a.printFolderIcon(folder, fi)
			}
			if folder, err = a.vault.SetFolderIcon(folder, fi); err != nil {
				return err
			}
			all, err = a.vault.FolderIcons()
			if err != nil {
				return err
			}
			return a.printFolderIcon(folder, all[folder])
		},
	}
	cmd.Flags().StringVar(&color, "color", "", "the icon's colour: "+strings.Join(icons.Colors, ", ")+`, or "" for none`)
	cmd.Flags().BoolVar(&remove, "remove", false, "take the icon and colour away")
	return cmd
}

func (a *app) printFolderIcon(folder string, fi vault.FolderIcon) error {
	if a.json {
		return a.printJSON(folderIconOutput{Path: folder, Icon: fi.Icon, Color: fi.Color})
	}
	if fi == (vault.FolderIcon{}) {
		fmt.Fprintf(a.stdout, "%s\tno icon\n", folder)
		return nil
	}
	return table(a.stdout, [][]string{{folder, fi.Icon, fi.Color}})
}

func (a *app) iconsCmd() *cobra.Command {
	var set string
	var limit int
	cmd := &cobra.Command{
		Use:   "icons [words...]",
		Short: "Find icons for folders and views",
		Long: `List the icons whose name has every word given, best match first: Lucide,
Tabler, emoji and Simple Icons (brand logos). Without words it lists a
selection of common ones. The first column is what "nota folder icon"
and a view's icon: take.`,
		Example: `  nota icons house
  nota icons --set simple-icons github
  nota icons --json arrow down`,
		RunE: func(_ *cobra.Command, args []string) error {
			if set != "" && !slices.ContainsFunc(icons.Sets, func(s icons.Set) bool { return s.Prefix == set }) {
				var names []string
				for _, s := range icons.Sets {
					names = append(names, s.Prefix)
				}
				return usageErr("--set %q: want one of %s", set, strings.Join(names, ", "))
			}
			found, err := icons.Search(strings.Join(args, " "), set, limit)
			if err != nil {
				return err
			}
			a.attrs = append(a.attrs, "icons", len(found))
			if a.json {
				type out struct {
					ID   string `json:"id"`
					Set  string `json:"set"`
					Name string `json:"name"`
				}
				res := make([]out, len(found))
				for i, ic := range found {
					res[i] = out{ic.ID, ic.Set, ic.Name}
				}
				return a.printJSON(res)
			}
			rows := make([][]string, len(found))
			for i, ic := range found {
				rows[i] = []string{ic.ID, ic.Name}
			}
			return table(a.stdout, rows)
		},
	}
	cmd.Flags().StringVar(&set, "set", "", "search one set: lucide, tabler, emoji or simple-icons")
	cmd.Flags().IntVar(&limit, "limit", 40, "show at most this many")
	return cmd
}

func (a *app) rmCmd() *cobra.Command {
	return &cobra.Command{
		Use:               "rm <note>",
		Short:             "Move a note to the vault's .trash/",
		Args:              exactArgs(1, "a note"),
		ValidArgsFunction: a.completeNotes,
		RunE: func(_ *cobra.Command, args []string) error {
			p, err := a.resolve(args[0])
			if err != nil {
				return err
			}
			trash, err := a.vault.Delete(p)
			if err != nil {
				return err
			}
			if a.json {
				return a.printJSON(map[string]string{"path": p, "trash": trash})
			}
			fmt.Fprintln(a.stdout, trash)
			return nil
		},
	}
}

func (a *app) tagCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "tag <note> [+tag|-tag|tag]...",
		Short: "Add or remove tags in a note's frontmatter",
		Long: `Edit the "tags" list in a note's frontmatter: +foo or foo adds,
-foo removes (case-insensitive). Only the tags line (and "updated", when
the note has frontmatter) changes; the rest of the file stays byte for
byte. Without changes it prints the note's tags.

-foo only edits the frontmatter: inline #foo tags in the body are left
alone, so the note may still show up under #foo. Edit the body to drop
those.

Flags must come before the note: nota tag --json Plan +a -b.`,
		Args:              minArgs(1, "a note"),
		ValidArgsFunction: a.completeNotes,
		RunE: func(_ *cobra.Command, args []string) error {
			// Flags after the note are taken literally (so -tag works), except --json.
			var rest []string
			for _, s := range args[1:] {
				if s == "--json" {
					a.json = true
					continue
				}
				rest = append(rest, s)
			}
			p, err := a.resolve(args[0])
			if err != nil {
				return err
			}
			n, err := a.vault.Read(p)
			if err != nil {
				return err
			}
			if err := checkFrontmatter(n); err != nil {
				return err
			}
			before := edit.TagList(n.Props["tags"])
			after := append([]string{}, before...)
			for _, op := range rest {
				switch {
				case strings.HasPrefix(op, "-"):
					t := markdown.CleanTag(op[1:])
					if t == "" {
						return usageErr("invalid tag %q", op)
					}
					after = edit.RemoveTag(after, t)
				default:
					t := markdown.CleanTag(strings.TrimPrefix(op, "+"))
					if t == "" {
						return usageErr("invalid tag %q", op)
					}
					after = edit.AddTag(after, t)
				}
			}
			if !slices.Equal(before, after) {
				src := n.Raw
				if len(after) == 0 {
					src = frontmatter.Delete(src, "tags")
				} else if src, err = frontmatter.Set(src, "tags", after); err != nil {
					return err
				}
				if _, _, err := a.vault.Save(p, src); err != nil {
					return err
				}
			}
			if a.json {
				return a.printJSON(map[string]any{"path": p, "tags": after})
			}
			fmt.Fprintf(a.stdout, "%s\t%s\n", p, hashTags(after))
			return nil
		},
	}
	cmd.Flags().SetInterspersed(false)
	return cmd
}

// table prints rows as columns separated by two spaces, without trailing
// white space (so an empty last column leaves no padding behind).
func table(w io.Writer, rows [][]string) error {
	var widths []int
	for _, r := range rows {
		for i, c := range r {
			if i >= len(widths) {
				widths = append(widths, 0)
			}
			widths[i] = max(widths[i], utf8.RuneCountInString(c))
		}
	}
	var b strings.Builder
	for _, r := range rows {
		line := ""
		for i, c := range r {
			if i < len(r)-1 {
				c += strings.Repeat(" ", widths[i]-utf8.RuneCountInString(c)+2)
			}
			line += c
		}
		b.WriteString(strings.TrimRight(line, " "))
		b.WriteByte('\n')
	}
	_, err := io.WriteString(w, b.String())
	return err
}

func hashTags(ts []string) string {
	out := make([]string, len(ts))
	for i, t := range ts {
		out[i] = "#" + t
	}
	return strings.Join(out, " ")
}

// checkFrontmatter refuses to edit a note whose frontmatter does not parse:
// a line-based edit could make it worse, and the user should see why.
func checkFrontmatter(n *vault.Note) error {
	if _, err := frontmatter.Split(n.Raw).Properties(); err != nil {
		return fmt.Errorf("%s: frontmatter is not valid YAML, fix it first: %w", n.Path, err)
	}
	return nil
}

func (a *app) setCmd() *cobra.Command {
	var unset []string
	cmd := &cobra.Command{
		Use:   "set <note> key=value...",
		Short: "Set frontmatter properties",
		Long: `Set frontmatter properties. Values are YAML: numbers, true/false,
[lists] and {maps} are typed, anything else is a string. Only the edited
keys' lines change, plus "updated" (set to now) when the note already had
frontmatter; everything else in the file stays byte for byte.
--unset removes a key.`,
		Example: `  nota set Plan status=done priority=2
  nota set Plan "aliases=[plan, planen]" --unset draft`,
		Args:              minArgs(1, "a note and key=value pairs"),
		ValidArgsFunction: a.completeNotes,
		RunE: func(_ *cobra.Command, args []string) error {
			if len(args) == 1 && len(unset) == 0 {
				return usageErr("nothing to set: give key=value pairs or --unset key")
			}
			type kv struct {
				key string
				val any
			}
			var sets []kv
			for _, s := range args[1:] {
				i := strings.IndexByte(s, '=')
				if i <= 0 {
					return usageErr("%q is not key=value", s)
				}
				k := strings.TrimSpace(s[:i])
				if strings.ContainsAny(k, "\n\r") {
					return usageErr("invalid key %q", k)
				}
				sets = append(sets, kv{k, parseValue(s[i+1:])})
			}
			p, err := a.resolve(args[0])
			if err != nil {
				return err
			}
			n, err := a.vault.Read(p)
			if err != nil {
				return err
			}
			if err := checkFrontmatter(n); err != nil {
				return err
			}
			src := n.Raw
			for _, s := range sets {
				if src, err = frontmatter.Set(src, s.key, s.val); err != nil {
					return fmt.Errorf("set %s: %w", s.key, err)
				}
			}
			for _, k := range unset {
				src = frontmatter.Delete(src, k)
			}
			if !bytes.Equal(src, n.Raw) {
				if _, _, err := a.vault.Save(p, src); err != nil {
					return err
				}
			}
			if !a.json {
				fmt.Fprintln(a.stdout, p)
				return nil
			}
			props, err := frontmatter.Split(src).Properties()
			if err != nil {
				return err
			}
			return a.printJSON(map[string]any{"path": p, "properties": props})
		},
	}
	cmd.Flags().StringArrayVar(&unset, "unset", nil, "remove this `key`; repeatable")
	return cmd
}

func (a *app) pinCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "pin <note>",
		Short: "Pin a note to the top of the sidebar",
		Long: `Pin a note: it is listed under Pinned at the top of the app's sidebar,
last in the list. The place is the number in the note's "pinned"
property (lower comes first; see nota ls --pinned). Pinning does not
change "updated". Pinning a pinned note leaves it where it is.`,
		Example:           `  nota pin Plan`,
		Args:              exactArgs(1, "a note"),
		ValidArgsFunction: a.completeNotes,
		RunE: func(_ *cobra.Command, args []string) error {
			return a.setPin(args[0], true)
		},
	}
}

func (a *app) unpinCmd() *cobra.Command {
	return &cobra.Command{
		Use:               "unpin <note>",
		Short:             "Unpin a note",
		Long:              `Unpin a note: removes its "pinned" property. "updated" stays as it was.`,
		Example:           `  nota unpin Plan`,
		Args:              exactArgs(1, "a note"),
		ValidArgsFunction: a.completeNotes,
		RunE: func(_ *cobra.Command, args []string) error {
			return a.setPin(args[0], false)
		},
	}
}

func (a *app) setPin(ref string, pin bool) error {
	p, err := a.resolve(ref)
	if err != nil {
		return err
	}
	n, err := a.vault.Read(p)
	if err != nil {
		return err
	}
	if err := checkFrontmatter(n); err != nil {
		return err
	}
	props, _ := frontmatter.Split(n.Raw).Properties()
	src := n.Raw
	switch {
	case pin && !vault.Pinned(props[vault.PinnedKey]):
		ix, err := a.index()
		if err != nil {
			return err
		}
		next, err := ix.NextPin()
		if err != nil {
			return err
		}
		if src, err = frontmatter.Set(src, vault.PinnedKey, next); err != nil {
			return err
		}
	case !pin:
		src = frontmatter.Delete(src, vault.PinnedKey)
	}
	if !bytes.Equal(src, n.Raw) {
		if _, _, err := a.vault.Save(p, src); err != nil {
			return err
		}
	}
	if a.json {
		props, _ = frontmatter.Split(src).Properties()
		return a.printJSON(map[string]any{"path": p, "pinned": props[vault.PinnedKey]})
	}
	fmt.Fprintln(a.stdout, p)
	return nil
}

// parseValue decodes a CLI value as YAML when that gives a number, a bool,
// a [flow list] or a {flow map}, and keeps it as the literal string
// otherwise (dates and text included, so "2026-11-22" stays a date string).
func parseValue(s string) any {
	var v any
	if err := yaml.Unmarshal([]byte(s), &v); err != nil {
		return s
	}
	t := strings.TrimSpace(s)
	switch v.(type) {
	case bool, int, int64, uint64, float64:
		return v
	case []any:
		if strings.HasPrefix(t, "[") { // not "- a", which is a list too
			return v
		}
	case map[string]any:
		if strings.HasPrefix(t, "{") { // not "a: b", which is a map too
			return v
		}
	}
	return s
}

func (a *app) indexCmd() *cobra.Command {
	var rebuild bool
	cmd := &cobra.Command{
		Use:   "index",
		Short: "Update the search index (or --rebuild it from scratch)",
		Long: `Bring the index in .nota/index.db up to date with the files. Every
command does this on its own; run it after big outside changes or with
--rebuild to drop the index and build it again.`,
		Args: exactArgs(0, "no arguments"),
		RunE: func(_ *cobra.Command, _ []string) error {
			if err := a.openVault(false); err != nil {
				return err
			}
			ix, err := index.OpenVault(a.vault)
			if err != nil {
				return err
			}
			a.ix = ix
			var st index.Stats
			if rebuild {
				st, err = ix.Rebuild(a.vault)
			} else {
				st, err = ix.Sync(a.vault)
			}
			if err != nil {
				return err
			}
			a.attrs = append(a.attrs, "rebuild", rebuild, "notes", st.Notes)
			if a.json {
				return a.printJSON(struct {
					index.Stats
					Rebuilt bool    `json:"rebuilt"`
					Seconds float64 `json:"seconds"`
				}{st, rebuild || ix.Recreated, st.Duration.Seconds()})
			}
			fmt.Fprintf(a.stdout, "%d notes: %d added, %d updated, %d removed (%v)\n",
				st.Notes, st.Added, st.Updated, st.Removed, st.Duration.Round(time.Millisecond))
			return nil
		},
	}
	cmd.Flags().BoolVar(&rebuild, "rebuild", false, "drop the index and rebuild it from the files")
	return cmd
}

// loadViews loads the vault's views and prints their warnings (unknown
// keys) to stderr, naming the file.
func (a *app) loadViews() ([]views.View, error) {
	vs, err := views.Load(a.vault)
	if err != nil {
		return nil, err
	}
	for _, vw := range vs {
		for _, w := range vw.Warnings {
			fmt.Fprintf(a.stderr, "nota: warning: %s: %s\n", vw.File, w)
		}
	}
	return vs, nil
}

func (a *app) viewsCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "views",
		Short: "List saved views (.nota/views/*.yaml) with their note counts",
		Args:  exactArgs(0, "no arguments"),
		RunE: func(_ *cobra.Command, _ []string) error {
			ix, err := a.index()
			if err != nil {
				return err
			}
			vs, err := a.loadViews()
			if err != nil {
				return err
			}
			type row struct {
				views.View
				Count int `json:"count"`
			}
			rows := []row{}
			for _, vw := range vs {
				es, err := views.Eval(ix, vw)
				if err != nil {
					return err
				}
				rows = append(rows, row{vw, len(es)})
			}
			if a.json {
				return a.printJSON(rows)
			}
			out := make([][]string, len(rows))
			for i, r := range rows {
				out[i] = []string{r.ID, r.Name, strconv.Itoa(r.Count)}
			}
			return table(a.stdout, out)
		},
	}
}

func (a *app) pluginsCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "plugins",
		Short: "List the vault's plugins (.nota/plugins): themes, commands, permissions and hash; exit 1 if one is broken",
		Args:  exactArgs(0, "no arguments"),
		RunE: func(_ *cobra.Command, _ []string) error {
			if err := a.openVault(false); err != nil {
				return err
			}
			ps, err := plugins.Load(a.vault)
			if err != nil {
				return err
			}
			broken := 0
			rows := make([][]string, len(ps))
			for i, p := range ps {
				what := ""
				if p.Error != "" {
					broken++
					what = "error: " + p.Error
				} else {
					what = pluginSummary(p)
				}
				rows[i] = []string{p.ID, p.Dir, what}
			}
			if a.json {
				err = a.printJSON(ps)
			} else {
				err = table(a.stdout, rows)
			}
			if err != nil {
				return err
			}
			if broken > 0 {
				return &Error{Code: ExitError, Kind: "broken_plugin", Message: fmt.Sprintf("%d of %d plugins did not load", broken, len(ps))}
			}
			return nil
		},
	}
	cmd.AddCommand(a.pluginsNewCmd())
	return cmd
}

// pluginsNewCmd is `nota plugins new`: a plugin folder to start from.
func (a *app) pluginsNewCmd() *cobra.Command {
	var title string
	var perms []string
	cmd := &cobra.Command{
		Use:   "new <id>",
		Short: "Make a new plugin in .nota/plugins/<id>: manifest, a hello command, types for your editor",
		Long: `Make a new plugin folder, .nota/plugins/<id>, with:

  manifest.json     the name, the permissions and one command
  main.js           the command's code: asks for a name, logs it, shows a toast
  nota-plugin.d.ts  the plugin API's types
  jsconfig.json     makes editors type-check main.js with no build step

The id is lowercase letters, digits and dashes. The title names the plugin
and its command in ⌘K; it defaults to the id. Every file in the folder is
part of the plugin's hash, nota-plugin.d.ts too: changing any of them turns
the plugin off until you enable it again (docs/plugins.md).`,
		Example: `  nota plugins new hello
  nota plugins new daily-links --title "Daily links" --permissions notes:read,notes:write`,
		Args: exactArgs(1, "a plugin id"),
		RunE: func(_ *cobra.Command, args []string) error {
			if err := a.openVault(false); err != nil {
				return err
			}
			p, err := plugins.New(a.vault, plugins.NewOptions{ID: args[0], Title: title, Permissions: perms})
			switch {
			case errors.Is(err, plugins.ErrExists):
				return &Error{Code: ExitConflict, Kind: "exists", Message: strings.TrimPrefix(err.Error(), plugins.ErrExists.Error()+": ")}
			case errors.Is(err, plugins.ErrInvalid):
				return usageErr("%s", strings.TrimPrefix(err.Error(), plugins.ErrInvalid.Error()+": "))
			case err != nil:
				return err
			}
			a.attrs = append(a.attrs, "plugin", p.ID)
			cmdTitle := p.Name
			if len(p.Contributes.Commands) > 0 {
				cmdTitle = p.Contributes.Commands[0].Title
			}
			if a.json {
				return a.printJSON(map[string]any{
					"id": p.ID, "name": p.Name, "dir": p.Dir, "files": plugins.ScaffoldFiles,
					"permissions": p.Permissions, "command": cmdTitle, "hash": p.Hash,
				})
			}
			w := a.stdout
			fmt.Fprintf(w, "Created %s/\n", p.Dir)
			for _, f := range plugins.ScaffoldFiles {
				fmt.Fprintf(w, "  %s\n", f)
			}
			fmt.Fprintf(w, "\nNext:\n")
			fmt.Fprintf(w, "  1. Open Nota and press ⌘K (Ctrl+K on Linux and Windows).\n")
			fmt.Fprintf(w, "  2. Run %q and choose Enable. Type a name: a toast says hello.\n", cmdTitle)
			fmt.Fprintf(w, "  3. Edit main.js, then run \"Plugins: Reload\" in ⌘K. A changed plugin is off\n")
			fmt.Fprintf(w, "     until you enable it again: run %q and choose Enable.\n", cmdTitle)
			fmt.Fprintf(w, "  4. What it logs is in Settings › Plugins › Log, or ⌘K \"Plugins: Show log…\".\n")
			fmt.Fprintf(w, "\nGuide: https://github.com/banjo/nota/blob/main/docs/plugins.md\n")
			return nil
		},
	}
	cmd.Flags().StringVar(&title, "title", "", "the plugin's name and its command's title in ⌘K (default: from the id)")
	cmd.Flags().StringSliceVar(&perms, "permissions", nil, "what the code may do: "+strings.Join(plugins.Permissions, ", ")+" (default: none)")
	return cmd
}

// pluginSummary is a plugin's line in `nota plugins`: its themes, and
// for one with code its commands, permissions and the start of its hash.
func pluginSummary(p plugins.Plugin) string {
	var parts []string
	if len(p.Contributes.Themes) > 0 || p.Main == "" {
		names := make([]string, len(p.Contributes.Themes))
		for j, t := range p.Contributes.Themes {
			names[j] = t.Name
		}
		parts = append(parts, "themes: "+strings.Join(names, ", "))
	}
	if p.Main != "" {
		cmds := make([]string, len(p.Contributes.Commands))
		for j, c := range p.Contributes.Commands {
			cmds[j] = c.Title
		}
		perms := strings.Join(p.Permissions, ", ")
		if perms == "" {
			perms = "none"
		}
		parts = append(parts, "commands: "+strings.Join(cmds, ", "), "permissions: "+perms, "hash: "+p.Hash[:12])
	}
	return strings.Join(parts, "; ")
}

func (a *app) backlinksCmd() *cobra.Command {
	return &cobra.Command{
		Use:               "backlinks <note>",
		Short:             "List the notes that link to a note",
		Args:              exactArgs(1, "a note"),
		ValidArgsFunction: a.completeNotes,
		RunE: func(_ *cobra.Command, args []string) error {
			p, err := a.resolve(args[0])
			if err != nil {
				return err
			}
			ix, err := a.index()
			if err != nil {
				return err
			}
			ls, err := ix.Backlinks(p)
			if errors.Is(err, vault.ErrNotFound) {
				ls, err = []index.Link{}, nil // an ignored note has no indexed links
			}
			if err != nil {
				return err
			}
			a.setResults(len(ls))
			if a.json {
				return a.printJSON(ls)
			}
			for _, l := range ls {
				bang := ""
				if l.Embed {
					bang = "!"
				}
				fmt.Fprintf(a.stdout, "%s\t%s[[%s]]\n", l.From, bang, l.Target)
			}
			return nil
		},
	}
}

func (a *app) tagsCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "tags",
		Short: "List all tags with their note counts",
		Args:  exactArgs(0, "no arguments"),
		RunE: func(_ *cobra.Command, _ []string) error {
			ix, err := a.index()
			if err != nil {
				return err
			}
			ts, err := ix.Tags()
			if err != nil {
				return err
			}
			a.setResults(len(ts))
			if a.json {
				return a.printJSON(ts)
			}
			rows := make([][]string, len(ts))
			for i, t := range ts {
				rows[i] = []string{"#" + t.Tag, strconv.Itoa(t.Count)}
			}
			return table(a.stdout, rows)
		},
	}
}
