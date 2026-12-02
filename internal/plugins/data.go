package plugins

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"

	"github.com/banjo/nota/internal/vault"
)

// MaxData caps a plugin's data.json (DataName).
const MaxData = 256 << 10

// ErrDataTooLarge: data.json would be larger than MaxData. ErrBadData:
// it is not one JSON value.
var (
	ErrDataTooLarge = fmt.Errorf("plugins: %s is larger than %d KB", DataName, MaxData>>10)
	ErrBadData      = fmt.Errorf("plugins: %s must be JSON", DataName)
)

// withCode finds the loaded plugin with the id that has code: only
// those have storage.
func withCode(v *vault.Vault, id string) (Plugin, error) {
	ps, err := Load(v)
	if err != nil {
		return Plugin{}, err
	}
	for _, p := range ps {
		if p.ID != id {
			continue
		}
		if p.Error != "" {
			return Plugin{}, fmt.Errorf("%w: %s", ErrBroken, p.Error)
		}
		if p.Main == "" {
			return Plugin{}, fmt.Errorf("%w: it has no code", ErrBroken)
		}
		return p, nil
	}
	return Plugin{}, ErrNotFound
}

// ReadData reads the plugin's data.json, the storage it keeps with the
// vault (docs/plugins.md): JSON null when there is none yet.
func ReadData(v *vault.Vault, id string) (json.RawMessage, error) {
	p, err := withCode(v, id)
	if err != nil {
		return nil, err
	}
	data, err := v.FS().ReadFile(p.Dir + "/" + DataName)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return json.RawMessage("null"), nil
	case err != nil:
		return nil, err
	case len(data) > MaxData:
		return nil, ErrDataTooLarge
	case !json.Valid(data):
		return nil, ErrBadData
	}
	return json.RawMessage(data), nil
}

// WriteData replaces the plugin's data.json with data, one JSON value
// of at most MaxData bytes. It writes through v, so the change syncs
// like any other file; data.json is not part of the plugin's hash, so
// the plugin stays enabled.
func WriteData(v *vault.Vault, id string, data []byte) error {
	if len(data) > MaxData {
		return ErrDataTooLarge
	}
	if !json.Valid(data) {
		return ErrBadData
	}
	p, err := withCode(v, id)
	if err != nil {
		return err
	}
	_, _, err = v.WriteFile(p.Dir+"/"+DataName, data)
	return err
}
