package cli

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/spf13/cobra"

	"github.com/banjo/nota/internal/usage"
)

// serverUsageOn reads $NOTA_SERVER_USAGE (default off).
func serverUsageOn() (bool, error) {
	switch v := strings.ToLower(strings.TrimSpace(os.Getenv(EnvServerUsage))); v {
	case "", "off", "0", "false":
		return false, nil
	case "on", "1", "true":
		return true, nil
	default:
		return false, fmt.Errorf("$%s: want on or off, got %q", EnvServerUsage, v)
	}
}

// serverUsagePath is the server's usage log in its data directory.
func serverUsagePath(dataDir string) string { return filepath.Join(dataDir, "usage.jsonl") }

func (a *app) serveUsageCmd(f *serveFlags) *cobra.Command {
	var since string
	cmd := &cobra.Command{
		Use:   "usage",
		Short: "Summarise the server's MCP usage log",
		Long: `With $NOTA_SERVER_USAGE=on the server logs every /mcp tool call to
<data>/usage.jsonl: tool, outcome, duration, result count, the MCP client
and the intent, with the user, device and vault hashed. No arguments, note
paths or content. This prints the same summary as "nota usage" for it.`,
		Args: exactArgs(0, "no arguments"),
		RunE: func(_ *cobra.Command, _ []string) error {
			dir, err := f.dataDir()
			if err != nil {
				return err
			}
			now, err := clock()
			if err != nil {
				return err
			}
			from, err := usage.ParseSince(since, now())
			if err != nil {
				return usageErr("%v", err)
			}
			path := serverUsagePath(dir)
			evs, err := usage.Read(path, from)
			if err != nil {
				return err
			}
			r := usage.Summarize(evs, from)
			if a.json {
				return a.printJSON(r)
			}
			usage.Render(a.stdout, r, "")
			if on, _ := serverUsageOn(); !on {
				fmt.Fprintf(a.stdout, "\nThe server logs /mcp calls only with $%s=on (read from %s).\n", EnvServerUsage, path)
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&since, "since", "7d", "window: 7d, 24h or a date (2026-12-01)")
	return withoutUsage(cmd)
}
