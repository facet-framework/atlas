package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestAtlasListenConfigReadsHostAndPort(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, ".facetrc.yaml")
	if err := os.WriteFile(path, []byte("atlas:\n  host: 0.0.0.0\n  port: 7455\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	host, port, err := atlasListenConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	if host != "0.0.0.0" || port == nil || *port != 7455 {
		t.Fatalf("atlasListenConfig = %q, %v; want 0.0.0.0, 7455", host, port)
	}
}

func TestAtlasListenConfigDefaultsToLoopbackWithoutAPort(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, ".facetrc.yaml")
	if err := os.WriteFile(path, []byte("registries: {}\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	host, port, err := atlasListenConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	if host != "127.0.0.1" || port != nil {
		t.Fatalf("atlasListenConfig = %q, %v; want 127.0.0.1, nil", host, port)
	}
}

func TestLoopbackHostTellsLocalFromReachableAddresses(t *testing.T) {
	for host, want := range map[string]bool{
		"127.0.0.1": true, "::1": true, "localhost": true, "LOCALHOST": true,
		"0.0.0.0": false, "::": false, "192.168.1.20": false, "atlas.example": false,
	} {
		if got := loopbackHost(host); got != want {
			t.Errorf("loopbackHost(%q) = %v, want %v", host, got, want)
		}
	}
}

func TestAtlasTrustedOriginsReadsAndNormalisesTheList(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, ".facetrc.yaml")
	config := "atlas:\n  trusted_origins:\n    - https://Atlas.VPN.example.com:443/\n    - http://atlas.lan:7317\n"
	if err := os.WriteFile(path, []byte(config), 0o600); err != nil {
		t.Fatal(err)
	}
	origins, err := atlasTrustedOrigins(path)
	if err != nil {
		t.Fatal(err)
	}
	if got := trustedList(origins); got != "https://atlas.vpn.example.com, http://atlas.lan:7317" {
		t.Fatalf("atlasTrustedOrigins = %q", got)
	}
}

func TestAtlasTrustedOriginsRefusesAnInvalidEntry(t *testing.T) {
	for name, config := range map[string]string{
		"wildcard":   "atlas:\n  trusted_origins: [\"https://*.example.com\"]\n",
		"path":       "atlas:\n  trusted_origins: [\"https://atlas.example.com/reader\"]\n",
		"user info":  "atlas:\n  trusted_origins: [\"https://me@atlas.example.com\"]\n",
		"no scheme":  "atlas:\n  trusted_origins: [\"atlas.example.com\"]\n",
		"not a list": "atlas:\n  trusted_origins: https://atlas.example.com\n",
	} {
		t.Run(name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), ".facetrc.yaml")
			if err := os.WriteFile(path, []byte(config), 0o600); err != nil {
				t.Fatal(err)
			}
			_, err := atlasTrustedOrigins(path)
			if err == nil || !strings.Contains(err.Error(), "atlas.trusted_origins") {
				t.Fatalf("atlasTrustedOrigins = %v, want an error naming atlas.trusted_origins", err)
			}
		})
	}
}

func TestAtlasTrustedOriginsIsEmptyWithoutTheKey(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".facetrc.yaml")
	if err := os.WriteFile(path, []byte("atlas:\n  host: 127.0.0.1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	origins, err := atlasTrustedOrigins(path)
	if err != nil || len(origins) != 0 {
		t.Fatalf("atlasTrustedOrigins = %v, %v; want none", origins, err)
	}
}

func TestUIRefusesToStartWithAnInvalidTrustedOrigin(t *testing.T) {
	_, err := runUI(t, t.TempDir(), "--trusted-origin", "https://atlas.example.com", "--trusted-origin", "https://*.example.com")
	if err == nil || !strings.Contains(err.Error(), "--trusted-origin") || !strings.Contains(err.Error(), "wildcard") {
		t.Fatalf("facet ui accepted a wildcard trusted origin: %v", err)
	}
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, ".facetrc.yaml"), []byte("atlas:\n  trusted_origins: [\"https://user@atlas.example.com\"]\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err = runUI(t, root)
	if err == nil || !strings.Contains(err.Error(), "atlas.trusted_origins") || !strings.Contains(err.Error(), "user info") {
		t.Fatalf("facet ui accepted user info in atlas.trusted_origins: %v", err)
	}
}

// --global serves a loopback-only catalogue of every local workspace and
// reads no project configuration, so it trusts no proxy origin either.
func TestGlobalReaderRefusesATrustedOrigin(t *testing.T) {
	cmd := newRootCmd()
	var out strings.Builder
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"ui", "--global", "--no-open", "--trusted-origin", "https://atlas.example.com"})
	err := cmd.Execute()
	if err == nil || !strings.Contains(err.Error(), "--global cannot be combined with --trusted-origin") {
		t.Fatalf("facet ui --global accepted --trusted-origin: %v", err)
	}
}

// syncedOutput collects what facet ui prints and signals once it is ready.
type syncedOutput struct {
	mu    sync.Mutex
	text  strings.Builder
	ready chan struct{}
	once  sync.Once
}

func (o *syncedOutput) Write(p []byte) (int, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.text.Write(p)
	if strings.Contains(o.text.String(), "Stop with Ctrl-C.") {
		o.once.Do(func() { close(o.ready) })
	}
	return len(p), nil
}

func TestUIPrintsTheTrustedOriginsAndWarns(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	t.Setenv("FACET_ATLAS_MCP_READ_TOKEN", "")
	t.Setenv("FACET_ATLAS_MCP_WRITE_TOKEN", "")
	root := t.TempDir()
	record := filepath.Join(root, "docs/facets/features/demo/thing/widget.yaml")
	if err := os.MkdirAll(filepath.Dir(record), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(record, []byte("schema_version: \"0.1\"\nid: demo/thing/widget\nlifecycle: active\nintent:\n  summary: Trusted origin project.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, ".facetrc.yaml"), []byte("atlas:\n  trusted_origins: [\"https://ignored.example.com\"]\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cmd := newRootCmd()
	out := &syncedOutput{ready: make(chan struct{})}
	cmd.SetOut(out)
	cmd.SetErr(out)
	cmd.SetArgs([]string{"ui", "--root", root, "--no-open", "--port", "0", "--companion-bin", filepath.Join(root, "no-agent"),
		"--trusted-origin", "https://Atlas.VPN.example.com:443", "--trusted-origin", "https://reader.example.com:8443"})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- cmd.ExecuteContext(ctx) }()
	select {
	case <-out.ready:
	case err := <-done:
		t.Fatalf("facet ui exited: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("facet ui did not start")
	}
	cancel()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	out.mu.Lock()
	printed := out.text.String()
	out.mu.Unlock()
	for _, want := range []string{
		"Trusted:     https://atlas.vpn.example.com/\n",
		"Trusted:     https://reader.example.com:8443/\n",
		"Warning:     trusting https://atlas.vpn.example.com, https://reader.example.com:8443.",
	} {
		if !strings.Contains(printed, want) {
			t.Errorf("output lacks %q:\n%s", want, printed)
		}
	}
	// The flag replaces the configured list.
	if strings.Contains(printed, "ignored.example.com") {
		t.Errorf("--trusted-origin did not replace atlas.trusted_origins:\n%s", printed)
	}
	// A loopback listener prints no listener warning.
	if strings.Contains(printed, "reachable from other machines") {
		t.Errorf("loopback listener warned:\n%s", printed)
	}
}
