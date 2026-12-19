package views

import (
	"sort"
	"strings"

	"github.com/banjo/nota/internal/index"
	"github.com/banjo/nota/internal/vault"
)

// Board column kinds.
const (
	// KindNone is the No status column: notes without the group_by key.
	KindNone = "none"
	// KindValue is a column for one value.
	KindValue = "value"
	// KindOther holds values outside the configured columns.
	KindOther = "other"
)

// BoardColumn is one column of a grouped board.
type BoardColumn struct {
	// Kind is KindNone, KindValue or KindOther.
	Kind string `json:"kind"`
	// Value is the column's value (configured, or as the first note has
	// it), "" for No status and Other.
	Value string `json:"value"`
	// Label is the column's label, else its value, "No status" or "Other".
	Label string `json:"label"`
	// Notes are the column's notes in the view's order.
	Notes []index.Entry `json:"notes"`
	// Droppable reports whether a card can be moved into the column:
	// not Other, and not on a read-only board.
	Droppable bool `json:"droppable"`
}

// Board is a view's notes grouped into columns.
type Board struct {
	Columns []BoardColumn `json:"columns"`
	// Hidden counts the notes left out by the view's hidden values.
	Hidden int `json:"hidden"`
	// ReadOnly is true when a note holds a list under group_by: a move
	// would rewrite the whole list, so cards cannot be moved.
	ReadOnly bool `json:"read_only"`
}

// GroupBoard groups a view's notes (in the view's order, as Eval returns
// them) by the view's GroupBy key. Columns: No status first (unless
// hidden: [none]), then the configured columns that are not hidden, in
// order and empty or not, or the values
// found A–Z ignoring case, then Other when columns are configured and some
// note's value has none. Values compare trimmed, NFC and ignoring case.
// A list value goes to its first value that has a column (the first value
// when no columns are configured; Other when none has one); an empty list
// is no value; a note with any hidden value is hidden.
//
// packages/app/src/board/group.ts is the same function; both are tested
// against testdata/board.json.
func GroupBoard(vw View, es []index.Entry) Board {
	hidden := map[string]bool{}
	for _, h := range vw.Hidden {
		hidden[foldValue(h)] = true
	}
	b := Board{}
	noneCol := BoardColumn{Kind: KindNone, Label: "No status", Notes: []index.Entry{}}
	other := BoardColumn{Kind: KindOther, Label: "Other", Notes: []index.Entry{}}
	var cols []*BoardColumn
	byKey := map[string]*BoardColumn{}
	for _, c := range vw.Columns {
		v := vault.NFC(strings.TrimSpace(c.Value))
		k := foldValue(v)
		if k == "" || byKey[k] != nil || k == NoneValue || hidden[k] {
			continue
		}
		label := c.Label
		if label == "" {
			label = v
		}
		col := &BoardColumn{Kind: KindValue, Value: v, Label: label, Notes: []index.Entry{}}
		byKey[k] = col
		cols = append(cols, col)
	}
	configured := len(cols) > 0
	for _, e := range es {
		vals, list := groupValues(e.Props, vw.GroupBy)
		if list {
			b.ReadOnly = true
		}
		if len(vals) == 0 {
			if hidden[NoneValue] {
				b.Hidden++
			} else {
				noneCol.Notes = append(noneCol.Notes, e)
			}
			continue
		}
		hide := false
		for _, v := range vals {
			if hidden[foldValue(v)] {
				hide = true
			}
		}
		if hide {
			b.Hidden++
			continue
		}
		if configured {
			var into *BoardColumn
			for _, v := range vals {
				if c := byKey[foldValue(v)]; c != nil {
					into = c
					break
				}
			}
			if into == nil {
				other.Notes = append(other.Notes, e)
			} else {
				into.Notes = append(into.Notes, e)
			}
			continue
		}
		k := foldValue(vals[0])
		c := byKey[k]
		if c == nil {
			c = &BoardColumn{Kind: KindValue, Value: vals[0], Label: vals[0], Notes: []index.Entry{}}
			byKey[k] = c
			cols = append(cols, c)
		}
		c.Notes = append(c.Notes, e)
	}
	if !configured {
		sort.SliceStable(cols, func(i, j int) bool {
			a, b := foldValue(cols[i].Value), foldValue(cols[j].Value)
			if a != b {
				return a < b
			}
			return cols[i].Value < cols[j].Value
		})
	}
	if !hidden[NoneValue] {
		b.Columns = append(b.Columns, noneCol)
	}
	for _, c := range cols {
		b.Columns = append(b.Columns, *c)
	}
	if configured && len(other.Notes) > 0 {
		b.Columns = append(b.Columns, other)
	}
	for i := range b.Columns {
		b.Columns[i].Droppable = b.Columns[i].Kind != KindOther && !b.ReadOnly
	}
	return b
}

// groupValues returns a note's values under key, trimmed and NFC, empty
// ones left out; list reports whether the value is a list.
func groupValues(props map[string]any, key string) (vals []string, list bool) {
	add := func(x any) {
		if s, ok := scalar(x); ok {
			if s = vault.NFC(strings.TrimSpace(s)); s != "" {
				vals = append(vals, s)
			}
		}
	}
	switch x := props[key].(type) {
	case []any:
		for _, it := range x {
			add(it)
		}
		return vals, true
	default:
		add(x)
	}
	return vals, false
}
