package plugins

import (
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/banjo/nota/internal/vault"
)

// TypesDTS is nota-plugin.d.ts: the plugin API's types for a plugin's
// main.js, generated from packages/plugin-api (scripts/dts.ts, whose test
// keeps this copy in sync). `nota plugins new` writes it into a new plugin.
//
//go:embed scaffold/nota-plugin.d.ts
var TypesDTS []byte

// scaffold holds the files of a new plugin besides its manifest.
//
//go:embed scaffold/main.js scaffold/jsconfig.json
var scaffold embed.FS

// ScaffoldFiles are the files New writes.
var ScaffoldFiles = []string{ManifestName, "main.js", "nota-plugin.d.ts", "jsconfig.json"}

// ScaffoldCommand is the id of the one command a new plugin has; the
// scaffold's main.js handles it.
const ScaffoldCommand = "hello"

// ErrExists is returned by New when the id is taken.
var ErrExists = errors.New("plugin exists")

// ErrInvalid is returned by New for a bad id, title or permission.
var ErrInvalid = errors.New("invalid plugin")

// ValidID reports whether id is a valid plugin id: lowercase letters,
// digits and dashes, starting with a letter or digit.
func ValidID(id string) bool { return idRe.MatchString(id) }

// NewOptions describe a plugin for New.
type NewOptions struct {
	ID string
	// Title names the plugin and its command; empty: made from the id.
	Title string
	// Permissions are any of Permissions; none by default.
	Permissions []string
}

// TitleFromID makes a title of an id: "daily-note" → "Daily note".
func TitleFromID(id string) string {
	s := strings.ReplaceAll(id, "-", " ")
	if s == "" {
		return s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// New makes a plugin folder .nota/plugins/<id> with a manifest, a main.js
// whose one command calls nota.ui.input, nota.ui.toast and nota.log,
// nota-plugin.d.ts and a jsconfig.json, so an editor type-checks main.js
// with no build step. It refuses an id that a folder or a plugin already
// has (ErrExists) and returns the plugin as Load reads it.
func New(v *vault.Vault, o NewOptions) (Plugin, error) {
	if !ValidID(o.ID) {
		return Plugin{}, fmt.Errorf("%w: id %q: use lowercase letters, digits and dashes", ErrInvalid, o.ID)
	}
	title := strings.TrimSpace(o.Title)
	if title == "" {
		title = TitleFromID(o.ID)
	}
	if n := utf8.RuneCountInString(title); n > 80 {
		return Plugin{}, fmt.Errorf("%w: the title is %d characters; at most 80", ErrInvalid, n)
	}
	perms := []string{}
	for _, p := range o.Permissions {
		p = strings.TrimSpace(p)
		if p == "" || slices.Contains(perms, p) {
			continue
		}
		if !slices.Contains(Permissions, p) {
			return Plugin{}, fmt.Errorf("%w: unknown permission %q (use %s)", ErrInvalid, p, strings.Join(Permissions, ", "))
		}
		perms = append(perms, p)
	}

	existing, err := Load(v)
	if err != nil {
		return Plugin{}, err
	}
	dir := Dir + "/" + o.ID
	for _, p := range existing {
		if p.ID == o.ID || strings.EqualFold(p.Dir, dir) {
			return Plugin{}, fmt.Errorf("%w: %s already has the id %q", ErrExists, p.Dir, o.ID)
		}
	}
	if _, err := v.FS().Stat(dir); err == nil {
		return Plugin{}, fmt.Errorf("%w: %s exists", ErrExists, dir)
	} else if !errors.Is(err, fs.ErrNotExist) {
		return Plugin{}, err
	}

	type commands struct {
		Commands []Command `json:"commands"`
	}
	manifest, err := json.MarshalIndent(struct {
		Name        string   `json:"name"`
		Version     string   `json:"version"`
		Description string   `json:"description"`
		APIVersion  int      `json:"apiVersion"`
		Main        string   `json:"main"`
		Permissions []string `json:"permissions"`
		Contributes commands `json:"contributes"`
	}{
		Name: title, Version: "0.1.0", Description: "My first Nota plugin.",
		APIVersion: APIVersion, Main: "main.js", Permissions: perms,
		Contributes: commands{[]Command{{ID: ScaffoldCommand, Title: title, Icon: "sparkles"}}},
	}, "", "  ")
	if err != nil {
		return Plugin{}, err
	}
	files := map[string][]byte{ManifestName: append(manifest, '\n'), "nota-plugin.d.ts": TypesDTS}
	for _, name := range []string{"main.js", "jsconfig.json"} {
		b, err := scaffold.ReadFile("scaffold/" + name)
		if err != nil {
			return Plugin{}, err
		}
		files[name] = b
	}
	if err := v.FS().MkdirAll(dir); err != nil {
		return Plugin{}, err
	}
	// The manifest last: until it is there the folder is listed as broken,
	// never as half a plugin with code.
	for _, name := range append(slices.Clone(ScaffoldFiles[1:]), ManifestName) {
		if err := v.FS().WriteFile(dir+"/"+name, files[name]); err != nil {
			return Plugin{}, err
		}
	}
	ps, err := Load(v)
	if err != nil {
		return Plugin{}, err
	}
	for _, p := range ps {
		if p.Dir == dir {
			if p.Error != "" {
				return p, fmt.Errorf("the new plugin did not load: %s", p.Error)
			}
			return p, nil
		}
	}
	return Plugin{}, fmt.Errorf("the new plugin %s did not load", dir)
}
