package cli

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/spf13/cobra"

	"github.com/banjo/nota/internal/usage"
)

func (a *app) usageCmd() *cobra.Command {
	var since string
	cmd := &cobra.Command{
		Use:   "usage",
		Short: "Summarise the local usage log: what agents and you ran, what failed",
		Long: `Nota keeps a local log of every CLI command and MCP tool call, one JSON
line each, at $XDG_STATE_HOME/nota/usage.jsonl (default
~/.local/state/nota/usage.jsonl; $NOTA_USAGE_FILE overrides it). It never
leaves this machine and is never in a vault.

By default it holds metadata only: command, flag names, exit code or error
kind, duration, result count, the agent (from $NOTA_AGENT, the MCP client
or known agent variables), --intent, a hash of the vault path. No queries,
note paths or content. $NOTA_USAGE=full also records argument values;
$NOTA_USAGE=off (or usage = false in config.toml) turns the log off.

"nota usage" prints a summary of the window (--since, default 7d): calls
per surface and agent, commands with errors and durations, searches with
no results, intent coverage, patterns that point at a problem and the
latest feedback ("nota feedback", MCP send_feedback).`,
		Args: exactArgs(0, "no arguments"),
		RunE: func(_ *cobra.Command, _ []string) error {
			path, err := usage.Path()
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
			evs, err := usage.Read(path, from)
			if err != nil {
				return err
			}
			r := usage.Summarize(evs, from)
			if a.json {
				return a.printJSON(r)
			}
			usage.Render(a.stdout, r, path)
			if a.usageLogger() == nil {
				fmt.Fprintln(a.stdout, "\nThe usage log is off ($NOTA_USAGE=off or usage = false in config.toml).")
			}
			return nil
		},
	}
	cmd.Flags().StringVar(&since, "since", "7d", "window: 7d, 24h or a date (2026-12-01)")
	cmd.AddCommand(a.usageTailCmd(), a.usagePathCmd(), a.usageClearCmd())
	return withoutUsage(cmd)
}

func (a *app) usagePathCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "path",
		Short: "Print where the usage log is",
		Args:  exactArgs(0, "no arguments"),
		RunE: func(_ *cobra.Command, _ []string) error {
			path, err := usage.Path()
			if err != nil {
				return err
			}
			mode := a.usageLogger().Mode().String()
			if a.json {
				return a.printJSON(map[string]string{"path": path, "mode": mode})
			}
			fmt.Fprintln(a.stdout, path)
			return nil
		},
	}
}

func (a *app) usageClearCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "clear",
		Short: "Delete the usage log",
		Args:  exactArgs(0, "no arguments"),
		RunE: func(_ *cobra.Command, _ []string) error {
			path, err := usage.Path()
			if err != nil {
				return err
			}
			if err := usage.Clear(path); err != nil {
				return err
			}
			if a.json {
				return a.printJSON(map[string]any{"cleared": path})
			}
			fmt.Fprintf(a.stdout, "cleared %s\n", path)
			return nil
		},
	}
}

func (a *app) usageTailCmd() *cobra.Command {
	var n int
	var follow bool
	cmd := &cobra.Command{
		Use:   "tail",
		Short: "Print the latest usage lines and follow new ones",
		Long: `Print the last -n lines of the usage log, then keep printing new lines
as they are written until interrupted (--follow=false stops after the
last line). --json prints the raw JSON lines.`,
		Args: exactArgs(0, "no arguments"),
		RunE: func(cmd *cobra.Command, _ []string) error {
			path, err := usage.Path()
			if err != nil {
				return err
			}
			evs, err := usage.Read(path, time.Time{})
			if err != nil {
				return err
			}
			evs = evs[max(0, len(evs)-n):]
			for _, e := range evs {
				a.printUsageLine(e)
			}
			if !follow {
				return nil
			}
			ctx, stop := signal.NotifyContext(cmd.Context(), os.Interrupt, syscall.SIGTERM)
			defer stop()
			var off int64
			if st, err := os.Stat(path); err == nil {
				off = st.Size()
			}
			tick := time.NewTicker(300 * time.Millisecond)
			defer tick.Stop()
			for {
				select {
				case <-ctx.Done():
					return nil
				case <-tick.C:
				}
				st, err := os.Stat(path)
				if err != nil {
					off = 0
					continue
				}
				if st.Size() < off {
					off = 0 // rotated or cleared
				}
				if st.Size() == off {
					continue
				}
				off = a.followFrom(path, off)
			}
		},
	}
	cmd.Flags().IntVarP(&n, "lines", "n", 20, "how many lines to print first")
	cmd.Flags().BoolVar(&follow, "follow", true, "keep printing new lines")
	return cmd
}

// followFrom prints the complete lines after off and returns the new offset.
func (a *app) followFrom(path string, off int64) int64 {
	f, err := os.Open(path)
	if err != nil {
		return off
	}
	defer f.Close()
	if _, err := f.Seek(off, io.SeekStart); err != nil {
		return off
	}
	r := bufio.NewReader(f)
	for {
		line, err := r.ReadBytes('\n')
		if err != nil {
			return off // a partial line waits for the next tick
		}
		off += int64(len(line))
		var e usage.Event
		if json.Unmarshal(line, &e) == nil {
			a.printUsageLine(e)
		}
	}
}

func (a *app) printUsageLine(e usage.Event) {
	if a.json {
		_ = a.printJSONLine(e)
		return
	}
	ts := e.TS.Local().Format("2006-01-02 15:04:05")
	if e.Type == usage.TypeFeedback {
		fmt.Fprintf(a.stdout, "%s %-9s %-12s feedback [%s] %s%s\n", ts, e.Surface, e.Agent, e.Kind, prefixed(e.Tool, ": "), e.Message)
		return
	}
	status := "ok"
	if !e.OK {
		status = e.ErrorKind
	}
	var extra []string
	if len(e.Flags) > 0 {
		extra = append(extra, "--"+strings.Join(e.Flags, " --"))
	}
	if e.Results != nil {
		extra = append(extra, fmt.Sprintf("results=%d", *e.Results))
	}
	if e.Intent != "" {
		extra = append(extra, fmt.Sprintf("intent=%q", e.Intent))
	}
	line := fmt.Sprintf("%s %-9s %-12s %s %s %.1fms %s", ts, e.Surface, e.Agent, e.Cmd, status, e.DurationMS, strings.Join(extra, " "))
	fmt.Fprintln(a.stdout, strings.TrimRight(line, " "))
}

func prefixed(s, sep string) string {
	if s == "" {
		return ""
	}
	return s + sep
}
