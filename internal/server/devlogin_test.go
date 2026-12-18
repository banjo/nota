package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const devOrigin = "http://localhost:5174"

func TestDevLogin(t *testing.T) {
	e, _ := authEnv(t, Config{DevLogin: true, RPID: "localhost", WebOrigins: []string{devOrigin}})
	b := e.browser()
	b.origin = devOrigin

	var cfg AuthConfig
	if st, m := b.call("GET", "/v1/auth/config", nil, &cfg); st != 200 || !cfg.DevLogin {
		t.Fatalf("config: %d %v %+v", st, m, cfg)
	}

	// A new email gets an account and a full session, no passkey needed.
	var out LoginResponse
	if st, m := b.call("POST", "/v1/auth/dev/login", DevLoginRequest{Email: "Dev@Example.com"}, &out); st != 200 {
		t.Fatalf("dev login: %d %v", st, m)
	}
	if out.User.Email != "dev@example.com" || out.NeedsPasskey {
		t.Fatalf("dev login: %+v", out)
	}
	var me MeResponse
	if st, m := b.call("GET", "/v1/auth/me", nil, &me); st != 200 || me.Via != "session" || me.NeedsPasskey {
		t.Fatalf("me: %d %v %+v", st, m, me)
	}
	if st, m := b.call("POST", "/v1/api/vaults", map[string]string{"name": "Notes"}, nil); st != 201 {
		t.Fatalf("create vault: %d %v", st, m)
	}

	// The same email again signs in to the same account.
	again := e.browser()
	again.origin = devOrigin
	var out2 LoginResponse
	if st, m := again.call("POST", "/v1/auth/dev/login", DevLoginRequest{Email: "dev@example.com"}, &out2); st != 200 || out2.User.ID != out.User.ID {
		t.Fatalf("second dev login: %d %v %+v", st, m, out2)
	}

	if st, m := b.call("POST", "/v1/auth/dev/login", DevLoginRequest{Email: "nope"}, nil); st != 400 {
		t.Fatalf("bad email: %d %v", st, m)
	}

	// Only from this machine, whatever the headers say.
	req := httptest.NewRequest("POST", "/v1/auth/dev/login", strings.NewReader(`{"email":"x@example.com"}`))
	req.RemoteAddr = "203.0.113.5:4000"
	req.Header.Set("Nota-Protocol", "1")
	req.Header.Set(HeaderClient, "web")
	req.Header.Set("X-Forwarded-For", "127.0.0.1")
	rec := httptest.NewRecorder()
	e.srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("remote dev login: %d %s", rec.Code, rec.Body)
	}
}

func TestDevLoginOff(t *testing.T) {
	e, _ := authEnv(t, Config{})
	b := e.browser()
	var cfg AuthConfig
	if st, _ := b.call("GET", "/v1/auth/config", nil, &cfg); st != 200 || cfg.DevLogin {
		t.Fatalf("config: %d %+v", st, cfg)
	}
	if st, m := b.call("POST", "/v1/auth/dev/login", DevLoginRequest{Email: "dev@example.com"}, nil); st == 200 {
		t.Fatalf("dev login without the flag: %d %v", st, m)
	}
}

func TestDevLoginNeedsLocalOrigins(t *testing.T) {
	for _, origins := range [][]string{nil, {testOrigin}, {devOrigin, testOrigin}} {
		_, err := New(context.Background(), Config{DataDir: t.TempDir(), DevLogin: true, WebOrigins: origins})
		if err == nil {
			t.Errorf("origins %v: started with dev login", origins)
		}
	}
	for _, origins := range [][]string{{devOrigin}, {"http://127.0.0.1:5174", "http://[::1]:5174"}} {
		srv, err := New(context.Background(), Config{DataDir: t.TempDir(), DevLogin: true, WebOrigins: origins})
		if err != nil {
			t.Errorf("origins %v: %v", origins, err)
			continue
		}
		srv.Close()
	}
}
