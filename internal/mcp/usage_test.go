package mcp

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/banjo/nota/internal/index"
	"github.com/banjo/nota/internal/usage"
	"github.com/banjo/nota/internal/vault"
)

// connectLogged is connect with the tool calls logged to a usage log; it
// returns the log's path.
func connectLogged(t *testing.T, files map[string]string, mode usage.Mode) (*sdk.ClientSession, string) {
	t.Helper()
	v, err := vault.OpenFS(vault.NewMemFS(files), "mem", vault.Options{Now: func() time.Time { return now }})
	if err != nil {
		t.Fatal(err)
	}
	ix, err := index.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ix.Close() })
	path := filepath.Join(t.TempDir(), "usage.jsonl")
	svc := NewService(v, ix)
	svc.SetUsage(&Usage{Log: usage.New(path, mode, nil), Surface: usage.SurfaceMCPStdio, Session: "s1", Vault: "v1", Version: "test",
		Now: func() time.Time { return now }})
	srv := NewServer(svc, "test", nil)
	st, ct := sdk.NewInMemoryTransports()
	ctx := context.Background()
	ss, err := srv.Connect(ctx, st, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ss.Close() })
	cs, err := sdk.NewClient(&sdk.Implementation{Name: "e2e-agent"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cs.Close() })
	return cs, path
}

func readLog(t *testing.T, path string) []usage.Event {
	t.Helper()
	evs, err := usage.Read(path, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	return evs
}

func TestEveryToolTakesIntent(t *testing.T) {
	cs, _ := connect(t, nil)
	res, err := cs.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Tools) < 15 {
		t.Fatalf("only %d tools", len(res.Tools))
	}
	for _, tl := range res.Tools {
		props, _ := tl.InputSchema.(map[string]any)["properties"].(map[string]any)
		in, _ := props["intent"].(map[string]any)
		if in["type"] != "string" || in["description"] != IntentDescription {
			t.Errorf("%s: intent = %v", tl.Name, props["intent"])
		}
		if req, _ := tl.InputSchema.(map[string]any)["required"].([]any); containsAny(req, "intent") {
			t.Errorf("%s: intent is required", tl.Name)
		}
	}
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func containsAny(xs []any, s string) bool {
	for _, x := range xs {
		if x == s {
			return true
		}
	}
	return false
}

func TestToolCallsAreLogged(t *testing.T) {
	cs, path := connectLogged(t, map[string]string{"Plan.md": "# Plan\n\nzebrafish notes\n"}, usage.Meta)
	var out NotesOutput
	call(t, cs, "search_notes", map[string]any{"query": "zebrafish", "intent": "Find the plan the user asked about"}, &out)
	if out.Count != 1 {
		t.Fatalf("search with intent: %+v", out)
	}
	call(t, cs, "search_notes", map[string]any{"query": "nothing-here"}, &out)
	call(t, cs, "list_tags", map[string]any{"intent": "x"}, &struct{}{})
	if msg := toolError(t, cs, "read_note", map[string]any{"note": "Nope"}); msg == "" {
		t.Fatal("no error")
	}
	if res := callRaw(t, cs, "search_notes", map[string]any{"qurey": "typo"}); !res.IsError {
		t.Fatal("unknown argument accepted")
	}

	evs := readLog(t, path)
	if len(evs) != 5 {
		t.Fatalf("want 5 lines, got %d: %+v", len(evs), evs)
	}
	first := evs[0]
	if first.Cmd != "search_notes" || !first.OK || first.Intent != "Find the plan the user asked about" ||
		first.Agent != "e2e-agent" || first.Surface != usage.SurfaceMCPStdio || first.Session != "s1" ||
		first.Results == nil || *first.Results != 1 || first.Args != nil {
		t.Errorf("first line: %+v", first)
	}
	if evs[1].Intent != "" || evs[1].Results == nil || *evs[1].Results != 0 {
		t.Errorf("call without intent: %+v", evs[1])
	}
	if evs[2].Cmd != "list_tags" || evs[2].Results == nil {
		t.Errorf("list_tags: %+v", evs[2])
	}
	if evs[3].OK || evs[3].ErrorKind != "not_found" {
		t.Errorf("error line: %+v", evs[3])
	}
	if evs[4].OK || evs[4].ErrorKind != "invalid_arguments" {
		t.Errorf("rejected arguments: %+v", evs[4])
	}
	raw := readFile(t, path)
	if strings.Contains(raw, "zebrafish") || strings.Contains(raw, "Nope") {
		t.Errorf("argument values logged without full mode:\n%s", raw)
	}
}

func TestSendFeedback(t *testing.T) {
	cs, path := connectLogged(t, nil, usage.Meta)
	var out FeedbackOutput
	call(t, cs, "send_feedback", map[string]any{"message": "update_note cannot change one section", "tool": "update_note",
		"kind": "missing", "intent": "Fix a heading"}, &out)
	if !out.Recorded {
		t.Fatal("not recorded")
	}
	if msg := toolError(t, cs, "send_feedback", map[string]any{"message": "x", "kind": "rant"}); !strings.Contains(msg, "bug, missing, confusing, other") {
		t.Errorf("bad kind: %s", msg)
	}
	if msg := toolError(t, cs, "send_feedback", map[string]any{"message": " "}); !strings.Contains(msg, "message is empty") {
		t.Errorf("empty message: %s", msg)
	}
	evs := readLog(t, path)
	if len(evs) != 1 {
		t.Fatalf("want only the feedback line, got %+v", evs)
	}
	e := evs[0]
	if e.Type != usage.TypeFeedback || e.Message != "update_note cannot change one section" || e.Tool != "update_note" ||
		e.Kind != "missing" || e.Agent != "e2e-agent" {
		t.Errorf("feedback line %+v", e)
	}
}

func TestFullModeLogsArguments(t *testing.T) {
	cs, path := connectLogged(t, nil, usage.Full)
	var out NotesOutput
	call(t, cs, "search_notes", map[string]any{"query": "zebrafish", "intent": "i"}, &out)
	evs := readLog(t, path)
	args, _ := evs[0].Args.(map[string]any)
	if args["query"] != "zebrafish" || args["intent"] != nil {
		t.Errorf("args = %v", evs[0].Args)
	}
}
