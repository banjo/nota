package cli

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/spf13/cobra"

	"github.com/banjo/nota/internal/edit"
	"github.com/banjo/nota/internal/vault"
)

// maxAttachment is the most a file may be: the sync server's default
// (NOTA_SERVER_MAX_FILE_SIZE) and the app's cap.
const maxAttachment = 100 << 20

func (a *app) attachCmd() *cobra.Command {
	var note string
	cmd := &cobra.Command{
		Use:   "attach <file> [--note <note>]",
		Short: "Copy a file into the vault's Attachments folder",
		Long: `Copy a file of any type (a PDF, a document, an image…) into the vault's
Attachments folder, under its own name or with " 2", " 3" … when that is
taken, and print its vault path. With --note the file is also linked at
the end of that note: [name](path) for a file, ![](path) for an image,
as the app does when a file is dropped in. Notes (.md) are imported, not
attached; files over 100 MB are refused, as sync would.`,
		Example: `  nota attach ~/Downloads/Kontrakt.pdf
  nota attach --note "Möte med Åsa" scan.png`,
		Args: exactArgs(1, "the file to attach"),
		ValidArgsFunction: func(*cobra.Command, []string, string) ([]string, cobra.ShellCompDirective) {
			return nil, cobra.ShellCompDirectiveDefault
		},
		RunE: func(_ *cobra.Command, args []string) error {
			src := args[0]
			st, err := os.Stat(src)
			switch {
			case errors.Is(err, fs.ErrNotExist):
				return usageErr("no file at %s", src)
			case err != nil:
				return err
			case !st.Mode().IsRegular():
				return usageErr("%s is not a file", src)
			case vault.IsNote(src):
				return usageErr("%s is a note; import it with `nota import` or `nota add -`", filepath.Base(src))
			case st.Size() > maxAttachment:
				return &Error{Code: ExitError, Kind: "too_large", Message: fmt.Sprintf("%s is larger than 100 MB", filepath.Base(src))}
			}
			if err := a.openVault(false); err != nil {
				return err
			}
			// Find the note first: a missing note must not leave a file behind.
			target := ""
			if note != "" {
				if target, err = a.resolve(note); err != nil {
					return err
				}
				n, err := a.vault.Read(target)
				if err != nil {
					return err
				}
				if err := checkFrontmatter(n); err != nil {
					return err
				}
			}
			data, err := os.ReadFile(src)
			if err != nil {
				return err
			}
			if _, err := a.index(); err != nil {
				return err
			}
			p, err := a.vault.SaveAttachment(filepath.Base(src), data)
			if err != nil {
				return err
			}
			a.attrs = append(a.attrs, "path", p, "size", len(data))
			link := ""
			if target != "" {
				link = vault.FileLink(target, p)
				n, err := a.vault.Read(target)
				if err != nil {
					return err
				}
				if _, _, err := a.vault.Save(target, edit.Append(n.Raw, link)); err != nil {
					return err
				}
			}
			if a.json {
				out := map[string]any{"path": p, "size": len(data)}
				if target != "" {
					out["note"], out["link"] = target, link
				}
				return a.printJSON(out)
			}
			fmt.Fprintln(a.stdout, p)
			return nil
		},
	}
	cmd.Flags().StringVar(&note, "note", "", "also link the file at the end of this note")
	_ = cmd.RegisterFlagCompletionFunc("note", a.completeNotes)
	return cmd
}
