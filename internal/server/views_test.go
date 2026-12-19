package server

import (
	"testing"

	"github.com/banjo/nota/internal/protocol"
	"github.com/banjo/nota/internal/views"
)

func TestWebAPICreateViewAndLayout(t *testing.T) {
	e, _ := authEnv(t, Config{Signup: SignupOpen})
	b, tok := webUser(t, e, "anton@example.com")
	for p, c := range map[string]string{
		"Plans/A.md":              "---\ntype: plan\nstatus: active\n---\n# A\n",
		".nota/views/drafts.yaml": "# kept\nname: Drafts\nwhere: { status: draft }\n",
	} {
		if st, _, err := e.put(tok, p, 0, c); st != 200 {
			t.Fatalf("put %s: %d %v", p, st, err)
		}
	}

	var vi ViewInfo
	spec := views.Spec{Name: "Plans", Where: map[string]any{"type": "plan"}, Layout: "board", GroupBy: "status"}
	if st, m := b.call("POST", api+"/views", spec, &vi); st != 201 || vi.ID != "plans" || vi.GroupBy != "status" || vi.Count != 1 {
		t.Fatalf("create: %d %v %+v", st, m, vi)
	}
	// A version of the web device: it syncs.
	res, body := e.do(tok, "GET", protocol.FilePath("main", ".nota/views/plans.yaml"), nil, "")
	if res.StatusCode != 200 || string(body) != "name: \"Plans\"\nwhere:\n  type: \"plan\"\nlayout: \"board\"\ngroup_by: \"status\"\n" {
		t.Fatalf("plans.yaml: %d %q", res.StatusCode, body)
	}
	if st, m := b.call("POST", api+"/views", spec, nil); st != 409 || code(m) != protocol.CodeExists {
		t.Fatalf("same name: %d %v", st, m)
	}
	if st, m := b.call("POST", api+"/views", views.Spec{Name: "X", Layout: "board"}, nil); st != 400 {
		t.Fatalf("board without key: %d %v", st, m)
	}

	if st, m := b.call("PUT", api+"/views/drafts/layout", LayoutRequest{Layout: "board", GroupBy: "status"}, &vi); st != 200 || vi.Layout != "board" {
		t.Fatalf("as board: %d %v %+v", st, m, vi)
	}
	res, body = e.do(tok, "GET", protocol.FilePath("main", ".nota/views/drafts.yaml"), nil, "")
	if string(body) != "# kept\nname: Drafts\nlayout: \"board\"\ngroup_by: \"status\"\nwhere: { status: draft }\n" {
		t.Fatalf("drafts.yaml: %d %q", res.StatusCode, body)
	}
	var list ViewInfo
	if st, m := b.call("PUT", api+"/views/drafts/layout", LayoutRequest{Layout: "list"}, &list); st != 200 || list.Layout != "" || list.GroupBy != "status" {
		t.Fatalf("as list: %d %v %+v", st, m, list)
	}
	if st, m := b.call("PUT", api+"/views/nope/layout", LayoutRequest{Layout: "board", GroupBy: "x"}, nil); st != 404 {
		t.Fatalf("missing view: %d %v", st, m)
	}
	if st, m := b.call("PUT", api+"/views/drafts/layout", LayoutRequest{Layout: "table"}, nil); st != 400 {
		t.Fatalf("unknown layout: %d %v", st, m)
	}
}
