package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/facet-framework/atlas/backend/internal/aimodels"
	"github.com/facet-framework/atlas/backend/internal/navigation"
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

// fakeCodex writes a codex executable that answers one navigation turn as the
// given model and opens the destination "records". It prints its whole side of
// the exchange at once and then drains its input, so the host's requests never
// meet a closed pipe.
func fakeCodex(t *testing.T, dir, model string) {
	t.Helper()
	protocol := strings.Join([]string{
		`{"id":1,"result":{}}`,
		`{"id":7,"result":{"config":{"mcp_servers":{}}}}`,
		`{"id":2,"result":{"model":"` + model + `","thread":{"id":"atlas"}}}`,
		`{"id":8,"result":{"data":[],"nextCursor":null}}`,
		`{"id":3,"result":{"turn":{"id":"turn"}}}`,
		`{"id":4,"method":"item/tool/call","params":{"threadId":"atlas","tool":"atlas_route","arguments":{"action":"open","id":"records"}}}`,
		`{"method":"item/completed","params":{"threadId":"atlas","item":{"type":"agentMessage","text":"Answered by ` + model + `."}}}`,
		`{"method":"turn/completed","params":{"threadId":"atlas","turn":{"status":"completed"}}}`,
	}, "\n")
	script := "#!/bin/sh\ncat <<'STREAM'\n" + protocol + "\nSTREAM\nexec cat >/dev/null\n"
	if err := os.WriteFile(filepath.Join(dir, "codex"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
}

// Every configured Codex model, not only the preselected one, runs a Codex
// navigation turn with that model. Claude Code does not know Codex model
// names, so such a choice must never reach it.
func TestEveryConfiguredCodexModelRunsANavigationTurn(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the fake agents are shell scripts")
	}
	reg := project(t, map[string]string{"src/main.go": "package main\n"})
	claudeCalled := filepath.Join(t.TempDir(), "claude-called")
	claude := filepath.Join(t.TempDir(), "claude")
	if err := os.WriteFile(claude, []byte("#!/bin/sh\ntouch '"+claudeCalled+"'\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	s := &Server{Registry: reg, Assets: fstest.MapFS{}, Companion: &Companion{Root: reg.Root, Bin: claude}}
	server := httptest.NewServer(s.Handler())
	defer server.Close()
	srv := server.URL
	models := aimodels.GPT()
	if len(models) < 3 {
		t.Fatalf("configured Codex models = %+v, want Luna, Terra and Sol", models)
	}
	for _, m := range models {
		t.Run(m.Label, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
			fakeCodex(t, dir, m.ID)
			screenID, err := s.screenStore().putContext(screen{Page: "/", Destinations: []navigation.Destination{{ID: "records", Label: "Records"}}})
			if err != nil {
				t.Fatal(err)
			}
			res, err := companionGET(srv + CompanionPath + "?q=" + url.QueryEscape("Where are the records?") +
				"&model=" + url.QueryEscape(m.ID) + "&screen=" + screenID)
			if err != nil {
				t.Fatal(err)
			}
			body, err := io.ReadAll(res.Body)
			res.Body.Close()
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, event := range events(t, string(body)) {
				var step CompanionStep
				if err := json.Unmarshal([]byte(event[1]), &step); err != nil {
					t.Fatal(err)
				}
				got = append(got, step.Kind+"|"+step.Model+"|"+step.Text+"|"+step.Target)
			}
			want := []string{"status|" + m.ID + "||", "text||Answered by " + m.ID + ".|", "done|" + m.ID + "||records"}
			if strings.Join(got, "\n") != strings.Join(want, "\n") {
				t.Errorf("steps =\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
			}
		})
	}
	if _, err := os.Stat(claudeCalled); err == nil {
		t.Error("a Codex model choice started Claude Code")
	}
}
