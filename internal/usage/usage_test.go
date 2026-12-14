package usage

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func lines(t *testing.T, path string) []map[string]any {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var out []map[string]any
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		var m map[string]any
		if err := json.Unmarshal(sc.Bytes(), &m); err != nil {
			t.Fatalf("line %q: %v", sc.Text(), err)
		}
		out = append(out, m)
	}
	return out
}

func TestAppendWritesOneLine(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state", "nota", "usage.jsonl") // directory made on demand
	l := New(path, Meta, nil)
	n := 3
	l.Append(Event{TS: time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC), Surface: SurfaceCLI, Cmd: "nota search",
		Flags: []string{"json"}, OK: true, DurationMS: 1.23456, Results: &n, Args: []string{"secret query"}})
	ls := lines(t, path)
	if len(ls) != 1 {
		t.Fatalf("want 1 line, got %d", len(ls))
	}
	got := ls[0]
	if got["cmd"] != "nota search" || got["results"] != 3.0 || got["duration_ms"] != 1.23 || got["ok"] != true {
		t.Errorf("line = %v", got)
	}
	if _, ok := got["args"]; ok {
		t.Errorf("args logged without full mode: %v", got)
	}
	if st, _ := os.Stat(path); st.Mode().Perm() != 0o600 {
		t.Errorf("mode = %v", st.Mode())
	}
}

func TestModes(t *testing.T) {
	dir := t.TempDir()
	off := filepath.Join(dir, "off.jsonl")
	New(off, Off, nil).Append(Event{Cmd: "x"})
	var nilLogger *Logger
	nilLogger.Append(Event{Cmd: "x"})
	if _, err := os.Stat(off); !os.IsNotExist(err) {
		t.Errorf("off wrote a log: %v", err)
	}
	full := filepath.Join(dir, "full.jsonl")
	New(full, Full, nil).Append(Event{Cmd: "x", Args: map[string]string{"query": "q"}})
	if ls := lines(t, full); ls[0]["args"] == nil {
		t.Errorf("full mode dropped args: %v", ls[0])
	}

	f := false
	t.Setenv(EnvUsage, "")
	if m := ModeFromEnv(&f); m != Off {
		t.Errorf("config usage=false: %v", m)
	}
	if m := ModeFromEnv(nil); m != Meta {
		t.Errorf("default: %v", m)
	}
	t.Setenv(EnvUsage, "full")
	if m := ModeFromEnv(&f); m != Full {
		t.Errorf("env wins over config: %v", m)
	}
	t.Setenv(EnvUsage, "off")
	if Open(nil, nil) != nil {
		t.Error("Open with NOTA_USAGE=off returned a logger")
	}
}

func TestPath(t *testing.T) {
	t.Setenv(EnvFile, "")
	t.Setenv("XDG_STATE_HOME", "/x/state")
	if p, _ := Path(); p != filepath.Join("/x/state", "nota", "usage.jsonl") {
		t.Errorf("xdg: %s", p)
	}
	t.Setenv("XDG_STATE_HOME", "")
	t.Setenv("HOME", "/home/u")
	if p, _ := Path(); p != filepath.Join("/home/u", ".local", "state", "nota", "usage.jsonl") {
		t.Errorf("home: %s", p)
	}
	t.Setenv(EnvFile, "/tmp/u.jsonl")
	if p, _ := Path(); p != "/tmp/u.jsonl" {
		t.Errorf("override: %s", p)
	}
}

func TestRotation(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.jsonl")
	l := New(path, Meta, nil)
	l.SetMaxSize(300)
	for i := range 10 {
		l.Append(Event{TS: time.Date(2026, 12, 14, 10, i, 0, 0, time.UTC), Surface: SurfaceCLI, Cmd: "nota ls", OK: true})
	}
	cur, old := lines(t, path), lines(t, path+".1")
	if len(cur) == 0 || len(old) == 0 || len(cur)+len(old) > 10 {
		t.Fatalf("cur %d old %d", len(cur), len(old))
	}
	if st, _ := os.Stat(path); st.Size() > 300 {
		t.Errorf("log not rotated: %d bytes", st.Size())
	}
	evs, err := Read(path, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	if len(evs) != len(cur)+len(old) || !evs[len(evs)-1].TS.Equal(time.Date(2026, 12, 14, 10, 9, 0, 0, time.UTC)) {
		t.Errorf("Read: %d events, last %v", len(evs), evs[len(evs)-1].TS)
	}
	if err := Clear(path); err != nil {
		t.Fatal(err)
	}
	if evs, _ := Read(path, time.Time{}); len(evs) != 0 {
		t.Errorf("after Clear: %d events", len(evs))
	}
}

// Separate loggers stand for separate processes: each line must still
// arrive whole.
func TestConcurrentAppends(t *testing.T) {
	path := filepath.Join(t.TempDir(), "usage.jsonl")
	const writers, each = 8, 50
	intent := strings.Repeat("long intent text ", 40)
	var wg sync.WaitGroup
	for w := range writers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			l := New(path, Meta, nil)
			for i := range each {
				l.Append(Event{Surface: SurfaceCLI, Cmd: "nota ls", OK: true, Intent: intent, PPID: w*1000 + i})
			}
		}()
	}
	wg.Wait()
	if ls := lines(t, path); len(ls) != writers*each {
		t.Fatalf("want %d lines, got %d", writers*each, len(ls))
	}
}

func TestWriteErrorIsSwallowed(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "file")
	if err := os.WriteFile(file, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	New(filepath.Join(file, "usage.jsonl"), Meta, nil).Append(Event{Cmd: "x"}) // must not panic
}

func TestDetectAgent(t *testing.T) {
	cases := []struct {
		env  map[string]string
		tty  bool
		want string
	}{
		{map[string]string{"NOTA_AGENT": "my-bot", "CLAUDECODE": "1"}, false, "my-bot"},
		{map[string]string{"CLAUDECODE": "1", "AI_AGENT": "hermes-agent"}, false, "claude-code"},
		{map[string]string{"CODEX_THREAD_ID": "t1"}, false, "codex"},
		{map[string]string{"CODEX_SANDBOX": "seatbelt"}, false, "codex"},
		{map[string]string{"CURSOR_AGENT": "1"}, false, "cursor"},
		{map[string]string{"OPENCODE": "1"}, true, "opencode"},
		{map[string]string{"AI_AGENT": "hermes-agent"}, false, "hermes-agent"},
		{map[string]string{"AI_AGENT": "a b"}, true, "human"},
		{map[string]string{}, true, "human"},
		{map[string]string{"CLAUDECODE": "0"}, false, "unknown"},
	}
	for _, c := range cases {
		got := DetectAgent(func(k string) string { return c.env[k] }, c.tty)
		if got != c.want {
			t.Errorf("%v tty=%v: got %q, want %q", c.env, c.tty, got, c.want)
		}
	}
	env := map[string]string{"OPENCODE_SESSION_ID": "s1"}
	if s := DetectSession(func(k string) string { return env[k] }); s == "" || s == "s1" {
		t.Errorf("agent session id not hashed: %q", s)
	}
	env[EnvSession] = "mine"
	if s := DetectSession(func(k string) string { return env[k] }); s != "mine" {
		t.Errorf("NOTA_SESSION: %q", s)
	}
}

// BenchmarkAppend is the cost the log adds to one command: open, append
// one line, close.
func BenchmarkAppend(b *testing.B) {
	l := New(filepath.Join(b.TempDir(), "usage.jsonl"), Meta, nil)
	n := 12
	for b.Loop() {
		l.Append(Event{Surface: SurfaceCLI, Cmd: "nota ls", Flags: []string{"json"}, OK: true, DurationMS: 3, Results: &n,
			Agent: "claude-code", Intent: "File the meeting notes", Vault: "31506bd92918", Version: "dev"})
	}
}

func TestDevNullIsNotATerminal(t *testing.T) {
	f, err := os.OpenFile(os.DevNull, os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if IsTerminal(f) {
		t.Error("/dev/null counted as a terminal")
	}
}

func TestVaultIDIsShortAndStable(t *testing.T) {
	a, b := VaultID("/home/u/Notes"), VaultID("/home/u/Notes/")
	if a != b || len(a) != 12 || strings.Contains(a, "Notes") {
		t.Errorf("VaultID: %q %q", a, b)
	}
}

func TestParseSince(t *testing.T) {
	now := time.Date(2026, 12, 14, 12, 0, 0, 0, time.UTC)
	for in, want := range map[string]time.Time{
		"7d":         now.Add(-7 * 24 * time.Hour),
		"24h":        now.Add(-24 * time.Hour),
		"2026-12-01": time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC),
	} {
		got, err := ParseSince(in, now)
		if err != nil || !got.Equal(want) {
			t.Errorf("%s: %v %v", in, got, err)
		}
	}
	if _, err := ParseSince("soon", now); err == nil {
		t.Error("bad window accepted")
	}
}
