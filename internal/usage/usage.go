// Package usage keeps a local log of how the CLI and the MCP tools are
// used: one JSON line per command or tool call, with metadata only
// (command, flag names, outcome, duration, result count, agent, intent).
// It never leaves the machine and never lives in a vault, so it never
// syncs. Queries, note paths and content are recorded only with
// NOTA_USAGE=full.
package usage

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/mattn/go-isatty"
)

// Environment variables.
const (
	// EnvUsage is off (no log), on (metadata, the default) or full
	// (also argument values: queries, note references).
	EnvUsage = "NOTA_USAGE"
	// EnvFile overrides where the log is written (for tests and scripts).
	EnvFile = "NOTA_USAGE_FILE"
	// EnvAgent names the agent driving the CLI; it wins over detection.
	EnvAgent = "NOTA_AGENT"
	// EnvSession groups CLI calls into one session.
	EnvSession = "NOTA_SESSION"
	// EnvIntent is the CLI's --intent when the flag is not given.
	EnvIntent = "NOTA_INTENT"
)

// Surfaces.
const (
	SurfaceCLI      = "cli"
	SurfaceMCPStdio = "mcp-stdio"
	SurfaceMCPHTTP  = "mcp-http"
)

// TypeFeedback marks a feedback line; calls have no type.
const TypeFeedback = "feedback"

// Feedback kinds.
var FeedbackKinds = []string{"bug", "missing", "confusing", "other"}

// Event is one line of the log.
type Event struct {
	TS   time.Time `json:"ts"`
	Type string    `json:"type,omitempty"`

	Surface string   `json:"surface"`
	Cmd     string   `json:"cmd,omitempty"`
	Flags   []string `json:"flags,omitempty"`
	// Exit is the CLI's exit code; MCP calls have none.
	Exit       *int    `json:"exit,omitempty"`
	OK         bool    `json:"ok"`
	ErrorKind  string  `json:"error_kind,omitempty"`
	DurationMS float64 `json:"duration_ms"`
	Results    *int    `json:"results,omitempty"`

	Agent   string `json:"agent,omitempty"`
	Session string `json:"session,omitempty"`
	// PPID is the parent process of a CLI call.
	PPID    int    `json:"ppid,omitempty"`
	Intent  string `json:"intent,omitempty"`
	Vault   string `json:"vault,omitempty"`
	User    string `json:"user,omitempty"`
	Version string `json:"version,omitempty"`

	// Args are the argument values, only with NOTA_USAGE=full.
	Args any `json:"args,omitempty"`

	// Feedback.
	Message string `json:"message,omitempty"`
	Tool    string `json:"tool,omitempty"`
	Kind    string `json:"kind,omitempty"`
}

// Mode is how much is logged.
type Mode int

const (
	Off Mode = iota
	Meta
	Full
)

func (m Mode) String() string {
	switch m {
	case Off:
		return "off"
	case Full:
		return "full"
	}
	return "on"
}

// ParseMode reads a NOTA_USAGE value. Empty is Meta.
func ParseMode(s string) (Mode, error) {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "", "on", "1", "true", "meta":
		return Meta, nil
	case "off", "0", "false":
		return Off, nil
	case "full":
		return Full, nil
	}
	return Meta, fmt.Errorf("$%s: want on, off or full, got %q", EnvUsage, s)
}

// ModeFromEnv returns the mode from $NOTA_USAGE, else Off when the config
// file says usage = false, else Meta. A bad value logs metadata.
func ModeFromEnv(config *bool) Mode {
	if v, ok := os.LookupEnv(EnvUsage); ok && strings.TrimSpace(v) != "" {
		m, _ := ParseMode(v)
		return m
	}
	if config != nil && !*config {
		return Off
	}
	return Meta
}

// Path returns where the log is: $NOTA_USAGE_FILE, else
// $XDG_STATE_HOME/nota/usage.jsonl, else ~/.local/state/nota/usage.jsonl.
// The same path is used on every OS, like the config file.
func Path() (string, error) {
	if f := os.Getenv(EnvFile); f != "" {
		return f, nil
	}
	if x := os.Getenv("XDG_STATE_HOME"); x != "" {
		return filepath.Join(x, "nota", "usage.jsonl"), nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("usage: find home directory: %w", err)
	}
	return filepath.Join(home, ".local", "state", "nota", "usage.jsonl"), nil
}

// MaxSize is the size at which the log is rotated to <path>.1.
const MaxSize = 10 << 20

// Logger appends events to the log. A nil *Logger and a Logger in mode
// Off do nothing. It is safe for concurrent use, also across processes:
// every event is one O_APPEND write.
type Logger struct {
	path string
	mode Mode
	max  int64
	log  *slog.Logger
	mu   sync.Mutex
}

// New returns a logger writing to path. log receives write errors at
// debug level (slog.Default if nil).
func New(path string, mode Mode, log *slog.Logger) *Logger {
	if log == nil {
		log = slog.Default()
	}
	return &Logger{path: path, mode: mode, max: MaxSize, log: log}
}

// Open returns the logger for the environment: Path and ModeFromEnv.
func Open(config *bool, log *slog.Logger) *Logger {
	mode := ModeFromEnv(config)
	if mode == Off {
		return nil
	}
	p, err := Path()
	if err != nil {
		return nil
	}
	return New(p, mode, log)
}

// Mode reports the logger's mode (Off for nil).
func (l *Logger) Mode() Mode {
	if l == nil {
		return Off
	}
	return l.mode
}

// Full reports whether argument values are logged.
func (l *Logger) Full() bool { return l.Mode() == Full }

// Path is the file the logger writes.
func (l *Logger) Path() string {
	if l == nil {
		return ""
	}
	return l.path
}

// SetMaxSize changes the rotation size (for tests).
func (l *Logger) SetMaxSize(n int64) { l.max = n }

// Append writes e as one line. Errors are logged at debug level and
// otherwise ignored: the log must never fail a command.
func (l *Logger) Append(e Event) {
	if l == nil || l.mode == Off {
		return
	}
	if l.mode != Full {
		e.Args = nil
	}
	if e.TS.IsZero() {
		e.TS = time.Now()
	}
	e.TS = e.TS.UTC()
	e.DurationMS = float64(int64(e.DurationMS*100)) / 100
	line, err := json.Marshal(e)
	if err != nil {
		l.log.Debug("usage: encode", "err", err)
		return
	}
	line = append(line, '\n')
	l.mu.Lock()
	defer l.mu.Unlock()
	if err := l.write(line); err != nil {
		l.log.Debug("usage: write", "path", l.path, "err", err)
	}
}

func (l *Logger) write(line []byte) error {
	if st, err := os.Stat(l.path); err == nil && st.Size()+int64(len(line)) > l.max && st.Size() > 0 {
		if err := os.Rename(l.path, l.path+".1"); err != nil {
			l.log.Debug("usage: rotate", "err", err)
		}
	}
	f, err := os.OpenFile(l.path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o600)
	if os.IsNotExist(err) {
		if err := os.MkdirAll(filepath.Dir(l.path), 0o700); err != nil {
			return err
		}
		f, err = os.OpenFile(l.path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o600)
	}
	if err != nil {
		return err
	}
	_, werr := f.Write(line)
	if cerr := f.Close(); werr == nil {
		werr = cerr
	}
	return werr
}

// Clear removes the log and its rotated file.
func Clear(path string) error {
	for _, p := range []string{path + ".1", path} {
		if err := os.Remove(p); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}

// Hash returns a short stable hash of s (12 hex digits), for vault paths,
// user ids and session ids that should not be written in the clear.
func Hash(s string) string {
	if s == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:6])
}

// VaultID is the short hash of a vault directory.
func VaultID(dir string) string {
	if dir == "" {
		return ""
	}
	if abs, err := filepath.Abs(dir); err == nil {
		dir = abs
	}
	return Hash(filepath.Clean(dir))
}

var agentName = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)

// agentMarkers are environment variables coding agents set for the
// commands they run, checked in order. Sources: Claude Code sets
// CLAUDECODE=1; Codex sets CODEX_THREAD_ID for every shell command and
// CODEX_SANDBOX / CODEX_CI in sandboxed and unified exec runs; Cursor's
// agent terminal sets CURSOR_AGENT=1; OpenCode sets OPENCODE=1.
var agentMarkers = []struct{ env, agent string }{
	{"CLAUDECODE", "claude-code"},
	{"CODEX_THREAD_ID", "codex"},
	{"CODEX_SANDBOX", "codex"},
	{"CODEX_CI", "codex"},
	{"CURSOR_AGENT", "cursor"},
	{"OPENCODE", "opencode"},
}

// sessionVars carry an agent's own session or thread id.
var sessionVars = []string{"CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "OPENCODE_SESSION_ID", "CURSOR_CONVERSATION_ID"}

// DetectAgent names the agent running the CLI: $NOTA_AGENT, else a known
// agent's marker, else $AI_AGENT (a cross-agent convention; Hermes sets
// it to hermes-agent), else "human" on a terminal and "unknown" otherwise.
func DetectAgent(getenv func(string) string, tty bool) string {
	if v := strings.TrimSpace(getenv(EnvAgent)); v != "" {
		return clip(v, 64)
	}
	for _, m := range agentMarkers {
		if v := getenv(m.env); v != "" && v != "0" && v != "false" {
			return m.agent
		}
	}
	if v := strings.TrimSpace(getenv("AI_AGENT")); agentName.MatchString(v) && v != "1" {
		return v
	}
	if tty {
		return "human"
	}
	return "unknown"
}

// DetectSession returns $NOTA_SESSION, else a hash of a known agent's
// session id, else "" (calls are then grouped by agent and vault with an
// idle window when the log is read).
func DetectSession(getenv func(string) string) string {
	if v := strings.TrimSpace(getenv(EnvSession)); v != "" {
		return clip(v, 64)
	}
	for _, k := range sessionVars {
		if v := getenv(k); v != "" {
			return Hash(k + "=" + v)
		}
	}
	return ""
}

// IsTerminal reports whether w is a terminal (not a pipe, a file or
// /dev/null).
func IsTerminal(w io.Writer) bool {
	f, ok := w.(*os.File)
	if !ok {
		return false
	}
	return isatty.IsTerminal(f.Fd()) || isatty.IsCygwinTerminal(f.Fd())
}

// Clip shortens s to n runes for logging.
func Clip(s string, n int) string { return clip(s, n) }

func clip(s string, n int) string {
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}
