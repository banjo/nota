package cli

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/spf13/cobra"

	"github.com/banjo/nota/internal/index"
	"github.com/banjo/nota/internal/views"
)

// boardOut is `nota board --json`: the view's board keys and its notes
// grouped into columns by views.GroupBoard (the app's board, same rules).
type boardOut struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	File    string `json:"file"`
	GroupBy string `json:"group_by"`
	views.Board
}

func (a *app) boardCmd() *cobra.Command {
	return &cobra.Command{
		Use:   "board <view>",
		Short: "Print a board view (layout: board) as its columns with their notes",
		Long: `Print a saved view whose file has layout: board and group_by as the app
shows it: No status first (notes without the key), then the configured
columns in order (or the values found, A–Z), then Other for values
without a column. Notes keep the view's sort; hidden values are left
out and counted. With --json the columns carry the full note entries
(properties, tasks, parent). To move a card, set the group_by key:
nota set <note> <key>=<value> (nota set <note> --unset <key> for No status).`,
		Example: `  nota board plans
  nota board Plans --json`,
		Args: exactArgs(1, "a view id or name"),
		RunE: func(_ *cobra.Command, args []string) error {
			ix, err := a.index()
			if err != nil {
				return err
			}
			vs, err := a.loadViews()
			if err != nil {
				return err
			}
			vw, ok := views.Find(vs, args[0])
			if !ok {
				return &Error{Code: ExitNotFound, Kind: "not_found", Message: fmt.Sprintf("no view %q", args[0]),
					Hint: "nota views lists the saved views"}
			}
			if !vw.IsBoard() {
				return &Error{Code: ExitUsage, Kind: "not_a_board", Message: fmt.Sprintf("view %q is a list, not a board", vw.ID),
					Hint: fmt.Sprintf("add layout: board and group_by: <key> to %s, or use nota ls --view %s", vw.File, vw.ID)}
			}
			es, err := views.Eval(ix, vw)
			if err != nil {
				return err
			}
			b := views.GroupBoard(vw, es)
			a.setResults(len(es) - b.Hidden)
			if a.json {
				return a.printJSON(boardOut{ID: vw.ID, Name: vw.Name, File: vw.File, GroupBy: vw.GroupBy, Board: b})
			}
			return printBoard(a, vw, b)
		},
	}
}

// printBoard writes a board as text: a "Label (n)" line per column, then
// its notes indented (path, title, done/total when the note has
// checkboxes, ↑ parent folder note).
func printBoard(a *app, vw views.View, b views.Board) error {
	var sb strings.Builder
	for i, c := range b.Columns {
		if i > 0 {
			sb.WriteByte('\n')
		}
		fmt.Fprintf(&sb, "%s (%d)\n", c.Label, len(c.Notes))
		rows := make([][]string, len(c.Notes))
		for j, e := range c.Notes {
			meta := []string{}
			for _, m := range []string{progress(e.Tasks), parent(e.Parent)} {
				if m != "" {
					meta = append(meta, m)
				}
			}
			rows[j] = []string{"  " + e.Path, e.Title, strings.Join(meta, "  ")}
		}
		if err := table(&sb, rows); err != nil {
			return err
		}
	}
	if b.Hidden > 0 {
		fmt.Fprintf(&sb, "\n%d hidden (%s: %s)\n", b.Hidden, vw.GroupBy, strings.Join(vw.Hidden, ", "))
	}
	if b.ReadOnly {
		fmt.Fprintf(&sb, "\nread-only: a note lists several values under %s\n", vw.GroupBy)
	}
	_, err := a.stdout.Write([]byte(sb.String()))
	return err
}

func progress(t *index.TaskCount) string {
	if t == nil || t.Open+t.Done == 0 {
		return ""
	}
	return strconv.Itoa(t.Done) + "/" + strconv.Itoa(t.Open+t.Done)
}

func parent(p *index.Parent) string {
	if p == nil {
		return ""
	}
	return "↑ " + p.Title
}
