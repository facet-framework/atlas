package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	facet "github.com/facet-framework/core/registry"
)

// The probe answers whatever Host or Origin it carries, and says nothing
// about what the reader serves.
func TestHealthzAnswersProbesFromAnyHost(t *testing.T) {
	srv := hostGuardServer(t)
	for _, host := range []string{"", "evil.example", "10.0.0.7:7317", "atlas-reader.internal"} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			res, body := hostGuardDo(t, srv, method, HealthzPath, host, http.Header{"Origin": {"https://evil.example"}})
			if res.StatusCode != http.StatusOK {
				t.Fatalf("%s /healthz with Host %q: status %d", method, host, res.StatusCode)
			}
			want := "ok\n"
			if method == http.MethodHead {
				want = ""
			}
			if body != want {
				t.Errorf("%s /healthz with Host %q: body %q, want %q", method, host, body, want)
			}
			for name, value := range map[string]string{
				"Content-Type":           "text/plain; charset=utf-8",
				"Cache-Control":          "no-store",
				"X-Content-Type-Options": "nosniff",
			} {
				if got := res.Header.Get(name); got != value {
					t.Errorf("%s /healthz: %s = %q, want %q", method, name, got, value)
				}
			}
			if len(res.Cookies()) != 0 {
				t.Errorf("%s /healthz set a cookie", method)
			}
		}
	}
	res, body := hostGuardDo(t, srv, http.MethodGet, HealthzPath+"?probe=1", "evil.example", nil)
	if res.StatusCode != http.StatusOK || body != "ok\n" {
		t.Errorf("/healthz with a query: status %d, body %q", res.StatusCode, body)
	}
}

func TestHealthzRefusesOtherMethods(t *testing.T) {
	srv := hostGuardServer(t)
	for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodDelete} {
		req, err := http.NewRequest(method, srv.URL+HealthzPath, strings.NewReader("{}"))
		if err != nil {
			t.Fatal(err)
		}
		res, err := srv.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusMethodNotAllowed || res.Header.Get("Allow") != "GET, HEAD" {
			t.Errorf("%s /healthz: status %d, Allow %q", method, res.StatusCode, res.Header.Get("Allow"))
		}
	}
}

// Only the exact path skips the guards.
func TestHealthzIsTheOnlyExemption(t *testing.T) {
	srv := hostGuardServer(t)
	for _, path := range []string{"/healthz/", "/healthzx", "/healthz/x", "/api/healthz", "/Healthz"} {
		res, body := hostGuardDo(t, srv, http.MethodGet, path, "evil.example", nil)
		if res.StatusCode != http.StatusForbidden || !strings.Contains(body, hostRefusal) {
			t.Errorf("GET %s with a foreign Host: status %d, body %q; want the host refusal", path, res.StatusCode, body)
		}
	}
}

func TestGlobalReaderAnswersHealthz(t *testing.T) {
	handler, closeGlobal, err := NewGlobal(context.Background(), t.TempDir()+"/settings.json", func(reg facet.Registry) *Server { return &Server{Registry: reg} })
	if err != nil {
		t.Fatal(err)
	}
	defer closeGlobal()
	req := httptest.NewRequest(http.MethodGet, "http://10.0.0.7"+HealthzPath, nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Body.String() != "ok\n" {
		t.Fatalf("global /healthz: status %d, body %q", rec.Code, rec.Body.String())
	}
}
