package cli

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/spf13/cobra"

	"github.com/banjo/nota/internal/mcp"
)

// service returns the MCP service on this vault, so CLI edits take the
// same path as the MCP tools (updated stamp, hooks, index).
func (a *app) service() (*mcp.Service, error) {
	ix, err := a.index()
	if err != nil {
		return nil, err
	}
	return mcp.NewService(a.vault, ix), nil
}

// readStdin reads stdin unless it is a terminal.
func (a *app) readStdin(what string) (string, error) {
	if f, ok := a.stdin.(*os.File); ok {
		if st, err := f.Stat(); err == nil && st.Mode()&os.ModeCharDevice != 0 {
			return "", usageErr("no %s: pipe it in on stdin", what)
		}
	}
	b, err := io.ReadAll(a.stdin)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(string(b)) == "" {
		return "", usageErr("no %s: stdin was empty", what)
	}
	return string(b), nil
}

// printSaved prints the path of a note a command wrote, or the note as
// cat --json does.
func (a *app) printSaved(p string) error {
	a.attrs = append(a.attrs, "path", p)
	if !a.json {
		fmt.Fprintln(a.stdout, p)
		return nil
	}
	n, err := a.vault.Read(p)
	if err != nil {
		return err
	}
	return a.printNoteJSON(n)
}

func (a *app) appendCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "append <note> [text...|-]",
		Short: "Add text to the end of a note",
		Long: `Add text to the end of a note, on a line of its own. Start the text with
an empty line for a new paragraph. With "-" (or no text and piped input)
the text is read from stdin. "updated" is stamped when the note has
frontmatter and hooks run, as with the MCP tool append_to_note.

Flags go before the note, so the text may start with "-" (a list item):
nota append --json Log - item.`,
		Example: `  nota append Log "- 10:42 called Anna"
  printf '\n## Notes\n\nMore.\n' | nota append Plan -`,
		Args:              minArgs(1, "a note and the text to add"),
		ValidArgsFunction: a.completeNotes,
		RunE: func(_ *cobra.Command, args []string) error {
			// Flags after the note are text (so "- item" works), except a
			// trailing --json or --intent.
			args = a.trailingGlobalFlags(args)
			var text string
			if len(args) == 1 || len(args) == 2 && args[1] == "-" {
				var err error
				if text, err = a.readStdin("text to add"); err != nil {
					return err
				}
			} else {
				text = strings.Join(args[1:], " ")
				if strings.TrimSpace(text) == "" {
					return usageErr("no text to add")
				}
			}
			p, err := a.resolve(args[0])
			if err != nil {
				return err
			}
			s, err := a.service()
			if err != nil {
				return err
			}
			if _, err := s.Append(mcp.AppendInput{Note: p, Text: text}); err != nil {
				return err
			}
			return a.printSaved(p)
		},
	}
	cmd.Flags().SetInterspersed(false)
	return cmd
}

func (a *app) editCmd() *cobra.Command {
	var body, expected string
	cmd := &cobra.Command{
		Use:   "edit <note> --body - [--expected-hash H]",
		Short: "Replace the body of a note, keeping its frontmatter",
		Long: `Replace everything after a note's frontmatter with --body ("-" reads it
from stdin). The frontmatter stays byte for byte, apart from "updated".
Pass --expected-hash with the hash from "nota cat --json" to fail (exit 5,
code "changed") instead of overwriting a change made since you read the
note. Same as the MCP tool update_note. To edit in an editor, use nota open.`,
		Example: `  h=$(nota cat Plan --json | jq -r .hash)
  printf '# Plan\n\nNew text.\n' | nota edit Plan --body - --expected-hash "$h"`,
		Args:              exactArgs(1, "a note"),
		ValidArgsFunction: a.completeNotes,
		RunE: func(cmd *cobra.Command, args []string) error {
			if !cmd.Flags().Changed("body") {
				return usageErr("give the new body with --body - (stdin) or --body TEXT")
			}
			text := body
			if body == "-" {
				var err error
				if text, err = a.readStdin("body"); err != nil {
					return err
				}
			}
			p, err := a.resolve(args[0])
			if err != nil {
				return err
			}
			s, err := a.service()
			if err != nil {
				return err
			}
			if _, err := s.Update(mcp.UpdateInput{Note: p, Body: text, ExpectedHash: expected}); err != nil {
				if errors.Is(err, mcp.ErrConflict) {
					return &Error{Code: ExitConflict, Kind: "changed", Message: err.Error(),
						Hint: fmt.Sprintf("re-read it with nota cat %q --json, redo the edit on the new body and pass its hash as --expected-hash", p)}
				}
				return err
			}
			return a.printSaved(p)
		},
	}
	cmd.Flags().StringVar(&body, "body", "", "the new body; - reads it from stdin")
	cmd.Flags().StringVar(&expected, "expected-hash", "", "fail unless the note still has this hash (from nota cat --json)")
	return cmd
}

// trailingGlobalFlags strips --json, --intent X and --intent=X from the end
// of args (after the note and its text) and applies them.
func (a *app) trailingGlobalFlags(args []string) []string {
	for len(args) > 1 {
		n := len(args)
		switch {
		case args[n-1] == "--json":
			a.json = true
			args = args[:n-1]
		case strings.HasPrefix(args[n-1], "--intent="):
			a.intent = strings.TrimPrefix(args[n-1], "--intent=")
			args = args[:n-1]
		case n > 2 && args[n-2] == "--intent":
			a.intent = args[n-1]
			args = args[:n-2]
		default:
			return args
		}
	}
	return args
}
