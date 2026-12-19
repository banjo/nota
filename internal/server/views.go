package server

import (
	"net/http"

	"github.com/banjo/nota/internal/icons"
	"github.com/banjo/nota/internal/views"
)

// LayoutRequest is the body of PUT …/views/{id}/layout: "board" or
// "list", and the key a board's columns come from (optional when the
// file has one).
type LayoutRequest struct {
	Layout  string `json:"layout"`
	GroupBy string `json:"group_by,omitempty"`
}

// viewInfo is a view with its count and icon drawn, as GET …/views has it.
// ws.mu is held.
func viewInfo(ws *workspace, vw views.View) (ViewInfo, error) {
	es, err := views.Eval(ws.ix, vw)
	if err != nil {
		return ViewInfo{}, badRequest("view %s: %v", vw.ID, err)
	}
	l := icons.LookOf(vw.Icon, vw.Color)
	vw.Color = l.Color
	return ViewInfo{View: vw, SVG: l.SVG, Count: len(es)}, nil
}

// apiCreateView writes a new view file (views.Create), as a version of the
// calling device.
func (s *Server) apiCreateView(w http.ResponseWriter, r *http.Request, p Principal) error {
	var req views.Spec
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	ws, err := s.openWS(r, p)
	if err != nil {
		return err
	}
	ws.mu.Lock()
	defer ws.mu.Unlock()
	ed, err := ws.editor(p.Device)
	if err != nil {
		return err
	}
	vw, err := views.Create(ed, req)
	if err != nil {
		return vaultErr(err)
	}
	vi, err := viewInfo(ws, vw)
	if err != nil {
		return err
	}
	info(r).attrs = append(info(r).attrs, "view", vw.ID)
	writeJSON(w, http.StatusCreated, vi)
	return nil
}

// apiViewLayout shows a view as a board or a list (views.SetLayout).
func (s *Server) apiViewLayout(w http.ResponseWriter, r *http.Request, p Principal) error {
	var req LayoutRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	ws, err := s.openWS(r, p)
	if err != nil {
		return err
	}
	ws.mu.Lock()
	defer ws.mu.Unlock()
	ed, err := ws.editor(p.Device)
	if err != nil {
		return err
	}
	vw, err := views.SetLayout(ed, r.PathValue("id"), req.Layout, req.GroupBy)
	if err != nil {
		return vaultErr(err)
	}
	vi, err := viewInfo(ws, vw)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, vi)
	return nil
}
