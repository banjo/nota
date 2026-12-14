package server

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/banjo/nota/internal/usage"
)

func TestHTTPMCPUsage(t *testing.T) {
	// Off by default: no log.
	e := newEnv(t, Config{})
	tok := e.user("anton@example.com")
	if st, _, _ := e.put(tok, "Plan.md", 0, "# Plan\n\nzebrafish\n"); st != 200 {
		t.Fatal(st)
	}
	cs, err := e.mcpSession(tok, "")
	if err != nil {
		t.Fatal(err)
	}
	var found struct{ Count int }
	tool(t, cs, "search_notes", map[string]any{"query": "zebrafish"}, &found)

	path := filepath.Join(t.TempDir(), "usage.jsonl")
	e = newEnv(t, Config{Usage: usage.New(path, usage.Meta, nil), Version: "test"})
	tok = e.user("anton@example.com")
	if st, _, _ := e.put(tok, "Plan.md", 0, "# Plan\n\nzebrafish\n"); st != 200 {
		t.Fatal(st)
	}
	cs, err = e.mcpSession(tok, "")
	if err != nil {
		t.Fatal(err)
	}
	tool(t, cs, "search_notes", map[string]any{"query": "zebrafish", "intent": "Find the plan"}, &found)
	tool(t, cs, "list_tags", map[string]any{}, &struct{}{})
	evs, err := usage.Read(path, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	if len(evs) != 2 {
		t.Fatalf("want 2 lines, got %+v", evs)
	}
	ev := evs[0]
	if ev.Surface != usage.SurfaceMCPHTTP || ev.Cmd != "search_notes" || ev.Intent != "Find the plan" || ev.Agent != "test" ||
		len(ev.User) != 12 || ev.Session == "" || ev.Session != evs[1].Session || ev.Vault == "" || ev.Results == nil || *ev.Results != 1 {
		t.Errorf("line %+v", ev)
	}
	raw, _ := usage.Read(path, time.Time{})
	for _, r := range raw {
		for _, s := range []string{r.User, r.Session, r.Vault} {
			if strings.Contains(s, "anton") || strings.Contains(s, "main") || strings.Contains(s, "dev-") {
				t.Errorf("not hashed: %+v", r)
			}
		}
	}
}
