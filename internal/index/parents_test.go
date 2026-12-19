package index

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/banjo/nota/internal/vault"
)

func TestTasksAndParents(t *testing.T) {
	root := t.TempDir()
	files := map[string]string{
		"Work/Work.md":               "# Work hub\n",
		"Work/Plans/Board plan.md":   "# Board plan\n- [ ] a\n- [x] b\n- [-] c\n- [/] d\n```\n- [ ] code\n```\n",
		"Work/Plans/Plans.md":        "# Plans\n",
		"Work/Site/Deep/Note.md":     "# Deep\n",
		"Work/Site/site.md":          "# The site\nbody\n",
		"Home/List.md":               "- [x] milk\n",
		"Root.md":                    "- plain\n",
		"Home/Garden/Sub/Leaf.md":    "leaf\n",
		"Home/Garden/Garden plan.md": "not a folder note\n",
		"Elsewhere/Work.md":          "same name as a hub, other folder\n",
	}
	for rel, body := range files {
		p := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	v, err := vault.Open(root, vault.Options{})
	if err != nil {
		t.Fatal(err)
	}
	ix, err := OpenVault(v)
	if err != nil {
		t.Fatal(err)
	}
	defer ix.Close()
	if _, err := ix.Sync(v); err != nil {
		t.Fatal(err)
	}
	es, err := ix.Query(Query{})
	if err != nil {
		t.Fatal(err)
	}
	type got struct {
		parent, title string
		tasks         *TaskCount
	}
	by := map[string]got{}
	for _, e := range es {
		g := got{tasks: e.Tasks}
		if e.Parent != nil {
			g.parent, g.title = e.Parent.Path, e.Parent.Title
		}
		by[e.Path] = g
	}
	want := map[string]got{
		"Work/Work.md":               {},                                // a top folder note has no parent
		"Work/Plans/Plans.md":        {"Work/Work.md", "Work hub", nil}, // a folder note's parent is the next one up
		"Work/Plans/Board plan.md":   {"Work/Plans/Plans.md", "Plans", &TaskCount{Open: 2, Done: 1}},
		"Work/Site/Deep/Note.md":     {"Work/Site/site.md", "The site", nil}, // nearest ancestor, case-insensitive
		"Work/Site/site.md":          {"Work/Work.md", "Work hub", nil},
		"Home/List.md":               {"", "", &TaskCount{Done: 1}},
		"Root.md":                    {},
		"Home/Garden/Sub/Leaf.md":    {},
		"Home/Garden/Garden plan.md": {},
		"Elsewhere/Work.md":          {},
	}
	for p, w := range want {
		g, ok := by[p]
		if !ok {
			t.Errorf("%s missing", p)
			continue
		}
		if g.parent != w.parent || g.title != w.title || (g.tasks == nil) != (w.tasks == nil) || (g.tasks != nil && *g.tasks != *w.tasks) {
			t.Errorf("%s: parent %q %q tasks %+v, want %q %q %+v", p, g.parent, g.title, g.tasks, w.parent, w.title, w.tasks)
		}
	}
	e, err := ix.Get("Work/Plans/Board plan.md")
	if err != nil || e.Parent == nil || e.Parent.Path != "Work/Plans/Plans.md" || e.Tasks == nil || e.Tasks.Open != 2 {
		t.Fatalf("Get: %+v %v", e, err)
	}
}
