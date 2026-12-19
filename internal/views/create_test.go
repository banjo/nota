package views

import (
	"errors"
	"testing"

	"github.com/goccy/go-yaml"

	"github.com/banjo/nota/internal/vault"
)

func readView(t *testing.T, v *vault.Vault, rel string) string {
	t.Helper()
	b, err := v.ReadFile(rel)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestCreate(t *testing.T) {
	v, _ := setup(t)
	vw, err := Create(v, Spec{
		Name:    "Reading list",
		Where:   map[string]any{"type": "book", "year": float64(2026), "owned": true},
		Sort:    "updated desc",
		Layout:  LayoutBoard,
		GroupBy: "shelf",
	})
	if err != nil {
		t.Fatal(err)
	}
	if vw.ID != "reading-list" || vw.File != ".nota/views/reading-list.yaml" || vw.GroupBy != "shelf" || !vw.IsBoard() {
		t.Errorf("view %+v", vw)
	}
	want := "name: Reading list\nwhere:\n  owned: true\n  type: book\n  year: 2026\nsort: updated desc\nlayout: board\ngroup_by: shelf\n"
	if got := readView(t, v, vw.File); got != want {
		t.Errorf("file:\n%s\nwant:\n%s", got, want)
	}
	vs, err := Load(v)
	if err != nil {
		t.Fatal(err)
	}
	if got, ok := Find(vs, "Reading list"); !ok || got.Where["year"] == nil {
		t.Errorf("loaded %+v %v", got, ok)
	}

	// Same name: refused. Another name with the same slug: -2.
	if _, err := Create(v, Spec{Name: "reading LIST"}); !errors.Is(err, vault.ErrExists) {
		t.Errorf("same name: %v", err)
	}
	vw2, err := Create(v, Spec{Name: "Reading-list!", Tag: "books"})
	if err != nil || vw2.ID != "reading-list-2" {
		t.Fatalf("second: %+v %v", vw2, err)
	}
	if got := readView(t, v, vw2.File); got != "name: \"Reading-list!\"\ntag: books\n" {
		t.Errorf("second file:\n%s", got)
	}
	// Names in any script keep their letters.
	if vw3, err := Create(v, Spec{Name: "Läslista 2027"}); err != nil || vw3.ID != "läslista-2027" {
		t.Errorf("non-ASCII: %+v %v", vw3, err)
	}

	// What Parse refuses is invalid and writes nothing.
	for _, s := range []Spec{
		{Name: ""},
		{Name: "No key", Layout: LayoutBoard},
		{Name: "Bad sort", Sort: "sideways"},
		{Name: "Bad where", Where: map[string]any{"x": []any{"a"}}},
	} {
		if _, err := Create(v, s); !errors.Is(err, vault.ErrInvalidPath) {
			t.Errorf("Create(%+v) = %v, want invalid", s, err)
		}
	}
	if v.FileExists(".nota/views/no-key.yaml") {
		t.Error("a refused view was written")
	}
}

func TestSetLayout(t *testing.T) {
	v, _ := setup(t)
	const orig = "# My plans\nname: Plans\nicon: list-check\n# what counts\nwhere: { type: plan }   # inline\nsort: updated desc\n"
	write(t, v.Root(), ".nota/views/plans.yaml", orig)

	vw, err := SetLayout(v, "plans", LayoutBoard, "status")
	if err != nil {
		t.Fatal(err)
	}
	if !vw.IsBoard() || vw.GroupBy != "status" || vw.ID != "plans" {
		t.Errorf("board %+v", vw)
	}
	board := "# My plans\nname: Plans\nicon: list-check\nlayout: board\ngroup_by: status\n# what counts\nwhere: { type: plan }   # inline\nsort: updated desc\n"
	if got := readView(t, v, ".nota/views/plans.yaml"); got != board {
		t.Errorf("as board:\n%s\nwant:\n%s", got, board)
	}

	// A list: the layout line goes, group_by stays for next time.
	if vw, err = SetLayout(v, "Plans", LayoutList, ""); err != nil || vw.IsBoard() {
		t.Fatalf("list: %+v %v", vw, err)
	}
	list := "# My plans\nname: Plans\nicon: list-check\ngroup_by: status\n# what counts\nwhere: { type: plan }   # inline\nsort: updated desc\n"
	if got := readView(t, v, ".nota/views/plans.yaml"); got != list {
		t.Errorf("as list:\n%s\nwant:\n%s", got, list)
	}
	// Back to a board with the key the file has.
	if vw, err = SetLayout(v, "plans", LayoutBoard, ""); err != nil || !vw.IsBoard() {
		t.Fatalf("board again: %+v %v", vw, err)
	}

	// A board needs a key; unknown views and layouts are errors; nothing is written.
	before := readView(t, v, ".nota/views/drafts.yaml")
	if _, err := SetLayout(v, "drafts", LayoutBoard, ""); !errors.Is(err, vault.ErrInvalidPath) {
		t.Errorf("no group_by: %v", err)
	}
	if got := readView(t, v, ".nota/views/drafts.yaml"); got != before {
		t.Errorf("refused change was written:\n%s", got)
	}
	if _, err := SetLayout(v, "nope", LayoutBoard, "status"); !errors.Is(err, vault.ErrNotFound) {
		t.Errorf("missing view: %v", err)
	}
	if _, err := SetLayout(v, "drafts", "table", "status"); !errors.Is(err, vault.ErrInvalidPath) {
		t.Errorf("unknown layout: %v", err)
	}
}

func TestYAMLString(t *testing.T) {
	for in, want := range map[string]string{
		"board":         "board",
		"In progress":   "In progress",
		"updated desc":  "updated desc",
		"Läslista":      "Läslista",
		"tabler:pencil": `"tabler:pencil"`,
		"🏠":             `"🏠"`,
		"true":          `"true"`,
		"No":            `"No"`,
		"2026":          `"2026"`,
		"a  b":          `"a  b"`,
		" lead":         `" lead"`,
		"x #y":          `"x #y"`,
		"":              `""`,
	} {
		if got := yamlString(in); got != want {
			t.Errorf("yamlString(%q) = %s, want %s", in, got, want)
		}
		// What it writes reads back as the same string.
		var back map[string]string
		if err := yaml.Unmarshal([]byte("k: "+yamlString(in)), &back); err != nil || back["k"] != in {
			t.Errorf("%q reads back as %q (%v)", in, back["k"], err)
		}
	}
}
