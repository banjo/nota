package cli

import (
	"os"
	"time"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"

	"github.com/banjo/nota/internal/usage"
	"github.com/banjo/nota/internal/vault"
)

// noUsage marks a command (and its subcommands) that is not logged as a
// call: reading the log, the guide, feedback (it writes its own line)
// and `nota mcp` (its tool calls are logged instead).
const noUsage = "nota/no-usage"

func skipUsage(cmd *cobra.Command) bool {
	for c := cmd; c != nil; c = c.Parent() {
		if c.Annotations[noUsage] != "" {
			return true
		}
		if n := c.Name(); n == cobra.ShellCompRequestCmd || n == cobra.ShellCompNoDescRequestCmd || n == "completion" {
			return true
		}
	}
	return false
}

func withoutUsage(cmd *cobra.Command) *cobra.Command {
	if cmd.Annotations == nil {
		cmd.Annotations = map[string]string{}
	}
	cmd.Annotations[noUsage] = "1"
	return cmd
}

// setResults records how many results a command found (search hits,
// listed notes, replace matches) for its log line.
func (a *app) setResults(n int) {
	a.results = &n
	a.attrs = append(a.attrs, "results", n)
}

// usageLogger opens the usage log for this invocation, or nil when it is
// off. The config file is read only when $NOTA_USAGE is not set.
func (a *app) usageLogger() *usage.Logger {
	var cfgUsage *bool
	if os.Getenv(usage.EnvUsage) == "" {
		cfg := a.loc.Config
		if a.loc.Dir == "" {
			if p, err := vault.ConfigPath(); err == nil {
				cfg, _ = vault.LoadConfig(p)
			}
		}
		cfgUsage = cfg.Usage
	}
	return usage.Open(cfgUsage, a.log)
}

// intentText is --intent, else $NOTA_INTENT.
func (a *app) intentText() string {
	if a.intent != "" {
		return usage.Clip(a.intent, 500)
	}
	return usage.Clip(os.Getenv(usage.EnvIntent), 500)
}

// callerInfo fills the fields that say who is calling.
func (a *app) callerInfo(e *usage.Event) {
	e.Agent = usage.DetectAgent(os.Getenv, usage.IsTerminal(a.stdout))
	e.Session = usage.DetectSession(os.Getenv)
	e.PPID = os.Getppid()
	e.Vault = usage.VaultID(a.loc.Dir)
	e.Version = Version
}

// logUsage appends the command's line to the usage log.
func (a *app) logUsage(cmd *cobra.Command, code int, kind string, d time.Duration) {
	if cmd != nil && skipUsage(cmd) {
		return
	}
	l := a.usageLogger()
	if l == nil {
		return
	}
	name := "nota"
	if cmd != nil {
		name = cmd.CommandPath()
	}
	e := usage.Event{Surface: usage.SurfaceCLI, Cmd: name, Exit: &code, OK: code == ExitOK,
		ErrorKind: kind, DurationMS: float64(d.Microseconds()) / 1000, Results: a.results, Intent: a.intentText()}
	if now, err := clock(); err == nil {
		e.TS = now()
	}
	a.callerInfo(&e)
	values := map[string]string{}
	if cmd != nil {
		cmd.Flags().Visit(func(f *pflag.Flag) {
			if f.Name == "intent" {
				return
			}
			e.Flags = append(e.Flags, f.Name)
			values[f.Name] = f.Value.String()
		})
	}
	if l.Full() && cmd != nil {
		e.Args = map[string]any{"args": cmd.Flags().Args(), "flags": values}
	}
	l.Append(e)
}
