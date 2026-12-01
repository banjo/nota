package plugins

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"

	"github.com/banjo/nota/internal/vault"
)

// DataName is the plugin's own storage (Phase 2), the one file at the
// plugin's root that is not part of its hash: it changes as the plugin
// runs.
const DataName = "data.json"

// MaxFolder caps a plugin's folder, MaxMain its code.
const (
	MaxFolder = 5 << 20
	MaxMain   = 2 << 20
)

// ErrNotFound: no plugin has the id. ErrBroken: it did not load.
var (
	ErrNotFound = errors.New("plugins: no such plugin")
	ErrBroken   = errors.New("plugins: the plugin is broken")
)

// fileInfo is one file of a plugin, relative to its folder (NFC).
type fileInfo struct {
	rel, name string // rel for the hash; name is the vault path
	size      int64
	stamp     string
}

// files lists the files of the plugin folder dir, sorted by NFC path.
// Anything but regular files and folders (a symlink) breaks the plugin,
// as do two paths that are the same after NFC or case folding (they
// would be one file on some systems and two on others).
func files(fsys vault.FS, dir string) ([]fileInfo, error) {
	var out []fileInfo
	var total int64
	seen := map[string]string{}
	var walk func(sub string) error
	walk = func(sub string) error {
		entries, err := fsys.ReadDir(dir + sub)
		if err != nil {
			return err
		}
		for _, e := range entries {
			rel := strings.TrimPrefix(sub+"/"+e.Name(), "/")
			name := dir + "/" + rel
			norm := vault.NFC(rel)
			if prev, ok := seen[strings.ToLower(norm)]; ok {
				return fmt.Errorf("%q and %q are the same name on some systems", prev, rel)
			}
			seen[strings.ToLower(norm)] = rel
			switch t := e.Type(); {
			case t.IsDir():
				if err := walk("/" + rel); err != nil {
					return err
				}
			case t.IsRegular():
				info, err := e.Info()
				if err != nil {
					return err
				}
				total += info.Size()
				if total > MaxFolder {
					return fmt.Errorf("the folder is larger than %d MB", MaxFolder>>20)
				}
				if rel == DataName {
					continue
				}
				out = append(out, fileInfo{rel: norm, name: name, size: info.Size(),
					stamp: strconv.FormatInt(info.ModTime().UnixNano(), 10)})
			default:
				return fmt.Errorf("%s is a link or a special file; plugins may only have plain files", rel)
			}
		}
		return nil
	}
	if err := walk(""); err != nil {
		return nil, err
	}
	sort.Slice(out, func(i, j int) bool { return out[i].rel < out[j].rel })
	return out, nil
}

// Hash is the hash of a plugin's files: sha256 over path, NUL, length,
// NUL and the bytes of every file, sorted by NFC path, as lowercase hex.
// files maps NFC paths relative to the plugin's folder to their bytes,
// without data.json at the root.
func Hash(files map[string][]byte) string {
	paths := make([]string, 0, len(files))
	for p := range files {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	h := sha256.New()
	for _, p := range paths {
		fmt.Fprintf(h, "%s\x00%d\x00", p, len(files[p]))
		h.Write(files[p])
	}
	return hex.EncodeToString(h.Sum(nil))
}

// read reads every file of a plugin once and checks main.
func read(fsys vault.FS, dir, main string) (map[string][]byte, error) {
	list, err := files(fsys, dir)
	if err != nil {
		return nil, err
	}
	data := make(map[string][]byte, len(list))
	for _, f := range list {
		b, err := fsys.ReadFile(f.name)
		if err != nil {
			return nil, err
		}
		data[f.rel] = b
	}
	code, ok := data[vault.NFC(main)]
	switch {
	case !ok:
		return nil, fmt.Errorf("main %q is missing", main)
	case len(code) > MaxMain:
		return nil, fmt.Errorf("main %q is larger than %d MB", main, MaxMain>>20)
	}
	return data, nil
}

// The hashes of the plugin list, by the folder and every file's path,
// size and modification time: Load runs on every list request.
var cache = struct {
	sync.Mutex
	m map[string]string
}{m: map[string]string{}}

func listHash(fsys vault.FS, dir, main string) (string, error) {
	list, err := files(fsys, dir)
	if err != nil {
		return "", err
	}
	var key strings.Builder
	key.WriteString(dir + "\x00" + main)
	for _, f := range list {
		fmt.Fprintf(&key, "\x00%s\x00%d\x00%s", f.rel, f.size, f.stamp)
	}
	cache.Lock()
	h, ok := cache.m[key.String()]
	cache.Unlock()
	if ok {
		return h, nil
	}
	data, err := read(fsys, dir, main)
	if err != nil {
		return "", err
	}
	h = Hash(data)
	cache.Lock()
	if len(cache.m) > 256 {
		clear(cache.m)
	}
	cache.m[key.String()] = h
	cache.Unlock()
	return h, nil
}

// Code is a plugin's code with the hash of the files it was read with.
type Code struct {
	Hash string `json:"hash"`
	Code string `json:"code"`
}

// ReadCode reads the plugin with the id: every file once, hashed, and
// main from the same bytes, so the code returned is the code the hash
// pins. ErrNotFound for an unknown id, ErrBroken (wrapped with the
// reason) for a plugin that did not load or has no code.
func ReadCode(v *vault.Vault, id string) (Code, error) {
	ps, err := Load(v)
	if err != nil {
		return Code{}, err
	}
	for _, p := range ps {
		if p.ID != id {
			continue
		}
		if p.Error != "" {
			return Code{}, fmt.Errorf("%w: %s", ErrBroken, p.Error)
		}
		if p.Main == "" {
			return Code{}, fmt.Errorf("%w: it has no code", ErrBroken)
		}
		data, err := read(v.FS(), p.Dir, p.Main)
		if err != nil {
			return Code{}, fmt.Errorf("%w: %v", ErrBroken, err)
		}
		return Code{Hash: Hash(data), Code: string(data[vault.NFC(p.Main)])}, nil
	}
	return Code{}, ErrNotFound
}
