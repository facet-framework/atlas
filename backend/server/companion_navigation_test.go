package server

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestNavigationRequiresASignedInCodex(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the fake agent is a shell script")
	}
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	bin := filepath.Join(dir, "codex")
	if navigationAvailable(context.Background()) {
		t.Fatal("Codex is missing")
	}
	for _, auth := range []struct {
		exit byte
		want bool
	}{{'1', false}, {'0', true}} {
		script := "#!/bin/sh\n[ \"$1 $2\" = 'login status' ] || exit 2\nexit " + string(auth.exit) + "\n"
		if err := os.WriteFile(bin, []byte(script), 0755); err != nil {
			t.Fatal(err)
		}
		if got := navigationAvailable(context.Background()); got != auth.want {
			t.Errorf("navigation availability = %v, want %v", got, auth.want)
		}
	}
}
