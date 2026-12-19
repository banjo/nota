package views

import (
	"encoding/json"
	"os"
	"slices"
	"testing"

	"github.com/banjo/nota/internal/index"
)

// board.json is shared with the app (packages/app/src/board/group.test.ts).
func TestGroupBoard(t *testing.T) {
	b, err := os.ReadFile("testdata/board.json")
	if err != nil {
		t.Fatal(err)
	}
	type col struct {
		Kind      string   `json:"kind"`
		Value     string   `json:"value"`
		Label     string   `json:"label"`
		Notes     []string `json:"notes"`
		Droppable bool     `json:"droppable"`
	}
	var cases []struct {
		Why   string `json:"why"`
		View  View   `json:"view"`
		Notes []struct {
			Path       string         `json:"path"`
			Properties map[string]any `json:"properties"`
		} `json:"notes"`
		Want struct {
			Columns  []col `json:"columns"`
			Hidden   int   `json:"hidden"`
			ReadOnly bool  `json:"readOnly"`
		} `json:"want"`
	}
	if err := json.Unmarshal(b, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) == 0 {
		t.Fatal("no cases")
	}
	for _, c := range cases {
		var es []index.Entry
		for _, n := range c.Notes {
			es = append(es, index.Entry{Path: n.Path, Props: n.Properties})
		}
		got := GroupBoard(c.View, es)
		var cols []col
		for _, gc := range got.Columns {
			paths := []string{}
			for _, e := range gc.Notes {
				paths = append(paths, e.Path)
			}
			cols = append(cols, col{gc.Kind, gc.Value, gc.Label, paths, gc.Droppable})
		}
		if !slices.EqualFunc(cols, c.Want.Columns, func(a, b col) bool {
			return a.Kind == b.Kind && a.Value == b.Value && a.Label == b.Label && a.Droppable == b.Droppable && slices.Equal(a.Notes, b.Notes)
		}) || got.Hidden != c.Want.Hidden || got.ReadOnly != c.Want.ReadOnly {
			t.Errorf("%s:\ngot  %+v hidden %d readOnly %v\nwant %+v hidden %d readOnly %v",
				c.Why, cols, got.Hidden, got.ReadOnly, c.Want.Columns, c.Want.Hidden, c.Want.ReadOnly)
		}
	}
}
