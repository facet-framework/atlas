package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAtlasDeleteSessionsIsOffUnlessTheConfigurationSaysTrue(t *testing.T) {
	for config, want := range map[string]bool{
		"":                            false,
		"atlas:\n  host: 127.0.0.1\n": false,
		"atlas:\n  companion: {}\n":   false,
		"atlas:\n  companion:\n    delete_sessions: false\n": false,
		"atlas:\n  companion:\n    delete_sessions: true\n":  true,
	} {
		path := filepath.Join(t.TempDir(), ".facetrc.yaml")
		if err := os.WriteFile(path, []byte(config), 0o600); err != nil {
			t.Fatal(err)
		}
		got, err := atlasDeleteSessions(path)
		if err != nil {
			t.Fatalf("%q: %v", config, err)
		}
		if got != want {
			t.Errorf("%q: delete_sessions = %t, want %t", config, got, want)
		}
	}
	if got, err := atlasDeleteSessions(""); err != nil || got {
		t.Errorf("without a configuration: %t, %v", got, err)
	}
}

func TestAtlasDeleteSessionsRefusesAValueThatIsNotABoolean(t *testing.T) {
	for _, config := range []string{
		"atlas:\n  companion:\n    delete_sessions: sometimes\n",
		"atlas:\n  companion:\n    delete_sessions: [true]\n",
		"atlas:\n  companion: true\n",
	} {
		path := filepath.Join(t.TempDir(), ".facetrc.yaml")
		if err := os.WriteFile(path, []byte(config), 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := atlasDeleteSessions(path); err == nil {
			t.Errorf("%q was accepted", config)
		}
	}
}

func TestAtlasDeleteSessionsReportsBrokenYAMLAsSuch(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".facetrc.yaml")
	if err := os.WriteFile(path, []byte("atlas:\n  companion:\n    delete_sessions: [true\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := atlasDeleteSessions(path)
	if err == nil {
		t.Fatal("broken YAML was accepted")
	}
	if strings.Contains(err.Error(), "must be true or false") {
		t.Errorf("a parse error reads as a wrong value: %v", err)
	}
	wrong := filepath.Join(t.TempDir(), ".facetrc.yaml")
	if err := os.WriteFile(wrong, []byte("atlas:\n  companion:\n    delete_sessions: sometimes\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := atlasDeleteSessions(wrong); err == nil || !strings.Contains(err.Error(), "must be true or false") {
		t.Errorf("a wrong value is not named as such: %v", err)
	}
}
