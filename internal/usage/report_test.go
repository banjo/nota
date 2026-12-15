package usage

import (
	"bytes"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"testing"
	"time"
)

var update = flag.Bool("update", false, "rewrite the golden files in testdata")

var fixtureNow = time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)

// golden renders the report of testdata/<name>.jsonl (window 7d before
// fixtureNow) and compares it with testdata/<name>.golden.
func golden(t *testing.T, name string) Report {
	t.Helper()
	since, err := ParseSince("7d", fixtureNow)
	if err != nil {
		t.Fatal(err)
	}
	evs, err := Read(filepath.Join("testdata", name+".jsonl"), since)
	if err != nil {
		t.Fatal(err)
	}
	r := Summarize(evs, since)
	var b bytes.Buffer
	Render(&b, r, "")
	want := filepath.Join("testdata", name+".golden")
	if *update {
		if err := os.WriteFile(want, b.Bytes(), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	w, err := os.ReadFile(want)
	if err != nil {
		t.Fatal(err)
	}
	if b.String() != string(w) {
		t.Errorf("%s: got\n%s\nwant\n%s", name, b.String(), w)
	}
	return r
}

func TestSummary(t *testing.T) {
	r := golden(t, "summary")
	if r.Calls != 9 || r.ZeroResultSearches != 2 || r.Searches != 3 || r.WithIntent != 4 || len(r.Feedback) != 2 {
		t.Errorf("report: %+v", r)
	}
	if r.Feedback[0].Kind != "missing" {
		t.Errorf("feedback not newest first: %+v", r.Feedback)
	}
	if _, err := json.Marshal(r); err != nil {
		t.Fatal(err)
	}
}

func TestSummaryOfNothing(t *testing.T) {
	r := Summarize(nil, fixtureNow)
	var b bytes.Buffer
	Render(&b, r, "/x/usage.jsonl")
	want := "Usage since 2026-12-14 12:00 UTC: 0 calls in 0 sessions\nLog: /x/usage.jsonl (NOTA_USAGE=off turns it off)\n\nNo calls in this window.\n"
	if b.String() != want {
		t.Errorf("got %q", b.String())
	}
	j, _ := json.Marshal(r)
	if !bytes.Contains(j, []byte(`"commands":[]`)) || !bytes.Contains(j, []byte(`"patterns":[]`)) {
		t.Errorf("empty lists must be [] in JSON: %s", j)
	}
}
