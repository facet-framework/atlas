// The anchors in this file belong to a fixture project written into a
// temporary directory: @facet-ignore-file
package server

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

func TestParseTrustedOriginNormalisesExactOrigins(t *testing.T) {
	for raw, want := range map[string]string{
		"https://atlas.vpn.example.com":      "https://atlas.vpn.example.com",
		"HTTPS://Atlas.VPN.Example.com/":     "https://atlas.vpn.example.com",
		"https://atlas.vpn.example.com:443":  "https://atlas.vpn.example.com",
		"https://atlas.vpn.example.com:8443": "https://atlas.vpn.example.com:8443",
		"http://atlas.lan:80":                "http://atlas.lan",
		"http://atlas.lan:7317":              "http://atlas.lan:7317",
		"  https://atlas.vpn.example.com  ":  "https://atlas.vpn.example.com",
		"https://[2001:DB8::1]:8443":         "https://[2001:db8::1]:8443",
		"https://192.0.2.10":                 "https://192.0.2.10",
	} {
		got, err := ParseTrustedOrigin(raw)
		if err != nil {
			t.Errorf("ParseTrustedOrigin(%q) = %v", raw, err)
			continue
		}
		if got.String() != want {
			t.Errorf("ParseTrustedOrigin(%q) = %q, want %q", raw, got.String(), want)
		}
	}
}

func TestParseTrustedOriginRefusesAnythingButOneExactOrigin(t *testing.T) {
	for raw, reason := range map[string]string{
		"":                            "empty",
		"atlas.vpn.example.com":       "https://",
		"ftp://atlas.vpn.example.com": "https://",
		"wss://atlas.vpn.example.com": "https://",
		"https://":                    "no host",
		"https://user:secret@atlas.vpn.example.com": "user info",
		"https://user@atlas.vpn.example.com":        "user info",
		"https://atlas.vpn.example.com/reader":      "path",
		"https://atlas.vpn.example.com/?x=1":        "query",
		"https://atlas.vpn.example.com?":            "query",
		"https://atlas.vpn.example.com/#top":        "fragment",
		"https://atlas.vpn.example.com#":            "fragment",
		"https://*.vpn.example.com":                 "wildcard",
		"https://atlas.vpn.example.com:0":           "port",
		"https://atlas.vpn.example.com:70000":       "port",
		"https://atlas.vpn.example.com:":            "port",
		"https://atlas.vpn.example.com.":            "dot",
	} {
		_, err := ParseTrustedOrigin(raw)
		if err == nil {
			t.Errorf("ParseTrustedOrigin(%q) accepted", raw)
			continue
		}
		if !strings.Contains(err.Error(), reason) {
			t.Errorf("ParseTrustedOrigin(%q) = %q, want a reason containing %q", raw, err, reason)
		}
	}
}

func TestParseTrustedOriginsDropsDuplicates(t *testing.T) {
	got, err := ParseTrustedOrigins([]string{"https://atlas.vpn.example.com", "https://ATLAS.vpn.example.com:443/"})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 {
		t.Fatalf("ParseTrustedOrigins = %v, want one origin", got)
	}
	if _, err := ParseTrustedOrigins([]string{"https://atlas.vpn.example.com", "https://*.example.com"}); err == nil {
		t.Fatal("ParseTrustedOrigins accepted a list with a wildcard entry")
	}
}

func mustTrusted(t *testing.T, raw ...string) []TrustedOrigin {
	t.Helper()
	origins, err := ParseTrustedOrigins(raw)
	if err != nil {
		t.Fatal(err)
	}
	return origins
}

func TestTrustedOriginHostIsAdmittedOnAnyListener(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	trusted := mustTrusted(t, "https://atlas.vpn.example.com", "https://reader.example.com:8443")
	local := &net.TCPAddr{IP: net.ParseIP("192.0.2.10"), Port: 7317}
	for _, tc := range []struct {
		name, listen, host string
		want               int
	}{
		{name: "bare host behind the proxy, loopback listener", listen: "127.0.0.1", host: "atlas.vpn.example.com", want: http.StatusNoContent},
		{name: "bare host, network listener", listen: "0.0.0.0", host: "atlas.vpn.example.com", want: http.StatusNoContent},
		{name: "host in another case", listen: "127.0.0.1", host: "ATLAS.vpn.example.com", want: http.StatusNoContent},
		{name: "host with the default port", listen: "127.0.0.1", host: "atlas.vpn.example.com:443", want: http.StatusNoContent},
		{name: "host with the origin's port", listen: "127.0.0.1", host: "reader.example.com:8443", want: http.StatusNoContent},
		{name: "host with another port", listen: "127.0.0.1", host: "atlas.vpn.example.com:7317", want: http.StatusForbidden},
		{name: "suffix lookalike", listen: "127.0.0.1", host: "atlas.vpn.example.com.evil.com", want: http.StatusForbidden},
		{name: "subdomain", listen: "127.0.0.1", host: "x.atlas.vpn.example.com", want: http.StatusForbidden},
		{name: "parent domain", listen: "127.0.0.1", host: "vpn.example.com", want: http.StatusForbidden},
		{name: "loopback still works", listen: "127.0.0.1", host: "127.0.0.1:7317", want: http.StatusNoContent},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:7317/", nil)
			req.Host = tc.host
			req = req.WithContext(context.WithValue(req.Context(), http.LocalAddrContextKey, local))
			rec := httptest.NewRecorder()
			readerHostOnly(tc.listen, trusted, ok).ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d", rec.Code, tc.want)
			}
		})
	}
}

func TestForwardedHeadersDoNotAdmitAForeignHost(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	trusted := mustTrusted(t, "https://atlas.vpn.example.com")
	req := httptest.NewRequest(http.MethodGet, "http://attacker.example/", nil)
	req.Header.Set("X-Forwarded-Host", "atlas.vpn.example.com")
	req.Header.Set("X-Forwarded-Proto", "https")
	req.Header.Set("Forwarded", "host=atlas.vpn.example.com;proto=https")
	rec := httptest.NewRecorder()
	readerHostOnly("127.0.0.1", trusted, ok).ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
}

// trustedReaderStatus sends one request through the reader's guards, as
// Server.Handler composes them, and returns the status.
func trustedReaderStatus(t *testing.T, listen, host string, headers map[string]string) int {
	t.Helper()
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	trusted := mustTrusted(t, "https://atlas.vpn.example.com")
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:7317"+PluginCallPath, nil)
	req.Host = host
	for name, value := range headers {
		req.Header.Set(name, value)
	}
	rec := httptest.NewRecorder()
	readerHostOnly(listen, trusted, sameServerOnly(ok)).ServeHTTP(rec, req)
	return rec.Code
}

func TestTrustedOriginCountsAsTheReadersOwnOrigin(t *testing.T) {
	const host = "atlas.vpn.example.com"
	for _, tc := range []struct {
		name    string
		host    string
		headers map[string]string
		want    int
	}{
		{name: "trusted origin", host: host, headers: map[string]string{"Origin": "https://atlas.vpn.example.com"}, want: http.StatusNoContent},
		{name: "trusted origin with its default port", host: host, headers: map[string]string{"Origin": "https://atlas.vpn.example.com:443"}, want: http.StatusNoContent},
		{name: "trusted referrer without origin", host: host, headers: map[string]string{"Referer": "https://atlas.vpn.example.com/record/demo?x=1"}, want: http.StatusNoContent},
		{name: "same-origin fetch metadata", host: host, headers: map[string]string{"Sec-Fetch-Site": "same-origin"}, want: http.StatusNoContent},
		{name: "foreign origin", host: host, headers: map[string]string{"Origin": "https://evil.example.com"}, want: http.StatusForbidden},
		{name: "http variant of the trusted origin", host: host, headers: map[string]string{"Origin": "http://atlas.vpn.example.com"}, want: http.StatusForbidden},
		{name: "http variant as referrer", host: host, headers: map[string]string{"Referer": "http://atlas.vpn.example.com/"}, want: http.StatusForbidden},
		{name: "trusted origin on another port", host: host, headers: map[string]string{"Origin": "https://atlas.vpn.example.com:8443"}, want: http.StatusForbidden},
		{name: "suffix lookalike origin", host: host, headers: map[string]string{"Origin": "https://atlas.vpn.example.com.evil.com"}, want: http.StatusForbidden},
		{name: "user info in referrer", host: host, headers: map[string]string{"Referer": "https://user@atlas.vpn.example.com/"}, want: http.StatusForbidden},
		{name: "no origin, referrer or metadata", host: host, want: http.StatusForbidden},
		{name: "nginx default: upstream address as Host", host: "127.0.0.1:7317", headers: map[string]string{"Origin": "https://atlas.vpn.example.com"}, want: http.StatusNoContent},
		{name: "nginx default with trusted referrer", host: "127.0.0.1:7317", headers: map[string]string{"Referer": "https://atlas.vpn.example.com/record/demo"}, want: http.StatusNoContent},
		{name: "loopback host with foreign origin", host: "127.0.0.1:7317", headers: map[string]string{"Origin": "https://evil.example.com"}, want: http.StatusForbidden},
		{name: "loopback host with the http variant", host: "127.0.0.1:7317", headers: map[string]string{"Origin": "http://atlas.vpn.example.com"}, want: http.StatusForbidden},
		{name: "trusted origin but foreign host", host: "evil.example.com", headers: map[string]string{"Origin": "https://atlas.vpn.example.com"}, want: http.StatusForbidden},
		{
			name: "forwarded host spoofing", host: "evil.example.com",
			headers: map[string]string{"Origin": "https://atlas.vpn.example.com", "X-Forwarded-Host": host, "X-Forwarded-Proto": "https"},
			want:    http.StatusForbidden,
		},
		{name: "plain loopback reader unchanged", host: "127.0.0.1:7317", headers: map[string]string{"Origin": "http://127.0.0.1:7317"}, want: http.StatusNoContent},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := trustedReaderStatus(t, "127.0.0.1", tc.host, tc.headers); got != tc.want {
				t.Fatalf("status = %d, want %d", got, tc.want)
			}
		})
	}
}

// A listener named by atlas.host keeps its plain-HTTP origin when the same
// name is also trusted over HTTPS: the trusted origin adds to it.
func TestTrustedOriginAddsToTheListenersOwnOrigin(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	trusted := mustTrusted(t, "https://atlas.lan")
	for _, tc := range []struct {
		host, origin string
		want         int
	}{
		{host: "atlas.lan:7317", origin: "http://atlas.lan:7317", want: http.StatusNoContent},
		{host: "atlas.lan", origin: "https://atlas.lan", want: http.StatusNoContent},
		{host: "atlas.lan:7317", origin: "https://atlas.lan", want: http.StatusNoContent},
		{host: "atlas.lan:7317", origin: "http://atlas.lan", want: http.StatusForbidden},
		{host: "atlas.lan", origin: "https://evil.example", want: http.StatusForbidden},
	} {
		req := httptest.NewRequest(http.MethodPost, "http://"+tc.host+PluginCallPath, nil)
		req.Header.Set("Origin", tc.origin)
		rec := httptest.NewRecorder()
		readerHostOnly("atlas.lan", trusted, sameServerOnly(ok)).ServeHTTP(rec, req)
		if rec.Code != tc.want {
			t.Errorf("Host %s, Origin %s: status = %d, want %d", tc.host, tc.origin, rec.Code, tc.want)
		}
	}
}

// The real handler over a real socket, as a TLS-terminating proxy reaches
// it: Host and Origin name the trusted HTTPS origin.
func TestAProxiedTrustedOriginReachesTheCorpus(t *testing.T) {
	trusted := mustTrusted(t, "https://atlas.vpn.example.com")
	reg := project(t, map[string]string{
		"docs/facets/features/tasks/create/quick-add.yaml": quickAdd,
		"src/quick_add.ts": "// @facet: tasks/create/quick-add\nexport function quickAdd() {}\n",
	})
	proxied := httptest.NewServer((&Server{Registry: reg, Companion: &Companion{Root: reg.Root, Bin: filepath.Join(t.TempDir(), "no-agent-here")}, TrustedOrigins: trusted}).Handler())
	t.Cleanup(proxied.Close)
	for _, tc := range []struct {
		name, host, origin string
		want               int
	}{
		{name: "trusted", host: "atlas.vpn.example.com", origin: "https://atlas.vpn.example.com", want: http.StatusOK},
		{name: "foreign origin", host: "atlas.vpn.example.com", origin: "https://evil.example.com", want: http.StatusForbidden},
		{name: "http variant", host: "atlas.vpn.example.com", origin: "http://atlas.vpn.example.com", want: http.StatusForbidden},
		{name: "lookalike host", host: "atlas.vpn.example.com.evil.com", origin: "https://atlas.vpn.example.com", want: http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			res, body := hostGuardDo(t, proxied, http.MethodGet, StreamPath, tc.host, http.Header{"Origin": {tc.origin}})
			if res.StatusCode != tc.want {
				t.Fatalf("status %d, want %d: %q", res.StatusCode, tc.want, body)
			}
			if tc.want == http.StatusOK && !strings.Contains(body, "tasks/create/quick-add") {
				t.Fatalf("corpus stream did not answer: %q", body)
			}
		})
	}
}

func TestParseTrustedOriginRefusesANonASCIIHost(t *testing.T) {
	_, err := ParseTrustedOrigin("https://atlas.b\u00fccher.example")
	if err == nil || !strings.Contains(err.Error(), "punycode") {
		t.Fatalf("ParseTrustedOrigin accepted a Unicode host: %v", err)
	}
	if _, err := ParseTrustedOrigin("https://atlas.xn--bcher-kva.example"); err != nil {
		t.Fatalf("ParseTrustedOrigin refused the punycode form: %v", err)
	}
}

// The scheme is part of the origin even when the port is the same.
func TestTrustedOriginOnANonDefaultPortRefusesTheHTTPScheme(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	trusted := mustTrusted(t, "https://a:8443")
	for origin, want := range map[string]int{
		"https://a:8443": http.StatusNoContent,
		"http://a:8443":  http.StatusForbidden,
	} {
		req := httptest.NewRequest(http.MethodPost, "http://a:8443"+PluginCallPath, nil)
		req.Header.Set("Origin", origin)
		rec := httptest.NewRecorder()
		readerHostOnly("127.0.0.1", trusted, sameServerOnly(ok)).ServeHTTP(rec, req)
		if rec.Code != want {
			t.Errorf("Origin %s: status = %d, want %d", origin, rec.Code, want)
		}
	}
}

func TestPluginSessionCookieIsSecureOnlyForATrustedHTTPSPage(t *testing.T) {
	assets := fstest.MapFS{"index.html": {Data: []byte(`<div id="atlas"></div>`)}}
	s := &Server{Assets: assets, TrustedOrigins: mustTrusted(t, "https://atlas.vpn.example.com", "http://atlas.lan:7317")}
	for _, tc := range []struct {
		host, referer string
		want          bool
	}{
		{host: "atlas.vpn.example.com", referer: "https://atlas.vpn.example.com/records", want: true},
		{host: "127.0.0.1:7317", referer: "https://atlas.vpn.example.com/records", want: true},
		{host: "atlas.vpn.example.com", referer: "", want: false},
		{host: "atlas.lan:7317", referer: "http://atlas.lan:7317/", want: false},
		{host: "127.0.0.1:7317", referer: "http://127.0.0.1:7317/", want: false},
		{host: "127.0.0.1:7317", referer: "https://evil.example.com/", want: false},
	} {
		req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:7317/", nil)
		req.Host = tc.host
		req.Header.Set("Sec-Fetch-Dest", "document")
		if tc.referer != "" {
			req.Header.Set("Referer", tc.referer)
		}
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		cookies := rec.Result().Cookies()
		if len(cookies) != 1 {
			t.Fatalf("Host %s: cookies = %v, want the plugin session", tc.host, cookies)
		}
		if cookies[0].Secure != tc.want {
			t.Errorf("Host %s, Referer %q: Secure = %t, want %t", tc.host, tc.referer, cookies[0].Secure, tc.want)
		}
	}
}

// A network listener's own IP, like a loopback name, may carry the trusted
// Origin: an outer proxy that rewrites Host to the container address sends it.
func TestTrustedOriginWithTheListenerAddressAsHost(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	trusted := mustTrusted(t, "https://atlas.vpn.example.com")
	local := &net.TCPAddr{IP: net.ParseIP("192.0.2.10"), Port: 7317}
	for _, tc := range []struct {
		host, origin string
		want         int
	}{
		{host: "192.0.2.10:7317", origin: "https://atlas.vpn.example.com", want: http.StatusNoContent},
		{host: "192.0.2.10:7317", origin: "https://evil.example.com", want: http.StatusForbidden},
		{host: "192.0.2.11:7317", origin: "https://atlas.vpn.example.com", want: http.StatusForbidden},
		{host: "evil.example.com", origin: "https://atlas.vpn.example.com", want: http.StatusForbidden},
	} {
		req := httptest.NewRequest(http.MethodPost, "http://"+tc.host+PluginCallPath, nil)
		req.Header.Set("Origin", tc.origin)
		req = req.WithContext(context.WithValue(req.Context(), http.LocalAddrContextKey, local))
		rec := httptest.NewRecorder()
		readerHostOnly("0.0.0.0", trusted, sameServerOnly(ok)).ServeHTTP(rec, req)
		if rec.Code != tc.want {
			t.Errorf("Host %s, Origin %s: status = %d, want %d", tc.host, tc.origin, rec.Code, tc.want)
		}
	}
}

// nginx buffers proxied responses unless the upstream asks it not to; the
// corpus and companion streams must reach the browser event by event.
func TestEventStreamsAskProxiesNotToBuffer(t *testing.T) {
	reg := project(t, map[string]string{
		"docs/facets/features/tasks/create/quick-add.yaml": quickAdd,
		"src/quick_add.ts": "// @facet: tasks/create/quick-add\nexport function quickAdd() {}\n",
	})
	srv := httptest.NewServer((&Server{Registry: reg, Companion: &Companion{Root: reg.Root, Bin: filepath.Join(t.TempDir(), "no-agent-here")}}).Handler())
	t.Cleanup(srv.Close)
	for _, path := range []string{StreamPath, CompanionPath + "?q=hello"} {
		res, _ := hostGuardDo(t, srv, http.MethodGet, path, "", nil)
		if res.Header.Get("Content-Type") == "text/event-stream" && res.Header.Get("X-Accel-Buffering") != "no" {
			t.Errorf("%s: X-Accel-Buffering = %q, want no", path, res.Header.Get("X-Accel-Buffering"))
		}
		if path == StreamPath && res.Header.Get("Content-Type") != "text/event-stream" {
			t.Errorf("%s: not an event stream", path)
		}
	}
}
