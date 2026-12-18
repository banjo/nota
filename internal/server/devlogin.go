package server

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"

	"github.com/banjo/nota/internal/protocol"
)

// DevLoginRequest signs a local browser in as Email, creating the
// account when it is new (Config.DevLogin).
type DevLoginRequest struct {
	Email string `json:"email"`
}

// checkDevOrigins refuses dev login unless every web origin is a
// loopback address: it is for a web app running on this machine only.
func checkDevOrigins(origins []string) error {
	if len(origins) == 0 {
		return errors.New("server: dev login needs a local web origin (NOTA_SERVER_WEB_ORIGIN=http://localhost:5174)")
	}
	for _, o := range origins {
		u, err := url.Parse(o)
		if err != nil || !loopbackHost(u.Hostname()) {
			return fmt.Errorf("server: dev login only works with local web origins, not %q", o)
		}
	}
	return nil
}

func loopbackHost(h string) bool {
	if h == "localhost" {
		return true
	}
	a, err := netip.ParseAddr(h)
	return err == nil && a.Unmap().IsLoopback()
}

// loopbackPeer reports whether the TCP peer is this machine. The
// X-Forwarded-For header is not believed here, whatever the proxies.
func loopbackPeer(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	return loopbackHost(host)
}

func (s *Server) devLogin(w http.ResponseWriter, r *http.Request, _ Principal) error {
	if !loopbackPeer(r) {
		return &apiErr{http.StatusForbidden, protocol.Error{Code: CodeForbidden, Message: "dev login only answers requests from this machine"}}
	}
	var req DevLoginRequest
	if err := decodeJSON(r, &req); err != nil {
		return err
	}
	email, err := NormalizeEmail(req.Email)
	if err != nil {
		return badRequest("%v", err)
	}
	ctx := r.Context()
	u, err := s.store.UserByEmail(ctx, email)
	if errors.Is(err, ErrNotFound) {
		u, err = s.store.AddUser(ctx, email)
	}
	if err != nil {
		return err
	}
	if err := s.startSession(w, r, u.ID, false); err != nil {
		return err
	}
	left, err := s.store.RecoveryCodesLeft(ctx, u.ID)
	if err != nil {
		return err
	}
	ri := info(r)
	ri.user = u.Email
	ri.attrs = append(ri.attrs, "dev_login", true)
	writeJSON(w, http.StatusOK, LoginResponse{User: userInfo(u), RecoveryCodesLeft: left})
	return nil
}
