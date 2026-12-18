package views

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/banjo/nota/internal/index"
	"github.com/banjo/nota/internal/vault"
)

func write(t *testing.T, root, rel, content string) {
	t.Helper()
	p := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func setup(t *testing.T) (*vault.Vault, *index.Index) {
	t.Helper()
	root := t.TempDir()
	write(t, root, "Projekt/A.md", "---\nstatus: draft\nupdated: 2026-11-01\ntags: [projekt/nota]\n---\nA\n")
	write(t, root, "Projekt/B.md", "---\nstatus: draft\nupdated: 2026-11-20\n---\nB #projekt\n")
	write(t, root, "C.md", "---\nstatus: done\npriority: 1\n---\nC\n")
	write(t, root, ".nota/views/drafts.yaml", "name: Drafts\nicon: pen\nwhere: { status: draft }\nsort: updated desc\n")
	write(t, root, ".nota/views/projekt.yml", "name: Projekt\ntag: projekt\nfolder: Projekt\nlimit: 1\nsort: title\n")
	write(t, root, ".nota/views/prio.yaml", "where:\n  priority: 1\n")
	write(t, root, ".nota/views/README.md", "not a view")
	v, err := vault.Open(root, vault.Options{})
	if err != nil {
		t.Fatal(err)
	}
	ix, err := index.OpenVault(v)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ix.Close() })
	if _, err := ix.Sync(v); err != nil {
		t.Fatal(err)
	}
	return v, ix
}

func eval(t *testing.T, ix *index.Index, vw View) []string {
	t.Helper()
	es, err := Eval(ix, vw)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, e := range es {
		out = append(out, e.Path)
	}
	return out
}

func TestLoadAndEval(t *testing.T) {
	v, ix := setup(t)
	vs, err := Load(v)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, vw := range vs {
		names = append(names, vw.ID+":"+vw.Name)
	}
	if !slices.Equal(names, []string{"drafts:Drafts", "prio:prio", "projekt:Projekt"}) {
		t.Fatalf("views %q", names)
	}
	drafts, ok := Find(vs, "DRAFTS")
	if !ok || drafts.Icon != "pen" || drafts.File != ".nota/views/drafts.yaml" {
		t.Fatalf("find: %+v %v", drafts, ok)
	}
	if got := eval(t, ix, drafts); !slices.Equal(got, []string{"Projekt/B.md", "Projekt/A.md"}) {
		t.Fatalf("drafts %q", got)
	}
	p, _ := Find(vs, "projekt")
	if got := eval(t, ix, p); !slices.Equal(got, []string{"Projekt/A.md"}) {
		t.Fatalf("projekt %q", got)
	}
	prio, _ := Find(vs, "prio")
	if got := eval(t, ix, prio); !slices.Equal(got, []string{"C.md"}) {
		t.Fatalf("prio %q", got)
	}
	if _, ok := Find(vs, "nope"); ok {
		t.Fatal("found missing view")
	}
}

func TestInvalidViews(t *testing.T) {
	for name, src := range map[string]string{
		"bad sort":      "name: X\nsort: sideways\n",
		"list in where": "name: X\nwhere: { tags: [a, b] }\n",
		"broken yaml":   "name: [x\n",
	} {
		if _, err := Parse([]byte(src)); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	v, _ := setup(t)
	write(t, v.Root(), ".nota/views/zbroken.yaml", "sort: sideways\n")
	if _, err := Load(v); err == nil || !strings.Contains(err.Error(), "zbroken.yaml") {
		t.Fatalf("Load error should name the file: %v", err)
	}
}

func TestNoViewsDir(t *testing.T) {
	v, err := vault.Open(t.TempDir(), vault.Options{})
	if err != nil {
		t.Fatal(err)
	}
	vs, err := Load(v)
	if err != nil || len(vs) != 0 {
		t.Fatalf("%v %v", vs, err)
	}
}

func TestSetIcon(t *testing.T) {
	v, _ := setup(t)
	read := func(rel string) string {
		t.Helper()
		b, err := v.ReadFile(rel)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	vw, err := SetIcon(v, "drafts", "tabler:pencil", "blue")
	if err != nil {
		t.Fatal(err)
	}
	if vw.Icon != "tabler:pencil" || vw.Color != "blue" || vw.ID != "drafts" {
		t.Errorf("view %+v", vw)
	}
	if got, want := read(".nota/views/drafts.yaml"), "name: Drafts\nicon: \"tabler:pencil\"\ncolor: \"blue\"\nwhere: { status: draft }\nsort: updated desc\n"; got != want {
		t.Errorf("drafts.yaml:\n%s\nwant:\n%s", got, want)
	}
	if _, err := SetIcon(v, "Drafts", "", ""); err != nil {
		t.Fatal(err)
	}
	if got, want := read(".nota/views/drafts.yaml"), "name: Drafts\nwhere: { status: draft }\nsort: updated desc\n"; got != want {
		t.Errorf("removed:\n%s", got)
	}
	if _, err := SetIcon(v, "prio", "🏠", ""); err != nil {
		t.Fatal(err)
	}
	if got := read(".nota/views/prio.yaml"); got != "icon: \"🏠\"\nwhere:\n  priority: 1\n" {
		t.Errorf("prio.yaml:\n%s", got)
	}
	for _, c := range [][3]string{{"nope", "house", ""}, {"drafts", "lucide:nope", ""}, {"drafts", "house", "teal"}} {
		if _, err := SetIcon(v, c[0], c[1], c[2]); err == nil {
			t.Errorf("SetIcon(%q) = nil, want an error", c)
		}
	}
}

func TestUnknownKeysWarn(t *testing.T) {
	vw, err := Parse([]byte("name: X\nfilter: y\nwhere: { status: draft }\nswimlanes: parent\n" +
		"layout: board\ngroup_by: status\ncolumns:\n  - draft\n  - { value: active, label: In progress, wip: 3 }\n"))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{`unknown key "filter" (ignored)`, `unknown key "swimlanes" (ignored)`, `columns[1]: unknown key "wip" (ignored)`}
	if !slices.Equal(vw.Warnings, want) {
		t.Fatalf("warnings %q", vw.Warnings)
	}
	if vw.Name != "X" || vw.Where["status"] != "draft" {
		t.Fatalf("known keys lost: %+v", vw)
	}
	// A known file has no warnings.
	vw, err = Parse([]byte("name: Hubs\nicon: compass\nwhere: { type: hub }\nsort: title asc\nexpand: folder\n"))
	if err != nil || vw.Warnings != nil {
		t.Fatalf("%v %q", err, vw.Warnings)
	}
}

func TestBoardKeys(t *testing.T) {
	vw, err := Parse([]byte("name: Plans\nwhere: { type: plan }\nlayout: board\ngroup_by: status\n" +
		"columns:\n  - draft\n  - { value: active, label: In progress }\n  - 3\nhidden: [dropped, none]\ncard: [parent, progress, owner]\n"))
	if err != nil {
		t.Fatal(err)
	}
	if !vw.IsBoard() || vw.GroupBy != "status" {
		t.Fatalf("%+v", vw)
	}
	if !slices.Equal(vw.Columns, []Column{{Value: "draft"}, {Value: "active", Label: "In progress"}, {Value: "3"}}) {
		t.Fatalf("columns %+v", vw.Columns)
	}
	if !slices.Equal(vw.Hidden, Values{"dropped", "none"}) || !slices.Equal(vw.Card, []string{"parent", "progress", "owner"}) {
		t.Fatalf("hidden %q card %q", vw.Hidden, vw.Card)
	}
	if vw, err := Parse([]byte("name: L\nlayout: list\n")); err != nil || vw.IsBoard() {
		t.Fatalf("list: %v", err)
	}
	for name, c := range map[string]struct{ src, key string }{
		"board without group_by": {"name: X\nlayout: board\n", "group_by"},
		"unknown layout":         {"name: X\nlayout: kanban\ngroup_by: status\n", "layout"},
		"column twice":           {"name: X\nlayout: board\ngroup_by: status\ncolumns: [draft, Draft]\n", "columns"},
		"reserved column":        {"name: X\nlayout: board\ngroup_by: status\ncolumns: [none]\n", "columns"},
		"empty column":           {"name: X\nlayout: board\ngroup_by: status\ncolumns: [\"\"]\n", "columns[0]"},
		"column list":            {"name: X\nlayout: board\ngroup_by: status\ncolumns: [[a]]\n", "column"},
		"card twice":             {"name: X\ncard: [tags, Tags]\n", "card"},
		"empty card item":        {"name: X\ncard: [\"\"]\n", "card[0]"},
		"hidden map":             {"name: X\nhidden: [{a: b}]\n", "hidden"},
	} {
		_, err := Parse([]byte(c.src))
		if err == nil || !strings.Contains(err.Error(), c.key) {
			t.Errorf("%s: error %v should name %q", name, err, c.key)
		}
	}
}

func TestLoadWarnings(t *testing.T) {
	v, _ := setup(t)
	write(t, v.Root(), ".nota/views/future.yaml", "name: Future\nlanes: parent\n")
	vs, err := Load(v)
	if err != nil {
		t.Fatal(err)
	}
	f, ok := Find(vs, "future")
	if !ok || !slices.Equal(f.Warnings, []string{`unknown key "lanes" (ignored)`}) {
		t.Fatalf("%+v", f)
	}
}
