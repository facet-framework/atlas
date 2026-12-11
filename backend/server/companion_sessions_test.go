package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/facet-framework/core/registry"
)

const (
	sessionA = "711d92e4-96da-44ba-8e5f-0ba5f0e31a68"
	sessionB = "96c61ef1-4e85-4188-a5fe-722884467321"
)

// sessionHome is a real Claude Code configuration directory in a temp
// directory, with a repository the companion works in.
type sessionHome struct {
	claude, root, project string
}

func newSessionHome(t *testing.T) sessionHome {
	t.Helper()
	claude := t.TempDir()
	t.Setenv("CLAUDE_CONFIG_DIR", claude)
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	project := filepath.Join(claude, "projects", claudeProjectSlug(root))
	mkdirs(t, project)
	return sessionHome{claude: claude, root: root, project: project}
}

func mkdirs(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
}

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	mkdirs(t, filepath.Dir(path))
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

// transcript is a session file in the shape Claude Code writes: the profile
// as an agent-setting entry first, then messages that carry the cwd.
func transcript(id, profile, cwd string) string {
	lines := []string{}
	if profile != "" {
		lines = append(lines, `{"type":"agent-setting","agentSetting":"`+profile+`","sessionId":"`+id+`"}`)
	}
	lines = append(lines,
		`{"type":"session-owner","via":"login","sessionId":"`+id+`"}`,
		`{"type":"user","cwd":"`+cwd+`","sessionId":"`+id+`","message":{"role":"user","content":"What is this?"}}`,
		`{"type":"assistant","cwd":"`+cwd+`","sessionId":"`+id+`","message":{"role":"assistant","content":[{"type":"text","text":"A repository."}]}}`,
	)
	return strings.Join(lines, "\n") + "\n"
}

// companionSession writes a transcript the companion ran in h.root, with a
// session directory beside it.
func (h sessionHome) companionSession(t *testing.T, id string) {
	t.Helper()
	writeFile(t, filepath.Join(h.project, id+".jsonl"), transcript(id, companionProfile, h.root))
	writeFile(t, filepath.Join(h.project, id, "tool-results", "read.txt"), "large result")
}

func exists(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}

// tree lists every path below dir, relative to it, without following links.
func tree(t *testing.T, dir string) []string {
	t.Helper()
	var out []string
	err := filepath.Walk(dir, func(path string, _ os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if rel, _ := filepath.Rel(dir, path); rel != "." {
			out = append(out, filepath.ToSlash(rel))
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	sort.Strings(out)
	return out
}

func sessionServer(t *testing.T, root string, enabled bool) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer((&Server{Registry: facet.Registry{Root: root}, DeleteCompanionSessions: enabled}).Handler())
	t.Cleanup(srv.Close)
	return srv
}

// deleteSession sends the request the reader sends, with the given Origin.
func deleteSession(t *testing.T, srv *httptest.Server, id, origin string) (int, sessionDeletion) {
	t.Helper()
	req, err := http.NewRequest(http.MethodDelete, srv.URL+"/api/companion/session/"+id, nil)
	if err != nil {
		t.Fatal(err)
	}
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var body sessionDeletion
	_ = json.NewDecoder(res.Body).Decode(&body)
	return res.StatusCode, body
}

func TestDeletingASessionRemovesItsTranscriptAndDirectoryAndNothingElse(t *testing.T) {
	h := newSessionHome(t)
	h.companionSession(t, sessionA)
	h.companionSession(t, sessionB)
	writeFile(t, filepath.Join(h.project, "memory", "notes.md"), "kept")
	other := filepath.Join(h.claude, "projects", "-elsewhere")
	writeFile(t, filepath.Join(other, sessionA+".jsonl"), transcript(sessionA, companionProfile, "/elsewhere"))
	srv := sessionServer(t, h.root, true)

	status, body := deleteSession(t, srv, sessionA, srv.URL)
	if status != http.StatusOK || body.Result != sessionDeleted {
		t.Fatalf("delete = %d %+v", status, body)
	}
	if got := strings.Join(body.Files, ","); got != sessionA+".jsonl,"+sessionA+"/" {
		t.Errorf("files = %q", got)
	}
	want := []string{
		"memory", "memory/notes.md",
		sessionB, sessionB + "/tool-results", sessionB + "/tool-results/read.txt",
		sessionB + ".jsonl",
	}
	sort.Strings(want)
	if got := tree(t, h.project); strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("project directory after deletion:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	if !exists(filepath.Join(other, sessionA+".jsonl")) {
		t.Error("the same id in another project's directory was deleted")
	}

	status, body = deleteSession(t, srv, sessionA, srv.URL)
	if status != http.StatusNotFound || body.Result != sessionNotFound {
		t.Errorf("second delete = %d %+v, want not-found", status, body)
	}
}

func TestSessionDeletionIsRefusedWhileTheSettingIsOff(t *testing.T) {
	h := newSessionHome(t)
	h.companionSession(t, sessionA)
	srv := sessionServer(t, h.root, false)

	status, body := deleteSession(t, srv, sessionA, srv.URL)
	if status != http.StatusForbidden || body.Result != sessionRefused {
		t.Fatalf("delete = %d %+v, want refused", status, body)
	}
	if !exists(filepath.Join(h.project, sessionA+".jsonl")) || !exists(filepath.Join(h.project, sessionA)) {
		t.Error("files were deleted with the setting off")
	}

	for enabled, want := range map[bool]bool{false: false, true: true} {
		res, err := readerGET(sessionServer(t, h.root, enabled).URL + CompanionStatePath)
		if err != nil {
			t.Fatal(err)
		}
		var state struct {
			DeleteSessions bool `json:"deleteSessions"`
		}
		_ = json.NewDecoder(res.Body).Decode(&state)
		res.Body.Close()
		if state.DeleteSessions != want {
			t.Errorf("state with the setting %t reports deleteSessions %t", enabled, state.DeleteSessions)
		}
	}
}

func TestSessionDeletionRefusesAForeignOrigin(t *testing.T) {
	h := newSessionHome(t)
	h.companionSession(t, sessionA)
	srv := sessionServer(t, h.root, true)

	for _, origin := range []string{"http://evil.example", "null", ""} {
		status, _ := deleteSession(t, srv, sessionA, origin)
		if status != http.StatusForbidden {
			t.Errorf("Origin %q: status %d, want 403", origin, status)
		}
	}
	if !exists(filepath.Join(h.project, sessionA+".jsonl")) {
		t.Error("a foreign origin deleted the transcript")
	}
}

func TestSessionDeletionAcceptsOnlyAUUID(t *testing.T) {
	h := newSessionHome(t)
	h.companionSession(t, sessionA)
	// Targets a traversal or a pattern could reach if the id were trusted.
	victim := filepath.Join(h.claude, "victim.jsonl")
	writeFile(t, victim, "kept")
	writeFile(t, filepath.Join(h.project, "x.jsonl"), "kept")

	for _, id := range []string{
		"", "../victim", "../../victim", "..", "*", "?", sessionA[:35] + "*",
		sessionA + ".jsonl", sessionA + "/..", "x", sessionA + "\x00", "/" + sessionA,
	} {
		if got := deleteCompanionSession(h.root, id); got.Result != sessionRefused || got.status != http.StatusBadRequest {
			t.Errorf("id %q: %+v, want refused as invalid", id, got)
		}
	}
	srv := sessionServer(t, h.root, true)
	for _, id := range []string{"..%2Fvictim", "%2E%2E%2F%2E%2E%2Fvictim", "%2A"} {
		if status, body := deleteSession(t, srv, id, srv.URL); status == http.StatusOK || body.Result == sessionDeleted {
			t.Errorf("id %q over HTTP: %d %+v", id, status, body)
		}
	}
	for _, path := range []string{victim, filepath.Join(h.project, "x.jsonl"), filepath.Join(h.project, sessionA+".jsonl")} {
		if !exists(path) {
			t.Errorf("%s was deleted", path)
		}
	}
}

func TestSessionDeletionDoesNotFollowSymbolicLinks(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symbolic links need privileges on Windows")
	}
	outside := t.TempDir()
	outsideFile := filepath.Join(outside, "outside.jsonl")
	outsideDir := filepath.Join(outside, "dir")

	t.Run("transcript is a link", func(t *testing.T) {
		h := newSessionHome(t)
		writeFile(t, outsideFile, transcript(sessionA, companionProfile, h.root))
		link := filepath.Join(h.project, sessionA+".jsonl")
		if err := os.Symlink(outsideFile, link); err != nil {
			t.Fatal(err)
		}
		if got := deleteCompanionSession(h.root, sessionA); got.Result != sessionRefused {
			t.Errorf("got %+v, want refused", got)
		}
		if !exists(outsideFile) || !exists(link) {
			t.Error("a linked transcript or its target was deleted")
		}
	})

	t.Run("transcript links to another session", func(t *testing.T) {
		h := newSessionHome(t)
		h.companionSession(t, sessionB)
		target := filepath.Join(h.project, sessionB+".jsonl")
		writeFile(t, target, transcript(sessionA, companionProfile, h.root))
		link := filepath.Join(h.project, sessionA+".jsonl")
		if err := os.Symlink(target, link); err != nil {
			t.Fatal(err)
		}
		if got := deleteCompanionSession(h.root, sessionA); got.Result != sessionRefused || got.status != http.StatusForbidden {
			t.Errorf("got %+v, want refused with 403", got)
		}
		if !exists(target) || !exists(link) {
			t.Error("a linked transcript or its target was deleted")
		}
	})

	t.Run("session directory is a link", func(t *testing.T) {
		h := newSessionHome(t)
		writeFile(t, filepath.Join(h.project, sessionA+".jsonl"), transcript(sessionA, companionProfile, h.root))
		writeFile(t, filepath.Join(outsideDir, "keep.txt"), "kept")
		if err := os.Symlink(outsideDir, filepath.Join(h.project, sessionA)); err != nil {
			t.Fatal(err)
		}
		if got := deleteCompanionSession(h.root, sessionA); got.Result != sessionRefused {
			t.Errorf("got %+v, want refused", got)
		}
		if !exists(filepath.Join(outsideDir, "keep.txt")) || !exists(filepath.Join(h.project, sessionA+".jsonl")) {
			t.Error("files were deleted through a linked session directory")
		}
	})

	t.Run("project directory is a link", func(t *testing.T) {
		h := newSessionHome(t)
		elsewhere := filepath.Join(outside, "project")
		writeFile(t, filepath.Join(elsewhere, sessionA+".jsonl"), transcript(sessionA, companionProfile, h.root))
		if err := os.Remove(h.project); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(elsewhere, h.project); err != nil {
			t.Fatal(err)
		}
		if got := deleteCompanionSession(h.root, sessionA); got.Result != sessionRefused {
			t.Errorf("got %+v, want refused", got)
		}
		if !exists(filepath.Join(elsewhere, sessionA+".jsonl")) {
			t.Error("a transcript behind a linked project directory was deleted")
		}
	})

	t.Run("link inside the session directory", func(t *testing.T) {
		h := newSessionHome(t)
		h.companionSession(t, sessionA)
		target := filepath.Join(outside, "inner-target.txt")
		writeFile(t, target, "kept")
		if err := os.Symlink(target, filepath.Join(h.project, sessionA, "tool-results", "escape")); err != nil {
			t.Fatal(err)
		}
		if got := deleteCompanionSession(h.root, sessionA); got.Result != sessionDeleted {
			t.Fatalf("got %+v, want deleted", got)
		}
		if exists(filepath.Join(h.project, sessionA)) {
			t.Error("the session directory is still there")
		}
		if !exists(target) {
			t.Error("the target of a link inside the session directory was deleted")
		}
	})
}

func TestSessionDeletionRefusesSessionsTheCompanionDidNotRunHere(t *testing.T) {
	for name, content := range map[string]func(root string) string{
		"interactive session":  func(root string) string { return transcript(sessionA, "", root) },
		"another profile":      func(root string) string { return transcript(sessionA, "reviewer", root) },
		"another directory":    func(string) string { return transcript(sessionA, companionProfile, "/somewhere/else") },
		"another session id":   func(root string) string { return transcript(sessionB, companionProfile, root) },
		"unreadable":           func(string) string { return "not json\n" },
		"empty":                func(string) string { return "" },
		"profile without work": func(string) string { return transcript(sessionA, companionProfile, "")[:120] },
	} {
		t.Run(name, func(t *testing.T) {
			h := newSessionHome(t)
			path := filepath.Join(h.project, sessionA+".jsonl")
			writeFile(t, path, content(h.root))
			if got := deleteCompanionSession(h.root, sessionA); got.Result != sessionRefused || got.status != http.StatusForbidden {
				t.Errorf("got %+v, want refused", got)
			}
			if !exists(path) {
				t.Error("the transcript was deleted")
			}
		})
	}
}

func TestSessionDeletionFindsTheDirectoryOfALongRepositoryPath(t *testing.T) {
	h := newSessionHome(t)
	root := filepath.Join(h.root, strings.Repeat("deep-directory-name/", 12))
	mkdirs(t, root)
	slug := claudeProjectSlug(root)
	if len(slug) <= claudeSlugMax {
		t.Fatalf("fixture slug is only %d characters", len(slug))
	}
	// Claude Code cuts the name and adds a hash; any suffix stands in for it.
	project := filepath.Join(h.claude, "projects", slug[:claudeSlugMax]+"-k3j9x")
	writeFile(t, filepath.Join(project, sessionA+".jsonl"), transcript(sessionA, companionProfile, root))
	decoy := filepath.Join(h.claude, "projects", slug[:claudeSlugMax]+"-other")
	writeFile(t, filepath.Join(decoy, sessionA+".jsonl"), transcript(sessionA, companionProfile, root+"-sibling"))

	got := deleteCompanionSession(root, sessionA)
	if got.Result != sessionDeleted {
		t.Fatalf("got %+v, want deleted", got)
	}
	if exists(filepath.Join(project, sessionA+".jsonl")) {
		t.Error("the transcript is still there")
	}
	if !exists(filepath.Join(decoy, sessionA+".jsonl")) {
		t.Error("the transcript of another directory with the same prefix was deleted")
	}
}

// slowClaude is a stand-in agent whose answer takes a moment, so a deletion
// can arrive while the turn runs. It is a shell script, never this binary.
func slowClaude(t *testing.T, session string) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the fake agent is a shell script")
	}
	path := filepath.Join(t.TempDir(), "claude")
	script := "#!/bin/sh\nif [ \"$1\" = auth ]; then\n  echo '{\"loggedIn\":true}'\n  exit 0\nfi\nsleep 1\n" +
		"echo '{\"type\":\"result\",\"subtype\":\"success\",\"session_id\":\"" + session + "\",\"result\":\"ok\"}'\n"
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestSessionDeletionWaitsForARunningTurnAndRefusesIfItDoesNotEnd(t *testing.T) {
	h := newSessionHome(t)
	h.companionSession(t, sessionA)
	previous := sessionRunningWait
	sessionRunningWait = 100 * time.Millisecond
	t.Cleanup(func() { sessionRunningWait = previous })

	c := &Companion{Root: h.root, Bin: slowClaude(t, sessionA)}
	finished := make(chan []CompanionStep)
	go func() {
		var steps []CompanionStep
		_ = c.Ask(context.Background(), "Still there?", sessionA, func(step CompanionStep) bool {
			steps = append(steps, step)
			return true
		})
		finished <- steps
	}()
	deadline := time.Now().Add(5 * time.Second)
	for {
		companionSessions.mu.Lock()
		running := companionSessions.running[sessionA]
		companionSessions.mu.Unlock()
		if running > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the turn never registered as running")
		}
		time.Sleep(10 * time.Millisecond)
	}

	if got := deleteCompanionSession(h.root, sessionA); got.Result != sessionRefused || got.status != http.StatusConflict {
		t.Errorf("during the turn: %+v, want refused with 409", got)
	}
	if !exists(filepath.Join(h.project, sessionA+".jsonl")) {
		t.Fatal("the transcript was deleted during a running turn")
	}

	steps := <-finished
	if last := steps[len(steps)-1]; last.Kind != "done" || last.Session != sessionA {
		t.Fatalf("the stand-in turn ended with %+v", last)
	}
	if got := deleteCompanionSession(h.root, sessionA); got.Result != sessionDeleted {
		t.Errorf("after the turn: %+v, want deleted", got)
	}
}

func TestSessionDeletionReportsADirectoryItCouldNotDeleteCompletely(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a directory whose entries this user cannot remove")
	}
	h := newSessionHome(t)
	h.companionSession(t, sessionA)
	locked := filepath.Join(h.project, sessionA, "tool-results")
	if err := os.Chmod(locked, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(locked, 0o755) })
	srv := sessionServer(t, h.root, true)

	status, body := deleteSession(t, srv, sessionA, srv.URL)
	if status != http.StatusInternalServerError || body.Result != sessionPartial {
		t.Fatalf("delete = %d %+v, want 500 partial", status, body)
	}
	if strings.Join(body.Files, ",") != sessionA+".jsonl" {
		t.Errorf("files = %v, want only the transcript", body.Files)
	}
	if exists(filepath.Join(h.project, sessionA+".jsonl")) {
		t.Error("the transcript is still there")
	}
	if !exists(filepath.Join(locked, "read.txt")) {
		t.Error("the locked entry is gone, so the test proves nothing")
	}
}

func TestASharedWorkspaceDeletesOnlySessionsItStarted(t *testing.T) {
	h := newSessionHome(t)
	h.companionSession(t, sessionA)
	h.companionSession(t, sessionB)
	started := &sync.Map{}
	started.Store(sessionB, struct{}{})
	c := &Companion{Root: h.root, workspaceSessions: started}

	if got := deleteSessionOf(c, sessionA); got.Result != sessionRefused || got.status != http.StatusForbidden {
		t.Errorf("a session the workspace did not start: %+v, want refused", got)
	}
	if !exists(filepath.Join(h.project, sessionA+".jsonl")) {
		t.Error("a session the workspace did not start was deleted")
	}
	if got := deleteSessionOf(c, sessionB); got.Result != sessionDeleted {
		t.Errorf("a session the workspace started: %+v, want deleted", got)
	}
	if exists(filepath.Join(h.project, sessionB+".jsonl")) {
		t.Error("the started session is still there")
	}
}

// runningTurns reads how many turns of session count as running.
func runningTurns(session string) int {
	companionSessions.mu.Lock()
	defer companionSessions.mu.Unlock()
	return companionSessions.running[session]
}

func TestATurnMarksEachSessionAsRunningOnce(t *testing.T) {
	for name, resumed := range map[string]string{"new session": "", "resumed session": sessionB} {
		t.Run(name, func(t *testing.T) {
			var seen []int
			emit, end := trackSessions(resumed, func(step CompanionStep) bool {
				seen = append(seen, runningTurns(sessionB))
				return true
			})
			for _, kind := range []string{"status", "text", "failed", "done"} {
				emit(CompanionStep{Kind: kind, Session: sessionB})
			}
			if strings.Join(strings.Fields(strings.Trim(fmt.Sprint(seen), "[]")), ",") != "1,1,1,1" {
				t.Errorf("running turns per step = %v, want 1 each time", seen)
			}
			end()
			if n := runningTurns(sessionB); n != 0 {
				t.Errorf("running turns after the turn = %d, want 0", n)
			}
		})
	}
}
