package views

import (
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"unicode"

	"github.com/banjo/nota/internal/vault"
)

// Spec is a new view: what Create writes into .nota/views/<slug>.yaml.
// Where values are scalars (strings, numbers, booleans), as in a file.
type Spec struct {
	Name    string         `json:"name"`
	Where   map[string]any `json:"where,omitempty"`
	Tag     string         `json:"tag,omitempty"`
	Folder  string         `json:"folder,omitempty"`
	Sort    string         `json:"sort,omitempty"`
	Layout  string         `json:"layout,omitempty"`
	GroupBy string         `json:"group_by,omitempty"`
}

// Create writes a new view file named after the view (a slug of the name,
// with -2, -3… when that file is taken) and returns the view. A view with
// the same name (ignoring case) is ErrExists; a spec Parse would refuse
// (a board without group_by, a bad sort) is invalid and writes nothing.
func Create(v *vault.Vault, s Spec) (View, error) {
	name := vault.NFC(strings.TrimSpace(s.Name))
	if name == "" {
		return View{}, vault.Invalid(errors.New("a view needs a name"))
	}
	vs, err := Load(v)
	if err != nil {
		return View{}, err
	}
	if _, ok := Find(vs, name); ok {
		return View{}, fmt.Errorf("a view named %q: %w", name, vault.ErrExists)
	}
	data, err := specYAML(name, s)
	if err != nil {
		return View{}, vault.Invalid(err)
	}
	vw, err := Parse(data)
	if err != nil {
		return View{}, vault.Invalid(err)
	}
	id := freeID(v, vs, slug(name))
	rel := ".nota/views/" + id + ".yaml"
	if _, _, err := v.WriteFile(rel, data); err != nil {
		return View{}, err
	}
	vw.ID, vw.File = id, rel
	return vw, nil
}

// specYAML is the file Create writes: one key per line, values quoted the
// way setKey quotes them, where keys sorted.
func specYAML(name string, s Spec) ([]byte, error) {
	var b strings.Builder
	line := func(k, v string) {
		if v = strings.TrimSpace(v); v != "" {
			b.WriteString(k + ": " + strconv.Quote(v) + "\n")
		}
	}
	line("name", name)
	if len(s.Where) > 0 {
		keys := make([]string, 0, len(s.Where))
		for k := range s.Where {
			keys = append(keys, k)
		}
		slices.Sort(keys)
		b.WriteString("where:\n")
		for _, k := range keys {
			if strings.TrimSpace(k) == "" {
				return nil, errors.New("where: empty key")
			}
			val, ok := scalar(s.Where[k])
			if !ok {
				return nil, fmt.Errorf("where.%s: value must be a string, number or boolean", k)
			}
			if _, isStr := s.Where[k].(string); isStr {
				val = strconv.Quote(val)
			}
			b.WriteString("  " + yamlKey(k) + ": " + val + "\n")
		}
	}
	line("tag", s.Tag)
	line("folder", s.Folder)
	line("sort", s.Sort)
	line("layout", s.Layout)
	line("group_by", s.GroupBy)
	return []byte(b.String()), nil
}

// yamlKey is a where key as YAML: plain when it is a simple word, quoted
// otherwise.
func yamlKey(k string) string {
	for _, r := range k {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) && r != '_' && r != '-' {
			return strconv.Quote(k)
		}
	}
	return k
}

// slug is a view's file name from its name: lower case, letters and
// digits kept (any script), everything else one dash.
func slug(name string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(name) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			if dash && b.Len() > 0 {
				b.WriteByte('-')
			}
			dash = false
			b.WriteRune(r)
			continue
		}
		dash = true
	}
	if b.Len() == 0 {
		return "view"
	}
	return b.String()
}

// freeID is base, or base-2, base-3…: the first no view and no file has.
func freeID(v *vault.Vault, vs []View, base string) string {
	taken := func(id string) bool {
		for _, vw := range vs {
			if strings.EqualFold(vw.ID, id) {
				return true
			}
		}
		return v.FileExists(".nota/views/"+id+".yaml") || v.FileExists(".nota/views/"+id+".yml")
	}
	id := base
	for n := 2; taken(id); n++ {
		id = base + "-" + strconv.Itoa(n)
	}
	return id
}

// SetLayout shows a view as a board or a list by editing its layout line
// (and group_by, when given), keeping every other line and comment as it
// is. LayoutList removes the layout line (a list is the default) and
// leaves group_by, so the board comes back as it was. A board needs a
// group_by, in the file or given.
func SetLayout(v *vault.Vault, id, layout, groupBy string) (View, error) {
	switch layout {
	case LayoutList, LayoutBoard:
	default:
		return View{}, vault.Invalid(fmt.Errorf("layout: %q is not a known value (%q or %q)", layout, LayoutList, LayoutBoard))
	}
	vs, err := Load(v)
	if err != nil {
		return View{}, err
	}
	vw, ok := Find(vs, id)
	if !ok {
		return View{}, fmt.Errorf("no view %q: %w", id, vault.ErrNotFound)
	}
	data, err := v.ReadFile(vw.File)
	if err != nil {
		return View{}, err
	}
	if groupBy = strings.TrimSpace(groupBy); groupBy != "" {
		data = setKey(data, "group_by", groupBy)
	}
	if layout == LayoutBoard {
		data = setKey(data, "layout", LayoutBoard)
	} else {
		data = setKey(data, "layout", "")
	}
	nv, err := Parse(data)
	if err != nil {
		return View{}, vault.Invalid(fmt.Errorf("views: %s: %w", vw.File, err))
	}
	if _, _, err := v.WriteFile(vw.File, data); err != nil {
		return View{}, err
	}
	nv.ID, nv.File = vw.ID, vw.File
	if nv.Name == "" {
		nv.Name = nv.ID
	}
	return nv, nil
}
