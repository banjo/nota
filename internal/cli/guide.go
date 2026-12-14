package cli

import (
	"bytes"
	"fmt"
	"io/fs"
	"strings"

	"github.com/spf13/cobra"

	"github.com/banjo/nota/internal/frontmatter"
	"github.com/banjo/nota/skills"
)

// guideTopic is one reference of the agent guide.
type guideTopic struct {
	Topic string `json:"topic"`
	Title string `json:"title"`
}

// guideText returns the guide (topic "") or one of its references.
func guideText(topic string) (string, error) {
	name := "nota/SKILL.md"
	if topic != "" {
		name = "nota/references/" + topic + ".md"
	}
	if strings.ContainsAny(topic, "/\\.") {
		return "", fs.ErrNotExist
	}
	b, err := fs.ReadFile(skills.FS, name)
	if err != nil {
		return "", err
	}
	if topic == "" {
		b = frontmatter.Split(b).Body()
	}
	return string(bytes.TrimLeft(b, "\n")), nil
}

// guideTopics lists the references, sorted by name.
func guideTopics() []guideTopic {
	es, _ := fs.ReadDir(skills.FS, "nota/references")
	var out []guideTopic
	for _, e := range es {
		name, ok := strings.CutSuffix(e.Name(), ".md")
		if !ok || e.IsDir() {
			continue
		}
		t := guideTopic{Topic: name}
		if text, err := guideText(name); err == nil {
			first, _, _ := strings.Cut(text, "\n")
			t.Title = strings.TrimSpace(strings.TrimPrefix(first, "#"))
		}
		out = append(out, t)
	}
	return out
}

func topicNames() string {
	var names []string
	for _, t := range guideTopics() {
		names = append(names, t.Topic)
	}
	return strings.Join(names, ", ")
}

func (a *app) guideCmd() *cobra.Command {
	var list bool
	cmd := &cobra.Command{
		Use:   "guide [topic]",
		Short: "Print the guide for AI agents using Nota",
		Long: `Print the agent guide: which interface to use (MCP or the CLI), how
notes, titles, tags and links work, the working rules and which command
does which task. It is the Nota agent skill, built into the binary.
"nota guide <topic>" prints one reference; --list lists them.`,
		Example: `  nota guide
  nota guide --list
  nota guide cli`,
		Args: rangeArgs(0, 1, "at most one topic"),
		ValidArgsFunction: func(_ *cobra.Command, args []string, _ string) ([]string, cobra.ShellCompDirective) {
			if len(args) > 0 {
				return nil, cobra.ShellCompDirectiveNoFileComp
			}
			var out []string
			for _, t := range guideTopics() {
				out = append(out, t.Topic)
			}
			return out, cobra.ShellCompDirectiveNoFileComp
		},
		RunE: func(_ *cobra.Command, args []string) error {
			if list {
				if len(args) > 0 {
					return usageErr("--list takes no topic")
				}
				ts := guideTopics()
				if a.json {
					return a.printJSON(ts)
				}
				rows := make([][]string, len(ts))
				for i, t := range ts {
					rows[i] = []string{t.Topic, t.Title}
				}
				return table(a.stdout, rows)
			}
			topic := ""
			if len(args) == 1 {
				topic = strings.TrimSuffix(strings.ToLower(args[0]), ".md")
			}
			text, err := guideText(topic)
			if err != nil {
				return &Error{Code: ExitUsage, Kind: "invalid", Message: fmt.Sprintf("no guide topic %q", args[0]),
					Hint: "topics: " + topicNames()}
			}
			if topic == "" {
				text = strings.TrimRight(text, "\n") + "\n\nIn the binary, the references above are topics: nota guide <topic>, one of " +
					topicNames() + ".\n"
			}
			if a.json {
				return a.printJSON(map[string]string{"topic": firstNonEmpty(topic, "nota"), "content": text})
			}
			_, err = fmt.Fprint(a.stdout, text)
			return err
		},
	}
	cmd.Flags().BoolVar(&list, "list", false, "list the topics")
	return cmd
}
