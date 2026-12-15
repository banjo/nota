package usage

import "testing"

// Each fixture holds one pattern's hits and near misses; the golden file
// is the rendered report.
func TestPatterns(t *testing.T) {
	for name, want := range map[string]map[string]int{
		"help_then_error": {PatternHelpThenError: 2, PatternRepeated: 1},
		"repeated":        {PatternRepeated: 1},
		"ambiguous_retry": {PatternAmbiguousRetry: 2, PatternRepeated: 1},
		"read_no_write":   {PatternReadNoWrite: 2},
	} {
		t.Run(name, func(t *testing.T) {
			r := golden(t, name)
			got := map[string]int{}
			for _, g := range r.Patterns {
				got[g.Kind] = g.Count
			}
			if len(got) != len(want) {
				t.Errorf("patterns %v, want %v", got, want)
			}
			for k, n := range want {
				if got[k] != n {
					t.Errorf("%s: %d hits, want %d", k, got[k], n)
				}
			}
		})
	}
}

func TestSessionsSplitOnIdle(t *testing.T) {
	evs, err := Read("testdata/read_no_write.jsonl", fixtureNow.AddDate(0, 0, -7))
	if err != nil {
		t.Fatal(err)
	}
	ss := Sessions(evs)
	if len(ss) != 4 {
		t.Fatalf("want 4 sessions, got %d", len(ss))
	}
	if len(ss[0].Calls) != 2 || len(ss[1].Calls) != 2 || ss[0].ID == ss[1].ID {
		t.Errorf("idle split: %+v", ss[:2])
	}
}
