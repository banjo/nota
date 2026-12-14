package cli

import (
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/spf13/cobra"

	"github.com/banjo/nota/internal/mcp"
	"github.com/banjo/nota/internal/usage"
)

func (a *app) mcpCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "mcp",
		Short: "Serve the vault to AI agents over MCP (stdio)",
		Long: `Run a Model Context Protocol server on stdin/stdout, for agents such as
Claude Code or any other MCP client. Configure it as {"command": "nota", "args": ["mcp"]};
add "--vault", "DIR" to the args to pick a vault. Logs go to stderr.

Tools: search_notes, read_note, list_notes, create_note, append_to_note,
update_note, update_frontmatter, move_note, list_tags, list_views,
get_backlinks. Notes are also resources at nota://note/<path>. Hooks in
.nota/hooks.toml run on the server's writes.`,
		Args: exactArgs(0, "no arguments"),
		RunE: func(cmd *cobra.Command, _ []string) error {
			if err := a.openVault(true); err != nil {
				return err
			}
			ix, err := a.index()
			if err != nil {
				return err
			}
			ctx, stop := signal.NotifyContext(cmd.Context(), os.Interrupt, syscall.SIGTERM)
			defer stop()
			svc := mcp.NewService(a.vault, ix)
			if l := a.usageLogger(); l != nil {
				now, _ := clock()
				svc.SetUsage(&mcp.Usage{Log: l, Surface: usage.SurfaceMCPStdio,
					Agent:   strings.TrimSpace(os.Getenv(usage.EnvAgent)),
					Session: usage.Hash(fmt.Sprintf("%d-%d", os.Getpid(), time.Now().UnixNano())),
					Vault:   usage.VaultID(a.loc.Dir), Version: Version, Now: now})
			}
			srv := mcp.NewServer(svc, Version, a.log)
			a.log.Debug("mcp: serving on stdio", "vault", a.vault.Root())
			err = srv.Run(ctx, &sdk.IOTransport{Reader: io.NopCloser(a.stdin), Writer: nopWriteCloser{a.stdout}})
			if ctx.Err() != nil || err == nil || err == io.EOF {
				return nil // the client went away or we were stopped
			}
			return err
		},
	}
}

type nopWriteCloser struct{ io.Writer }

func (nopWriteCloser) Close() error { return nil }
