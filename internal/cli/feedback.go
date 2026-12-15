package cli

import (
	"fmt"
	"io"
	"strings"

	"github.com/spf13/cobra"

	"github.com/banjo/nota/internal/mcp"
	"github.com/banjo/nota/internal/usage"
)

func (a *app) feedbackCmd() *cobra.Command {
	var tool, kind string
	cmd := &cobra.Command{
		Use:   "feedback <message...|->",
		Short: "Leave feedback about Nota in the local usage log",
		Long: `Write feedback to the local usage log (see "nota usage"): a command or
tool that did not do what you needed, something missing or confusing, or a
workaround you had to use. "-" reads the message from stdin. Nothing is
sent anywhere; the log stays on this machine.

Agents: call it when Nota got in your way, then carry on with the task.`,
		Example: `  nota feedback --tool "nota edit" --kind missing "no way to rename a heading"`,
		Args:    minArgs(1, "a message"),
		RunE: func(_ *cobra.Command, args []string) error {
			msg := strings.Join(args, " ")
			if msg == "-" {
				b, err := io.ReadAll(a.stdin)
				if err != nil {
					return err
				}
				msg = string(b)
			}
			k, err := mcp.CheckFeedback(msg, kind)
			if err != nil {
				return usageErr("%v", err)
			}
			l := a.usageLogger()
			if l == nil {
				fmt.Fprintln(a.stderr, "nota: the usage log is off (NOTA_USAGE=off or usage = false); feedback not recorded")
				if a.json {
					return a.printJSON(map[string]any{"recorded": false})
				}
				return nil
			}
			e := usage.Event{Type: usage.TypeFeedback, Surface: usage.SurfaceCLI, OK: true,
				Message: usage.Clip(msg, 2000), Tool: usage.Clip(tool, 64), Kind: k, Intent: a.intentText()}
			if now, err := clock(); err == nil {
				e.TS = now()
			}
			a.callerInfo(&e)
			l.Append(e)
			if a.json {
				return a.printJSON(map[string]any{"recorded": true, "path": l.Path()})
			}
			fmt.Fprintf(a.stdout, "feedback recorded in %s\n", l.Path())
			return nil
		},
	}
	cmd.Flags().StringVar(&tool, "tool", "", "the command or MCP tool it is about")
	cmd.Flags().StringVar(&kind, "kind", "other", "bug, missing, confusing or other")
	return withoutUsage(cmd)
}
