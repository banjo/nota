package cli

import (
	"slices"
	"testing"
)

func TestTrailingGlobalFlags(t *testing.T) {
	cases := []struct {
		args   []string
		want   []string
		json   bool
		intent string
	}{
		{[]string{"Log", "- item"}, []string{"Log", "- item"}, false, ""},
		{[]string{"Log", "-", "--json"}, []string{"Log", "-"}, true, ""},
		{[]string{"Log", "-", "--intent", "log a call"}, []string{"Log", "-"}, false, "log a call"},
		{[]string{"Log", "x", "--intent=log a call", "--json"}, []string{"Log", "x"}, true, "log a call"},
		{[]string{"Log", "--json", "--intent", "y"}, []string{"Log"}, true, "y"},
		{[]string{"Log", "--intent"}, []string{"Log", "--intent"}, false, ""},
		{[]string{"--json"}, []string{"--json"}, false, ""},
	}
	for _, c := range cases {
		a := &app{}
		got := a.trailingGlobalFlags(slices.Clone(c.args))
		if !slices.Equal(got, c.want) || a.json != c.json || a.intent != c.intent {
			t.Errorf("%q: got %q json=%v intent=%q, want %q json=%v intent=%q",
				c.args, got, a.json, a.intent, c.want, c.json, c.intent)
		}
	}
}
