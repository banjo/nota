// Package plugins loads the plugins of a vault: one folder each in
// <vault>/.nota/plugins, described by its manifest.json. Plugins sync
// with the vault. A plugin contributes colour themes, as data, and may
// have code (Main) that the app runs in a sandbox once it has been
// enabled on a device (docs/plugins.md). Nothing in a plugin runs here,
// in the server or in the CLI.
//
//	{
//	  "id": "sunset",
//	  "name": "Sunset",
//	  "version": "1.0.0",
//	  "contributes": {
//	    "themes": [{
//	      "id": "sunset",
//	      "name": "Sunset",
//	      "light": { "background": "#fff8f0", "text": "#3a2a20", "ink": "#c2410c" },
//	      "dark":  { "background": "#1f1612", "text": "#f2e6dc", "ink": "#fb923c" }
//	    }]
//	  }
//	}
//
// A theme sets the app's colour tokens (Tokens) per mode. background,
// text and ink are required in every mode it has; the app derives the
// rest from them. docs/themes.md is the reference.
package plugins

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"regexp"
	"slices"
	"sort"
	"strings"

	"github.com/banjo/nota/internal/vault"
)

// Dir is the plugins directory in the vault's FS.
const Dir = vault.MetaDirName + "/plugins"

// ManifestName is the file that describes a plugin.
const ManifestName = "manifest.json"

// maxManifest is the largest manifest.json read.
const maxManifest = 256 << 10

// Tokens are the colour tokens a theme may set, as in
// packages/ui/src/tokens.css without the leading "--". The md-* tokens
// colour the Markdown in the editor and fall back to the others. The
// app keeps the same list (packages/app/src/theme/custom.ts).
var Tokens = []string{
	"background", "foreground", "text", "text-soft", "muted-foreground", "faint",
	"sidebar", "hairline", "divider", "hover", "selected", "chip", "chip-foreground",
	"file", "code", "surface", "overlay",
	"ink", "ink-soft", "ink-soft-hover", "ink-strong", "ink-foreground",
	"success", "warning", "danger",
	"md-heading", "md-bold", "md-italic", "md-link", "md-tag", "md-code", "md-quote",
	"md-table-border", "md-table-header",
	"md-syntax-keyword", "md-syntax-string", "md-syntax-number", "md-syntax-comment",
	"md-syntax-function", "md-syntax-type",
	"md-callout-note", "md-callout-tip", "md-callout-important", "md-callout-warning",
	"md-callout-caution", "md-highlight",
	"icon-red", "icon-orange", "icon-yellow", "icon-green", "icon-blue", "icon-purple", "icon-pink", "icon-gray",
}

// Required are the tokens every mode of a theme sets, as opaque hex
// colours: the app derives the others from them.
var Required = []string{"background", "text", "ink"}

// APIVersion is the plugin API this Nota runs (docs/plugins.md).
const APIVersion = 1

// ActivationStartup is the one activation a manifest may set: boot the
// code when the app is idle, not when a command first runs.
const ActivationStartup = "startup"

// Permissions are what a plugin with code may ask for.
var Permissions = []string{"notes:read", "notes:write", "network"}

// Icons are the icons a plugin's command may show, lucide names. The app
// has the same list (packages/app/src/plugins/icons.ts reads this file
// in its tests).
//
//go:embed icons.json
var iconsJSON []byte

// Icons lists the allowed command icons.
var Icons = func() []string {
	var out []string
	if err := json.Unmarshal(iconsJSON, &out); err != nil {
		panic(err)
	}
	return out
}()

// Plugin is one folder of .nota/plugins. A plugin that could not be
// read has Error set and nothing else but ID and Dir.
type Plugin struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Version     string `json:"version,omitempty"`
	Description string `json:"description,omitempty"`
	Author      string `json:"author,omitempty"`
	// APIVersion is the plugin API the code is written for; set with Main.
	APIVersion int `json:"apiVersion,omitempty"`
	// Main is the plugin's code, a .js file in its folder.
	Main string `json:"main,omitempty"`
	// Permissions are what the code may do (Permissions).
	Permissions []string `json:"permissions,omitempty"`
	// Activation "startup" boots the code once the app is idle, so its
	// status bar items, decorations and panels show without a command
	// first. Empty: the code boots the first time one of its commands runs.
	Activation  string      `json:"activation,omitempty"`
	Contributes Contributes `json:"contributes"`
	// Hash pins the plugin's files (see Hash), for a plugin with Main.
	// The app runs the code only while it matches the hash approved on
	// that device. Not read from the manifest.
	Hash string `json:"hash,omitempty"`
	// Dir is the vault-relative folder of the plugin.
	Dir string `json:"dir"`
	// Error says why the plugin did not load.
	Error string `json:"error,omitempty"`
}

// manifest is what manifest.json may set.
type manifest struct {
	ID          string      `json:"id"`
	Name        string      `json:"name"`
	Version     string      `json:"version"`
	Description string      `json:"description"`
	Author      string      `json:"author"`
	APIVersion  int         `json:"apiVersion"`
	Main        string      `json:"main"`
	Permissions []string    `json:"permissions"`
	Activation  string      `json:"activation"`
	Contributes Contributes `json:"contributes"`
}

// Contributes is what a plugin adds to the app.
type Contributes struct {
	Themes []Theme `json:"themes"`
	// Commands are ⌘K commands, run by the plugin's code.
	Commands []Command `json:"commands,omitempty"`
}

// Command is a ⌘K command of a plugin. The app lists it without
// running any code; running it boots the plugin.
type Command struct {
	ID       string   `json:"id"`
	Title    string   `json:"title"`
	Group    string   `json:"group,omitempty"`
	Keywords []string `json:"keywords,omitempty"`
	// Icon is one of Icons.
	Icon string `json:"icon,omitempty"`
}

// Theme is a colour theme. It has a light and a dark variant, or one
// of them: picking a theme with one variant switches the app to it.
type Theme struct {
	ID    string            `json:"id"`
	Name  string            `json:"name"`
	Light map[string]string `json:"light,omitempty"`
	Dark  map[string]string `json:"dark,omitempty"`
}

var (
	idRe    = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)
	hexRe   = regexp.MustCompile(`^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$`)
	opaqRe  = regexp.MustCompile(`^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$`)
	colorFn = regexp.MustCompile(`^(rgb|rgba|hsl|hsla)\([0-9.,%/ deg+-]+\)$`)
)

// Load reads every plugin folder in the vault, sorted by id. A missing
// directory means no plugins. A plugin that is broken comes back with
// Error set, so one bad manifest does not hide the others.
func Load(v *vault.Vault) ([]Plugin, error) {
	entries, err := v.FS().ReadDir(Dir)
	if errors.Is(err, fs.ErrNotExist) {
		return []Plugin{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("plugins: %w", err)
	}
	out := []Plugin{}
	for _, e := range entries {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		name := vault.NFC(e.Name())
		rel := Dir + "/" + name
		data, err := v.FS().ReadFile(rel + "/" + ManifestName)
		var p Plugin
		switch {
		case errors.Is(err, fs.ErrNotExist):
			p = Plugin{Error: "no " + ManifestName}
		case err != nil:
			p = Plugin{Error: err.Error()}
		case len(data) > maxManifest:
			p = Plugin{Error: fmt.Sprintf("%s is larger than %d KB", ManifestName, maxManifest>>10)}
		default:
			p, err = Parse(data, name)
			if err != nil {
				p = Plugin{Error: err.Error()}
			}
		}
		if p.ID == "" {
			p.ID = name
		}
		p.Dir = rel
		if p.Error == "" && p.Main != "" {
			h, err := listHash(v.FS(), rel, p.Main)
			if err != nil {
				p = Plugin{ID: p.ID, Error: err.Error()}
			}
			p.Hash = h
		}
		p.Dir = rel
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].ID != out[j].ID {
			return out[i].ID < out[j].ID
		}
		// The same id twice: the folder named after it keeps it.
		oi, oj := out[i].Dir == Dir+"/"+out[i].ID, out[j].Dir == Dir+"/"+out[j].ID
		if oi != oj {
			return oi
		}
		return out[i].Dir < out[j].Dir
	})
	for i := 1; i < len(out); i++ {
		if out[i].ID == out[i-1].ID && out[i].Error == "" {
			out[i] = Plugin{ID: out[i].ID, Dir: out[i].Dir,
				Error: fmt.Sprintf("the id %q is taken by %s", out[i].ID, out[i-1].Dir)}
		}
	}
	for i := range out {
		if out[i].Contributes.Themes == nil {
			out[i].Contributes.Themes = []Theme{}
		}
	}
	return out, nil
}

// Parse decodes and checks a manifest. dir is the plugin's folder name,
// the id when the manifest has none.
func Parse(data []byte, dir string) (Plugin, error) {
	// The version first: a manifest for a newer API says so, rather
	// than failing on the first key this Nota doesn't know.
	var head struct {
		APIVersion json.RawMessage `json:"apiVersion"`
	}
	if json.Unmarshal(data, &head) == nil && head.APIVersion != nil {
		var n int
		if err := json.Unmarshal(head.APIVersion, &n); err != nil {
			return Plugin{}, fmt.Errorf("apiVersion %s: use a whole number", head.APIVersion)
		}
		if n > APIVersion {
			return Plugin{}, fmt.Errorf("apiVersion %d: this plugin needs a newer Nota", n)
		}
	}
	var m manifest
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&m); err != nil {
		return Plugin{}, fmt.Errorf("%s: %w", ManifestName, err)
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return Plugin{}, fmt.Errorf("%s: more than one JSON value", ManifestName)
	}
	p := Plugin{
		ID: m.ID, Name: m.Name, Version: m.Version, Description: m.Description, Author: m.Author,
		APIVersion: m.APIVersion, Main: m.Main, Permissions: m.Permissions, Activation: m.Activation,
		Contributes: m.Contributes,
	}
	if p.ID == "" {
		p.ID = strings.ToLower(dir)
	}
	if !idRe.MatchString(p.ID) {
		return Plugin{}, fmt.Errorf("id %q: use lowercase letters, digits and dashes", p.ID)
	}
	if p.Name == "" {
		p.Name = p.ID
	}
	if p.Contributes.Themes == nil {
		p.Contributes.Themes = []Theme{}
	}
	seen := map[string]bool{}
	for i := range p.Contributes.Themes {
		t := &p.Contributes.Themes[i]
		if err := checkTheme(t); err != nil {
			label := t.ID
			if label == "" {
				label = fmt.Sprint(i + 1)
			}
			return Plugin{}, fmt.Errorf("theme %s: %w", label, err)
		}
		if seen[t.ID] {
			return Plugin{}, fmt.Errorf("theme %s: the id is used twice", t.ID)
		}
		seen[t.ID] = true
	}
	if err := checkCode(&p); err != nil {
		return Plugin{}, err
	}
	return p, nil
}

// checkCode checks the parts of a manifest about code: main, the API
// version, permissions and commands.
func checkCode(p *Plugin) error {
	if p.Main == "" {
		switch {
		case p.APIVersion != 0:
			return errors.New(`apiVersion is set but "main" is not`)
		case len(p.Permissions) > 0:
			return errors.New(`permissions need "main", the plugin's code`)
		case len(p.Contributes.Commands) > 0:
			return errors.New(`commands need "main", the plugin's code`)
		case p.Activation != "":
			return errors.New(`activation needs "main", the plugin's code`)
		}
		return nil
	}
	if p.Activation != "" && p.Activation != ActivationStartup {
		return fmt.Errorf("activation %q: use %q or leave it out", p.Activation, ActivationStartup)
	}
	if p.APIVersion != APIVersion {
		return fmt.Errorf("apiVersion %d: use %d", p.APIVersion, APIVersion)
	}
	if err := checkMain(p.Main); err != nil {
		return fmt.Errorf("main %q: %w", p.Main, err)
	}
	seen := map[string]bool{}
	for _, perm := range p.Permissions {
		if !slices.Contains(Permissions, perm) {
			return fmt.Errorf("unknown permission %q (use %s)", perm, strings.Join(Permissions, ", "))
		}
		if seen[perm] {
			return fmt.Errorf("permission %q is listed twice", perm)
		}
		seen[perm] = true
	}
	ids := map[string]bool{}
	for i, c := range p.Contributes.Commands {
		label := c.ID
		if label == "" {
			label = fmt.Sprint(i + 1)
		}
		switch {
		case !idRe.MatchString(c.ID):
			return fmt.Errorf("command %s: id %q: use lowercase letters, digits and dashes", label, c.ID)
		case ids[c.ID]:
			return fmt.Errorf("command %s: the id is used twice", c.ID)
		case strings.TrimSpace(c.Title) == "":
			return fmt.Errorf("command %s: title is required", c.ID)
		case len([]rune(c.Title)) > 80 || len([]rune(c.Group)) > 40:
			return fmt.Errorf("command %s: the title (80) or group (40) is too long", c.ID)
		case c.Icon != "" && !slices.Contains(Icons, c.Icon):
			return fmt.Errorf("command %s: unknown icon %q (see docs/plugins.md)", c.ID, c.Icon)
		}
		ids[c.ID] = true
	}
	return nil
}

// checkMain allows a relative path to a .js file inside the folder.
func checkMain(m string) error {
	switch {
	case strings.Contains(m, `\`) || strings.HasPrefix(m, "/"):
		return errors.New("use a relative path with /")
	case !strings.HasSuffix(m, ".js"):
		return errors.New("must be a .js file")
	case path.Clean(m) != m:
		return errors.New("must be a clean path inside the plugin's folder")
	}
	for _, seg := range strings.Split(m, "/") {
		if seg == ".." || strings.HasPrefix(seg, ".") {
			return errors.New("must be inside the plugin's folder, with no hidden parts")
		}
	}
	return nil
}

func checkTheme(t *Theme) error {
	if !idRe.MatchString(t.ID) {
		return fmt.Errorf("id %q: use lowercase letters, digits and dashes", t.ID)
	}
	if t.Name == "" {
		t.Name = t.ID
	}
	if t.Light == nil && t.Dark == nil {
		return errors.New(`needs "light", "dark" or both`)
	}
	for _, m := range []struct {
		name   string
		tokens map[string]string
	}{{"light", t.Light}, {"dark", t.Dark}} {
		if m.tokens == nil {
			continue
		}
		if err := checkTokens(m.tokens); err != nil {
			return fmt.Errorf("%s: %w", m.name, err)
		}
	}
	return nil
}

func checkTokens(tokens map[string]string) error {
	keys := make([]string, 0, len(tokens))
	for k := range tokens {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		val := strings.TrimSpace(tokens[k])
		tokens[k] = val
		if !slices.Contains(Tokens, k) {
			return fmt.Errorf("unknown token %q (see docs/themes.md)", k)
		}
		if !IsColor(val) {
			return fmt.Errorf("%s: %q is not a colour; use #rrggbb, rgb() or hsl()", k, val)
		}
	}
	for _, k := range Required {
		val, ok := tokens[k]
		if !ok {
			return fmt.Errorf("%s is required", k)
		}
		if !opaqRe.MatchString(val) {
			return fmt.Errorf("%s: %q must be a hex colour without alpha, like #282a36", k, val)
		}
	}
	return nil
}

// IsColor reports whether s is a colour a theme may use: hex, or
// rgb()/hsl() with numbers. Anything else (url(), var(), keywords) is
// refused, so a synced theme can't do more than colour the app.
func IsColor(s string) bool {
	return hexRe.MatchString(s) || colorFn.MatchString(s)
}
