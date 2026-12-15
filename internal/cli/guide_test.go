package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"regexp"
	"strings"
	"testing"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/banjo/nota/internal/mcp"
)

func TestGuideTopics(t *testing.T) {
	ts := guideTopics()
	if len(ts) < 5 {
		t.Fatalf("topics = %v", ts)
	}
	for _, tp := range ts {
		text, err := guideText(tp.Topic)
		if err != nil || text == "" || tp.Title == "" {
			t.Errorf("topic %q: title %q, %d bytes, err %v", tp.Topic, tp.Title, len(text), err)
		}
	}
	guide, err := guideText("")
	if err != nil || strings.HasPrefix(guide, "---") || !strings.HasPrefix(guide, "# Nota") {
		t.Fatalf("guide starts with %.40q, err %v", guide, err)
	}
	for _, bad := range []string{"../SKILL", "references/cli", "nope"} {
		if _, err := guideText(bad); err == nil {
			t.Errorf("guideText(%q) did not fail", bad)
		}
	}
}

var (
	backticked = regexp.MustCompile("`([^`]+)`")
	toolName   = regexp.MustCompile(`^[a-z]+(_[a-z]+)+$`)
	cmdWord    = regexp.MustCompile(`^[a-z][a-z-]*$`)
)

// guideTable returns the MCP tools and CLI commands (as word lists) that
// the guide's task table names.
func guideTable(t *testing.T) (tools []string, cmds [][]string) {
	t.Helper()
	guide, err := guideText("")
	if err != nil {
		t.Fatal(err)
	}
	for line := range strings.SplitSeq(guide, "\n") {
		cols := strings.Split(line, "|")
		if len(cols) != 5 || strings.Contains(cols[1], "---") || strings.TrimSpace(cols[1]) == "Task" {
			continue
		}
		tcol, _, _ := strings.Cut(cols[2], " with ") // "update_note with expected_hash"
		for _, m := range backticked.FindAllStringSubmatch(tcol, -1) {
			if toolName.MatchString(m[1]) {
				tools = append(tools, m[1])
			}
		}
		for _, m := range backticked.FindAllStringSubmatch(cols[3], -1) {
			fields := strings.Fields(m[1])
			if len(fields) < 2 || fields[0] != "nota" {
				continue
			}
			var words []string
			for _, f := range fields[1:] {
				if !cmdWord.MatchString(f) {
					break
				}
				words = append(words, f)
			}
			cmds = append(cmds, words)
		}
	}
	if len(tools) < 10 || len(cmds) < 10 {
		t.Fatalf("table parse found %d tools, %d commands", len(tools), len(cmds))
	}
	return tools, cmds
}

func TestGuideTableNamesRealCommands(t *testing.T) {
	tools, cmds := guideTable(t)
	root := (&app{}).rootCmd()
	for _, words := range cmds {
		c, rest, err := root.Find(words)
		if err != nil || c == root || len(rest) > 0 {
			t.Errorf("nota %s: no such command (found %q, rest %v, err %v)", strings.Join(words, " "), c.CommandPath(), rest, err)
		}
	}

	srv := mcp.NewServer(nil, "test", nil)
	st, ct := sdk.NewInMemoryTransports()
	ctx := context.Background()
	ss, err := srv.Connect(ctx, st, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ss.Close()
	cs, err := sdk.NewClient(&sdk.Implementation{Name: "test"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer cs.Close()
	have := map[string]bool{}
	for tool, err := range cs.Tools(ctx, nil) {
		if err != nil {
			t.Fatal(err)
		}
		have[tool.Name] = true
	}
	for _, name := range tools {
		if !have[name] {
			t.Errorf("guide names MCP tool %s, the server has no such tool", name)
		}
	}
}

func TestGuideCommand(t *testing.T) {
	run := func(args ...string) (int, string, string) {
		var out, errb bytes.Buffer
		code := Main(args, strings.NewReader(""), &out, &errb)
		return code, out.String(), errb.String()
	}
	if code, out, _ := run("guide"); code != 0 || !strings.Contains(out, "## Working rules") || !strings.Contains(out, "nota guide <topic>") {
		t.Fatalf("guide: exit %d\n%s", code, out)
	}
	if code, out, _ := run("guide", "cli"); code != 0 || !strings.HasPrefix(out, "#") {
		t.Fatalf("guide cli: exit %d\n%.200s", code, out)
	}
	code, out, _ := run("guide", "--list", "--json")
	var ts []guideTopic
	if code != 0 || json.Unmarshal([]byte(out), &ts) != nil || len(ts) == 0 {
		t.Fatalf("guide --list --json: exit %d\n%s", code, out)
	}
	code, _, errs := run("guide", "nope")
	if code != ExitUsage || !strings.Contains(errs, "hint: topics: ") || !strings.Contains(errs, "cli") {
		t.Fatalf("guide nope: exit %d\n%s", code, errs)
	}
	code, out, _ = run("guide", "mcp", "--json")
	var doc struct{ Topic, Content string }
	if code != 0 || json.Unmarshal([]byte(out), &doc) != nil || doc.Topic != "mcp" || doc.Content == "" {
		t.Fatalf("guide mcp --json: exit %d\n%.200s", code, out)
	}
	if code, out, _ := run("--help"); code != 0 || !strings.Contains(out, `run "nota guide"`) {
		t.Fatalf("--help: exit %d, no guide line\n%s", code, out)
	}
	if _, out, _ := run("ls", "--help"); strings.Contains(out, `run "nota guide"`) {
		t.Fatalf("ls --help carries the root's guide line")
	}
}
