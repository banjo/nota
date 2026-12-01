package main

import (
	"os"

	"github.com/banjo/nota/internal/vault"
	"github.com/egoist/mygo"
)

// fileShell is how OpenFile reaches the OS; tests replace it.
type fileShell struct {
	// open opens a file in the OS's default app for it.
	open func(path string) error
	// reveal shows a file selected in the file manager.
	reveal func(path string)
}

func (s *Vault) fileShell() fileShell {
	if s.shell.open != nil {
		return s.shell
	}
	return fileShell{open: mygo.Shell.OpenPath, reveal: mygo.Shell.ShowItemInFolder}
}

// OpenFileResult says what OpenFile did.
type OpenFileResult struct {
	// Revealed is true when the file was shown in its folder instead of
	// opened: it was asked for, or the file is an executable.
	Revealed bool `json:"revealed"`
}

// OpenFile opens a vault file (an attachment a note links) in the OS's
// default app, or shows it in the file manager when reveal is set.
// Executables (vault.IsExecutable) are never opened, only shown: a vault
// syncs between devices, so a click must not run a file from elsewhere.
func (s *Vault) OpenFile(path string, reveal bool) (OpenFileResult, error) {
	if s.v == nil {
		return OpenFileResult{}, ErrNoVault
	}
	s.mu.Lock()
	abs, err := s.v.FileDiskPath(path)
	s.mu.Unlock()
	if err != nil {
		return OpenFileResult{}, err
	}
	info, err := os.Stat(abs)
	if err != nil {
		return OpenFileResult{}, err
	}
	sh := s.fileShell()
	if reveal || vault.IsExecutable(abs, info.Mode()) {
		sh.reveal(abs)
		return OpenFileResult{Revealed: true}, nil
	}
	return OpenFileResult{}, sh.open(abs)
}
