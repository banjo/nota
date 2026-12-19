// Package views loads saved queries from <vault>/.nota/views/*.yaml and
// evaluates them through the index. A view is a virtual folder:
//
//	name: Drafts
//	icon: lucide:pen-line
//	color: blue
//	where: { status: draft }
//	tag: projekt
//	folder: Projekt
//	sort: updated desc
//	limit: 50
//	expand: folder
//
// Every field except name is optional. icon is one of package icons'
// ("lucide:pen-line", "🏠"; a bare name is Lucide's) and color one of
// icons.Colors. where matches frontmatter values (case-insensitive, list
// items included); tag includes nested tags.
//
// expand: folder lets the app unfold a matched folder note (IsFolderNote,
// e.g. Projekt/Nota/Nota.md) into the rest of its folder, as in the folder
// tree. It changes nothing about which notes match; "folder" is the only
// value.
//
// A view can be shown as a board instead of a list:
//
//	layout: board            # list (default) | board
//	group_by: status         # required for a board; any frontmatter key
//	columns:                 # optional; omitted = the values found, A–Z
//	  - draft
//	  - { value: active, label: In progress }
//	hidden: [dropped]        # values never shown; "none" hides No status
//	card: [parent, progress] # what a card shows (DefaultCard when omitted)
//
// Keys this version does not know are ignored with a warning on
// View.Warnings, so a view file written for a newer client still loads.
package views

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/goccy/go-yaml"

	"github.com/banjo/nota/internal/icons"
	"github.com/banjo/nota/internal/index"
	"github.com/banjo/nota/internal/vault"
)

// View is one saved query.
type View struct {
	// ID is the file name without extension; `nota ls --view ID` uses it.
	ID     string         `yaml:"-" json:"id"`
	Name   string         `yaml:"name" json:"name"`
	Icon   string         `yaml:"icon,omitempty" json:"icon,omitempty"`
	Color  string         `yaml:"color,omitempty" json:"color,omitempty"`
	Where  map[string]any `yaml:"where,omitempty" json:"where,omitempty"`
	Tag    string         `yaml:"tag,omitempty" json:"tag,omitempty"`
	Folder string         `yaml:"folder,omitempty" json:"folder,omitempty"`
	Sort   string         `yaml:"sort,omitempty" json:"sort,omitempty"`
	Limit  int            `yaml:"limit,omitempty" json:"limit,omitempty"`
	// Expand is "folder" or empty (see the package comment).
	Expand string `yaml:"expand,omitempty" json:"expand,omitempty"`
	// Layout is LayoutList (or empty) or LayoutBoard.
	Layout string `yaml:"layout,omitempty" json:"layout,omitempty"`
	// GroupBy is the frontmatter key a board's columns come from.
	GroupBy string `yaml:"group_by,omitempty" json:"group_by,omitempty"`
	// Columns is the board's column order; empty = the values found, A–Z.
	Columns []Column `yaml:"columns,omitempty" json:"columns,omitempty"`
	// Hidden values are never a column or a card; NoneValue hides the No
	// status column.
	Hidden Values `yaml:"hidden,omitempty" json:"hidden,omitempty"`
	// Card lists what a card shows: CardItems or any property key.
	Card []string `yaml:"card,omitempty" json:"card,omitempty"`
	// File is the vault-relative path of the definition.
	File string `yaml:"-" json:"file"`
	// Warnings are problems that did not stop the view from loading, such
	// as unknown keys ("unknown key \"x\" (ignored)"), without the file name.
	Warnings []string `yaml:"-" json:"warnings,omitempty"`
}

// Layouts.
const (
	LayoutList  = "list"
	LayoutBoard = "board"
)

// NoneValue is the reserved column value for notes without the group_by
// property ("No status"); hidden: [none] hides that column.
const NoneValue = "none"

// CardItems are the card items with a meaning of their own; any other item
// is a property key, shown as "key: value".
var CardItems = []string{"parent", "progress", "tags", "updated", "created"}

// DefaultCard is what a card shows when the view has no card key.
var DefaultCard = []string{"parent", "progress", "tags", "updated"}

// Column is one board column: a value of the group_by property and an
// optional label. In YAML it is a plain value or {value, label}.
type Column struct {
	Value string `json:"value"`
	Label string `json:"label,omitempty"`
}

// UnmarshalYAML reads a column as a scalar or a {value, label} map.
func (c *Column) UnmarshalYAML(unmarshal func(any) error) error {
	var raw any
	if err := unmarshal(&raw); err != nil {
		return err
	}
	if s, ok := scalar(raw); ok {
		*c = Column{Value: s}
		return nil
	}
	m, ok := raw.(map[string]any)
	if !ok {
		return errors.New("columns: a column is a value or { value, label }")
	}
	v, ok := scalar(m["value"])
	if !ok {
		return errors.New("columns: a column needs a value (a string, number or boolean)")
	}
	*c = Column{Value: v}
	if l, ok := m["label"]; ok && l != nil {
		ls, ok := scalar(l)
		if !ok {
			return errors.New("columns: a column label must be a string")
		}
		c.Label = ls
	}
	return nil
}

// Values is the hidden list: scalar values (strings, numbers, booleans),
// kept as strings.
type Values []string

// UnmarshalYAML reads a list of scalars, or one scalar as a list of one.
func (vs *Values) UnmarshalYAML(unmarshal func(any) error) error {
	var raw any
	if err := unmarshal(&raw); err != nil {
		return err
	}
	if s, ok := scalar(raw); ok {
		*vs = Values{s}
		return nil
	}
	list, ok := raw.([]any)
	if !ok && raw != nil {
		return errors.New("hidden: must be a list of values")
	}
	out := Values{}
	for _, x := range list {
		s, ok := scalar(x)
		if !ok {
			return errors.New("hidden: must be a list of strings, numbers or booleans")
		}
		out = append(out, s)
	}
	*vs = out
	return nil
}

// fsDir is the views directory in the vault's FS.
const fsDir = vault.MetaDirName + "/views"

// Load reads every *.yaml and *.yml file in the vault's views directory,
// sorted by name. A missing directory means no views. A broken file fails
// the whole load with an error that names the file.
func Load(v *vault.Vault) ([]View, error) {
	entries, err := v.FS().ReadDir(fsDir)
	if errors.Is(err, fs.ErrNotExist) {
		return []View{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("views: %w", err)
	}
	out := []View{}
	for _, e := range entries {
		ext := strings.ToLower(filepath.Ext(e.Name()))
		if e.IsDir() || (ext != ".yaml" && ext != ".yml") {
			continue
		}
		rel := ".nota/views/" + vault.NFC(e.Name())
		data, err := v.FS().ReadFile(fsDir + "/" + e.Name())
		if err != nil {
			return nil, fmt.Errorf("views: %w", err)
		}
		vw, err := Parse(data)
		if err != nil {
			return nil, fmt.Errorf("views: %s: %w", rel, err)
		}
		vw.ID = vault.NFC(strings.TrimSuffix(e.Name(), filepath.Ext(e.Name())))
		vw.File = rel
		if vw.Name == "" {
			vw.Name = vw.ID
		}
		out = append(out, vw)
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out, nil
}

// Parse decodes and validates one view definition. Unknown keys are not
// an error: they are ignored and listed in the view's Warnings, so a file
// written for a newer version still loads.
func Parse(data []byte) (View, error) {
	var vw View
	if err := yaml.Unmarshal(data, &vw); err != nil {
		return View{}, err
	}
	if _, err := vw.Query(); err != nil {
		return View{}, err
	}
	if vw.Expand != "" && vw.Expand != ExpandFolder {
		return View{}, fmt.Errorf("expand: %q is not a known value (only %q)", vw.Expand, ExpandFolder)
	}
	if err := vw.checkBoard(); err != nil {
		return View{}, err
	}
	vw.Warnings = unknownKeys(data)
	return vw, nil
}

// knownKeys are the top-level keys of a view file.
var knownKeys = []string{"name", "icon", "color", "where", "tag", "folder", "sort", "limit", "expand",
	"layout", "group_by", "columns", "hidden", "card"}

// unknownKeys lists a warning for every top-level key Parse does not know,
// and for unknown keys inside a { value, label } column, in file order.
func unknownKeys(data []byte) []string {
	var top yaml.MapSlice
	if err := yaml.Unmarshal(data, &top); err != nil {
		return nil
	}
	var out []string
	for _, it := range top {
		k := fmt.Sprint(it.Key)
		if !slices.Contains(knownKeys, k) {
			out = append(out, fmt.Sprintf("unknown key %q (ignored)", k))
			continue
		}
		if k != "columns" {
			continue
		}
		cols, _ := it.Value.([]any)
		for i, c := range cols {
			var keys []string
			switch m := c.(type) {
			case map[string]any:
				for ck := range m {
					keys = append(keys, ck)
				}
			case yaml.MapSlice:
				for _, ci := range m {
					keys = append(keys, fmt.Sprint(ci.Key))
				}
			}
			sort.Strings(keys)
			for _, ck := range keys {
				if ck != "value" && ck != "label" {
					out = append(out, fmt.Sprintf("columns[%d]: unknown key %q (ignored)", i, ck))
				}
			}
		}
	}
	return out
}

// IsBoard reports whether the view is shown as a board.
func (vw View) IsBoard() bool { return vw.Layout == LayoutBoard }

// checkBoard validates layout, group_by, columns, hidden and card.
func (vw *View) checkBoard() error {
	switch vw.Layout {
	case "", LayoutList, LayoutBoard:
	default:
		return fmt.Errorf("layout: %q is not a known value (%q or %q)", vw.Layout, LayoutList, LayoutBoard)
	}
	vw.GroupBy = strings.TrimSpace(vw.GroupBy)
	if vw.Layout == LayoutBoard && vw.GroupBy == "" {
		return errors.New("group_by: required for layout: board (the frontmatter key the columns come from)")
	}
	seen := map[string]bool{}
	for i, c := range vw.Columns {
		v := strings.TrimSpace(c.Value)
		if v == "" {
			return fmt.Errorf("columns[%d]: empty value", i)
		}
		key := foldValue(v)
		if key == NoneValue {
			return fmt.Errorf("columns: %q is reserved for the No status column", c.Value)
		}
		if seen[key] {
			return fmt.Errorf("columns: %q is listed twice", c.Value)
		}
		seen[key] = true
		vw.Columns[i].Value = v
	}
	seen = map[string]bool{}
	for i, item := range vw.Card {
		item = strings.TrimSpace(item)
		if item == "" {
			return fmt.Errorf("card[%d]: empty item", i)
		}
		if seen[strings.ToLower(item)] {
			return fmt.Errorf("card: %q is listed twice", item)
		}
		seen[strings.ToLower(item)] = true
		vw.Card[i] = item
	}
	return nil
}

// foldValue is how board values compare: trimmed, NFC, case-insensitive.
func foldValue(s string) string { return strings.ToLower(vault.NFC(strings.TrimSpace(s))) }

// ExpandFolder is the expand value that unfolds folder notes.
const ExpandFolder = "folder"

// IsFolderNote reports whether the note at the vault path is a folder
// note: its file name without .md is the name of the folder it is in,
// ignoring case and Unicode normalisation ("Gatus Uptime/Gatus uptime.md").
// A note at the vault root is not one. The app has the same rule
// (packages/app/src/lib/folderNotes.ts, testdata/folder-notes.json).
func IsFolderNote(path string) bool {
	path = vault.NFC(path)
	slash := strings.LastIndexByte(path, '/')
	if slash < 0 || !strings.HasSuffix(strings.ToLower(path), ".md") {
		return false
	}
	dir := path[:slash]
	name := path[slash+1 : len(path)-len(".md")]
	parent := dir[strings.LastIndexByte(dir, '/')+1:]
	return name != "" && strings.ToLower(name) == strings.ToLower(parent)
}

// Find returns the view whose ID or name matches name, ignoring case.
func Find(vs []View, name string) (View, bool) {
	name = vault.NFC(strings.TrimSpace(name))
	for _, vw := range vs {
		if strings.EqualFold(vw.ID, name) || strings.EqualFold(vw.Name, name) {
			return vw, true
		}
	}
	return View{}, false
}

// Query turns the view into an index query.
func (vw View) Query() (index.Query, error) {
	srt, err := index.ParseSort(vw.Sort)
	if err != nil {
		return index.Query{}, err
	}
	q := index.Query{Folder: vw.Folder, Tag: vw.Tag, Sort: srt, Limit: vw.Limit}
	keys := make([]string, 0, len(vw.Where))
	for k := range vw.Where {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		s, ok := scalar(vw.Where[k])
		if !ok {
			return index.Query{}, fmt.Errorf("where.%s: value must be a string, number or boolean", k)
		}
		q.Where = append(q.Where, index.Cond{Key: k, Value: s})
	}
	return q, nil
}

func scalar(v any) (string, bool) {
	switch x := v.(type) {
	case string:
		return x, true
	case bool:
		return strconv.FormatBool(x), true
	case int, int64, uint64, uint, int32, uint32:
		return fmt.Sprint(x), true
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64), true
	}
	return "", false
}

// Eval runs the view against the index.
func Eval(ix *index.Index, vw View) ([]index.Entry, error) {
	q, err := vw.Query()
	if err != nil {
		return nil, fmt.Errorf("views: %s: %w", vw.ID, err)
	}
	return ix.Query(q)
}

// SetIcon writes a view's icon and colour into its file, keeping every
// other line as it is; an empty one is taken out. The icon is checked
// and stored as icons.Normalize has it. It returns the view as it is now.
func SetIcon(v *vault.Vault, id, icon, color string) (View, error) {
	vs, err := Load(v)
	if err != nil {
		return View{}, err
	}
	vw, ok := Find(vs, id)
	if !ok {
		return View{}, fmt.Errorf("no view %q: %w", id, vault.ErrNotFound)
	}
	icon = icons.Normalize(icon)
	if icon != "" {
		if err := icons.Check(icon); err != nil {
			return View{}, vault.Invalid(err)
		}
	}
	if err := icons.CheckColor(color); err != nil {
		return View{}, vault.Invalid(err)
	}
	data, err := v.ReadFile(vw.File)
	if err != nil {
		return View{}, err
	}
	data = setKey(setKey(data, "color", color), "icon", icon)
	nv, err := Parse(data)
	if err != nil {
		return View{}, fmt.Errorf("views: %s: %w", vw.File, err)
	}
	if _, _, err := v.WriteFile(vw.File, data); err != nil {
		return View{}, err
	}
	nv.ID, nv.File = vw.ID, vw.File
	if nv.Name == "" {
		nv.Name = nv.ID
	}
	return nv, nil
}

// plainWord is a string YAML reads back as itself without quotes: words
// of letters, digits, _ and -, separated by single spaces.
var plainWord = regexp.MustCompile(`^[\p{L}][\p{L}\p{N}_-]*( [\p{L}\p{N}_-]+)*$`)

// yamlString writes a string value the way a person would: plain when YAML
// reads it back unchanged (board, In progress, updated desc), quoted
// otherwise (tabler:pencil, emoji, true, 2026).
func yamlString(s string) string {
	switch strings.ToLower(s) {
	case "true", "false", "yes", "no", "on", "off", "y", "n", "null":
		return strconv.Quote(s)
	}
	if plainWord.MatchString(s) {
		return s
	}
	return strconv.Quote(s)
}

// setKey sets a top-level "key: value" line, after the name and icon
// lines when it is new, or removes it for an empty value.
func setKey(data []byte, key, value string) []byte {
	nl := "\n"
	if strings.Contains(string(data), "\r\n") {
		nl = "\r\n"
	}
	lines := strings.Split(strings.TrimRight(string(data), "\r\n"), "\n")
	line := key + ": " + yamlString(value)
	at, after := -1, -1
	for i, l := range lines {
		l = strings.TrimRight(l, "\r")
		switch {
		case strings.HasPrefix(l, key+":"):
			at = i
		case strings.HasPrefix(l, "name:"), strings.HasPrefix(l, "icon:"):
			after = i
		}
	}
	switch {
	case at >= 0 && value == "":
		lines = append(lines[:at], lines[at+1:]...)
	case at >= 0:
		lines[at] = line
	case value != "":
		lines = slices.Insert(lines, after+1, line)
	}
	for i := range lines {
		lines[i] = strings.TrimRight(lines[i], "\r")
	}
	return []byte(strings.Join(lines, nl) + nl)
}
