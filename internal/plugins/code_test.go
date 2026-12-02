package plugins

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/banjo/nota/internal/vault"
)

const daily = `{
  "name": "Daily note",
  "version": "0.1.0",
  "author": "Nota",
  "apiVersion": 1,
  "main": "main.js",
  "permissions": ["notes:read", "notes:write"],
  "contributes": {
    "commands": [{ "id": "today", "title": "Daily note", "group": "Notes", "keywords": ["journal"], "icon": "calendar" }]
  }
}`

func TestParseCode(t *testing.T) {
	p, err := Parse([]byte(daily), "daily")
	if err != nil {
		t.Fatal(err)
	}
	c := p.Contributes.Commands
	if p.APIVersion != 1 || p.Main != "main.js" || len(p.Permissions) != 2 || len(c) != 1 ||
		c[0].ID != "today" || c[0].Icon != "calendar" || c[0].Keywords[0] != "journal" {
		t.Fatalf("parsed %+v", p)
	}
	if p.Contributes.Themes == nil {
		t.Error("themes is nil")
	}
	if p, err := Parse([]byte(`{"apiVersion": 1, "main": "main.js", "activation": "startup"}`), "x"); err != nil ||
		p.Activation != ActivationStartup {
		t.Errorf("activation startup: %+v, %v", p, err)
	}

	code := func(extra string) string {
		return `{"apiVersion": 1, "main": "main.js"` + extra + `}`
	}
	bad := map[string]string{
		`{"apiVersion": 2, "main": "main.js", "newThing": true}`:                                         "needs a newer Nota",
		`{"apiVersion": "1", "main": "main.js"}`:                                                         "use a whole number",
		`{"apiVersion": 1}`:                                                                              `"main" is not`,
		`{"main": "main.js"}`:                                                                            "apiVersion 0: use 1",
		`{"permissions": ["notes:read"]}`:                                                                `permissions need "main"`,
		`{"contributes": {"commands": [{"id": "a", "title": "A"}]}}`:                                     `commands need "main"`,
		`{"apiVersion": 1, "main": "../x.js"}`:                                                           "inside the plugin's folder",
		`{"apiVersion": 1, "main": "/abs/x.js"}`:                                                         "relative path",
		`{"apiVersion": 1, "main": "a\\b.js"}`:                                                           "relative path",
		`{"apiVersion": 1, "main": "src/../main.js"}`:                                                    "clean path",
		`{"apiVersion": 1, "main": ".hidden/main.js"}`:                                                   "hidden",
		`{"apiVersion": 1, "main": "main.ts"}`:                                                           ".js file",
		code(`, "permissions": ["notes:delete"]`):                                                        `unknown permission "notes:delete"`,
		code(`, "permissions": ["network", "network"]`):                                                  "listed twice",
		code(`, "contributes": {"commands": [{"id": "A b", "title": "x"}]}`):                             `id "A b"`,
		code(`, "contributes": {"commands": [{"id": "a"}]}`):                                             "title is required",
		code(`, "contributes": {"commands": [{"id": "a", "title": "x"}, {"id": "a", "title": "y"}]}`):    "used twice",
		code(`, "contributes": {"commands": [{"id": "a", "title": "x", "icon": "skull"}]}`):              `unknown icon "skull"`,
		code(`, "contributes": {"commands": [{"id": "a", "title": "x", "shortcut": "mod+d"}]}`):          `unknown field "shortcut"`,
		code(`, "activation": "always"`):                                                                 `activation "always"`,
		`{"activation": "startup"}`:                                                                      `activation needs "main"`,
		code(`, "hash": "0000"`):                                                                         `unknown field "hash"`,
		code(`, "contributes": {"commands": [{"id": "a", "title": "` + strings.Repeat("x", 81) + `"}]}`): "too long",
	}
	for in, want := range bad {
		_, err := Parse([]byte(in), "x")
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("Parse(%s) = %v, want %q", in, err, want)
		}
	}
}

func TestHash(t *testing.T) {
	a := Hash(map[string][]byte{"main.js": []byte("x"), "manifest.json": []byte("{}"), "lib/a.js": []byte("1")})
	b := Hash(map[string][]byte{"lib/a.js": []byte("1"), "main.js": []byte("x"), "manifest.json": []byte("{}")})
	if a != b || len(a) != 64 {
		t.Fatalf("hash depends on order: %s %s", a, b)
	}
	if c := Hash(map[string][]byte{"main.js": []byte("y"), "manifest.json": []byte("{}"), "lib/a.js": []byte("1")}); c == a {
		t.Error("a changed byte keeps the hash")
	}
	// The length is in the input: moving bytes between a path and its content changes it.
	if Hash(map[string][]byte{"a": []byte("bc")}) == Hash(map[string][]byte{"ab": []byte("c")}) {
		t.Error("path/content boundary is not in the hash")
	}
	// The documented input: path NUL length NUL bytes, file after file.
	sum := sha256.Sum256([]byte("a.js\x001\x00xmain.js\x002\x00yz"))
	if h := Hash(map[string][]byte{"main.js": []byte("yz"), "a.js": []byte("x")}); h != hex.EncodeToString(sum[:]) {
		t.Errorf("hash %s, want %x", h, sum)
	}
}

func TestLoadCode(t *testing.T) {
	files := map[string]string{
		".nota/plugins/daily/manifest.json":  daily,
		".nota/plugins/daily/main.js":        "nota.command('today', () => {})",
		".nota/plugins/daily/lib/x.js":       "1",
		".nota/plugins/daily/data.json":      `{"n": 1}`,
		".nota/plugins/nomain/manifest.json": `{"apiVersion": 1, "main": "main.js"}`,
		".nota/plugins/theme/manifest.json":  `{"contributes":{"themes":[{"id":"night","dark":{"background":"#000","text":"#fff","ink":"#8be9fd"}}]}}`,
	}
	v := open(t, files)
	ps, err := Load(v)
	if err != nil {
		t.Fatal(err)
	}
	if len(ps) != 3 || ps[0].ID != "daily" || ps[1].ID != "nomain" || ps[2].ID != "theme" {
		t.Fatalf("plugins %+v", ps)
	}
	if ps[0].Error != "" || len(ps[0].Hash) != 64 {
		t.Fatalf("daily: %+v", ps[0])
	}
	if !strings.Contains(ps[1].Error, `main "main.js" is missing`) {
		t.Errorf("nomain: %q", ps[1].Error)
	}
	if ps[2].Hash != "" || ps[2].Error != "" {
		t.Errorf("a theme-only plugin has no hash: %+v", ps[2])
	}

	c, err := ReadCode(v, "daily")
	if err != nil {
		t.Fatal(err)
	}
	if c.Hash != ps[0].Hash || c.Code != files[".nota/plugins/daily/main.js"] {
		t.Fatalf("code %+v, list hash %s", c, ps[0].Hash)
	}
	want := Hash(map[string][]byte{
		"manifest.json": []byte(daily),
		"main.js":       []byte(files[".nota/plugins/daily/main.js"]),
		"lib/x.js":      []byte("1"),
	})
	if c.Hash != want {
		t.Errorf("hash %s, want %s (data.json must not count)", c.Hash, want)
	}

	// data.json does not count; any other byte does.
	files[".nota/plugins/daily/data.json"] = `{"n": 2}`
	if c2, _ := ReadCode(open(t, files), "daily"); c2.Hash != c.Hash {
		t.Error("data.json changed the hash")
	}
	files[".nota/plugins/daily/lib/data.json"] = `{}`
	if c2, _ := ReadCode(open(t, files), "daily"); c2.Hash == c.Hash {
		t.Error("data.json below the root must count")
	}
	delete(files, ".nota/plugins/daily/lib/data.json")
	files[".nota/plugins/daily/lib/x.js"] = "2"
	if c2, _ := ReadCode(open(t, files), "daily"); c2.Hash == c.Hash {
		t.Error("a changed file kept the hash")
	}

	if _, err := ReadCode(v, "nope"); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown id: %v", err)
	}
	for _, id := range []string{"nomain", "theme"} {
		if _, err := ReadCode(v, id); !errors.Is(err, ErrBroken) {
			t.Errorf("%s: %v", id, err)
		}
	}
}

func TestLoadLimits(t *testing.T) {
	big := strings.Repeat("x", MaxMain+1)
	v := open(t, map[string]string{
		".nota/plugins/big/manifest.json":  `{"apiVersion": 1, "main": "main.js"}`,
		".nota/plugins/big/main.js":        big,
		".nota/plugins/huge/manifest.json": `{"apiVersion": 1, "main": "main.js"}`,
		".nota/plugins/huge/main.js":       "1",
		".nota/plugins/huge/a.bin":         strings.Repeat("x", 3<<20),
		".nota/plugins/huge/b.bin":         strings.Repeat("x", 3<<20),
		".nota/plugins/case/manifest.json": `{"apiVersion": 1, "main": "main.js"}`,
		".nota/plugins/case/main.js":       "1",
		".nota/plugins/case/Main.js":       "2",
	})
	ps, err := Load(v)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, p := range ps {
		got[p.ID] = p.Error
	}
	for id, want := range map[string]string{"big": "larger than 2 MB", "huge": "larger than 5 MB", "case": "same name"} {
		if !strings.Contains(got[id], want) {
			t.Errorf("%s: %q, want %q", id, got[id], want)
		}
	}
}

func TestLoadSymlink(t *testing.T) {
	dir := t.TempDir()
	pdir := filepath.Join(dir, ".nota", "plugins", "link")
	if err := os.MkdirAll(pdir, 0o755); err != nil {
		t.Fatal(err)
	}
	must := func(err error) {
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.WriteFile(filepath.Join(pdir, "manifest.json"), []byte(`{"apiVersion": 1, "main": "main.js"}`), 0o644))
	must(os.WriteFile(filepath.Join(dir, "secret.txt"), []byte("s"), 0o644))
	must(os.Symlink(filepath.Join(dir, "secret.txt"), filepath.Join(pdir, "main.js")))
	v, err := vault.OpenFS(vault.DirFS(dir), "test", vault.Options{})
	must(err)
	ps, err := Load(v)
	must(err)
	if len(ps) != 1 || !strings.Contains(ps[0].Error, "is a link") {
		t.Fatalf("symlink: %+v", ps)
	}
	if _, err := ReadCode(v, "link"); !errors.Is(err, ErrBroken) {
		t.Errorf("ReadCode: %v", err)
	}
}
