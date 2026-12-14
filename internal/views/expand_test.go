package views

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestExpand(t *testing.T) {
	vw, err := Parse([]byte("name: Hubs\nwhere: { type: hub }\nsort: title asc\nexpand: folder\n"))
	if err != nil || vw.Expand != ExpandFolder {
		t.Fatalf("Parse: %+v %v", vw, err)
	}
	if vw, err := Parse([]byte("name: Plain\n")); err != nil || vw.Expand != "" {
		t.Fatalf("no expand: %+v %v", vw, err)
	}
	for _, src := range []string{"expand: tree\n", "expand: Folder\n", "expand: [folder]\n", "expand: true\n"} {
		_, err := Parse([]byte("name: X\n" + src))
		if err == nil || !strings.Contains(err.Error(), "expand") {
			t.Errorf("%q: error %v should name expand", src, err)
		}
	}
	// It does not change what matches, and Load keeps it.
	v, ix := setup(t)
	write(t, v.Root(), ".nota/views/drafts.yaml", "name: Drafts\nwhere: { status: draft }\nsort: updated desc\nexpand: folder\n")
	vs, err := Load(v)
	if err != nil {
		t.Fatal(err)
	}
	d, _ := Find(vs, "drafts")
	if d.Expand != "folder" {
		t.Fatalf("Load lost expand: %+v", d)
	}
	if got := eval(t, ix, d); len(got) != 2 {
		t.Fatalf("drafts %q", got)
	}
	b, _ := json.Marshal(d)
	if !strings.Contains(string(b), `"expand":"folder"`) {
		t.Errorf("json %s", b)
	}
	b, _ = json.Marshal(View{Name: "x"})
	if strings.Contains(string(b), "expand") {
		t.Errorf("empty expand in json: %s", b)
	}
}

// folder-notes.json is shared with the app (packages/app/tests/folder-notes.test.ts).
func TestIsFolderNote(t *testing.T) {
	b, err := os.ReadFile("testdata/folder-notes.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Path       string `json:"path"`
		FolderNote bool   `json:"folderNote"`
		Why        string `json:"why"`
	}
	if err := json.Unmarshal(b, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) < 10 {
		t.Fatalf("only %d cases", len(cases))
	}
	for _, c := range cases {
		if got := IsFolderNote(c.Path); got != c.FolderNote {
			t.Errorf("IsFolderNote(%q) = %v, want %v (%s)", c.Path, got, c.FolderNote, c.Why)
		}
	}
}
