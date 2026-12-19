package main

import (
	"slices"
	"testing"

	"github.com/banjo/nota/internal/views"
)

func TestCreateViewAndSetLayout(t *testing.T) {
	s, dir, changed := testVault(t, map[string]string{
		"Plans/A.md": "---\ntype: plan\nstatus: active\n---\n# A\n",
		"Plans/B.md": "---\ntype: plan\n---\n# B\n",
	})
	vi, err := s.CreateView(views.Spec{Name: "Plans", Where: map[string]any{"type": "plan"}, Layout: "board", GroupBy: "status"})
	if err != nil {
		t.Fatal(err)
	}
	if vi.ID != "plans" || vi.Layout != "board" || vi.GroupBy != "status" || vi.Count != 2 || vi.File != ".nota/views/plans.yaml" {
		t.Fatalf("created %+v", vi)
	}
	if got := read(t, dir, ".nota/views/plans.yaml"); got != "name: \"Plans\"\nwhere:\n  type: \"plan\"\nlayout: \"board\"\ngroup_by: \"status\"\n" {
		t.Fatalf("file:\n%s", got)
	}
	if c := changed(); !slices.Contains(c, viewsDir) {
		t.Fatalf("changes = %v", c)
	}
	vi, err = s.SetViewLayout("plans", "list", "")
	if err != nil || vi.Layout != "" || vi.GroupBy != "status" || vi.Count != 2 {
		t.Fatalf("as list: %+v %v", vi, err)
	}
	if _, err := s.SetViewLayout("nope", "board", "status"); err == nil {
		t.Fatal("missing view: no error")
	}
}
