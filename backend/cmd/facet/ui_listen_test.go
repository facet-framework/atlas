package main

import (
	"os"
	"path/filepath"
	"testing"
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
