package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/facet-framework/core/registry"
)

func servedInstance(t *testing.T, s *Server) (string, bool) {
	t.Helper()
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, loopbackRequest(http.MethodGet, RepoStatePath, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("repo state: %d %s", rec.Code, rec.Body.String())
	}
	var got map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	id, ok := got["instance"].(string)
	return id, ok
}

func TestRepoStateReportsAStableInstanceKeptOutsideTheRepository(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(t.TempDir(), "atlas-instances")
	first, ok := servedInstance(t, &Server{Registry: facet.Registry{Root: root}, InstanceDir: dir})
	if !ok || !instanceIDPattern.MatchString(first) {
		t.Fatalf("instance %q is not 128 random bits in hex", first)
	}
	// A restarted reader over the same root reports the same identifier.
	again, _ := servedInstance(t, &Server{Registry: facet.Registry{Root: root}, InstanceDir: dir})
	if again != first {
		t.Fatalf("restart changed the instance: %q then %q", first, again)
	}
	// Another root is another instance.
	other, _ := servedInstance(t, &Server{Registry: facet.Registry{Root: t.TempDir()}, InstanceDir: dir})
	if other == first {
		t.Fatal("two roots share one instance")
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 {
		t.Fatalf("want one file per root, got %d", len(entries))
	}
	for _, entry := range entries {
		info, err := entry.Info()
		if err != nil {
			t.Fatal(err)
		}
		// The file is named by a hash, never by the repository's path.
		if !instanceIDPattern.MatchString(entry.Name()) || strings.Contains(root, entry.Name()) {
			t.Fatalf("file name %q is not a path hash", entry.Name())
		}
		if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
			t.Fatalf("%s has mode %v, want 0600", entry.Name(), info.Mode().Perm())
		}
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(dir)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0o700 {
			t.Fatalf("directory mode %v, want 0700", info.Mode().Perm())
		}
	}
	// Nothing is written into the repository.
	if names, _ := os.ReadDir(root); len(names) != 0 {
		t.Fatalf("the repository gained %d entries", len(names))
	}
}

func TestRepoStateReplacesADamagedInstanceFileAndOmitsAnUnkeptOne(t *testing.T) {
	root := t.TempDir()
	dir := t.TempDir()
	id, _ := servedInstance(t, &Server{Registry: facet.Registry{Root: root}, InstanceDir: dir})
	entries, _ := os.ReadDir(dir)
	path := filepath.Join(dir, entries[0].Name())
	if err := os.WriteFile(path, []byte("not an id\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	replaced, _ := servedInstance(t, &Server{Registry: facet.Registry{Root: root}, InstanceDir: dir})
	if !instanceIDPattern.MatchString(replaced) || replaced == id {
		t.Fatalf("damaged file gave %q", replaced)
	}
	if runtime.GOOS != "windows" {
		info, _ := os.Stat(path)
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("replaced file has mode %v", info.Mode().Perm())
		}
	}
	// A server without a directory keeps no identifier and reports none.
	if id, ok := servedInstance(t, &Server{Registry: facet.Registry{Root: root}}); ok {
		t.Fatalf("unexpected instance %q", id)
	}
}

func TestRepoStateKeepsOneInstanceForARootReachedThroughASymlink(t *testing.T) {
	base := t.TempDir()
	root := filepath.Join(base, "repo")
	if err := os.Mkdir(root, 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(base, "alias")
	if err := os.Symlink(root, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	dir := t.TempDir()
	direct, _ := servedInstance(t, &Server{Registry: facet.Registry{Root: root}, InstanceDir: dir})
	linked, _ := servedInstance(t, &Server{Registry: facet.Registry{Root: link}, InstanceDir: dir})
	if direct == "" || direct != linked {
		t.Fatalf("one directory, two identifiers: %q and %q", direct, linked)
	}
}

func TestRepoStateTightensAnExistingInstanceDirectory(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX modes")
	}
	parent := t.TempDir()
	if err := os.Chmod(parent, 0o755); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(parent, "atlas-instances")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if id, _ := servedInstance(t, &Server{Registry: facet.Registry{Root: t.TempDir()}, InstanceDir: dir}); id == "" {
		t.Fatal("no instance")
	}
	info, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o700 {
		t.Fatalf("existing directory left at %v", info.Mode().Perm())
	}
	// The parent the reader did not create keeps its mode.
	if info, _ := os.Stat(parent); info.Mode().Perm() != 0o755 {
		t.Fatalf("parent changed to %v", info.Mode().Perm())
	}
}

// repoStateOf reads /api/repo/state from handler with the given headers.
func repoStateOf(t *testing.T, handler http.Handler, uri string, header map[string]string) repoStateResponse {
	t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1"+uri, nil)
	for name, value := range header {
		req.Header.Set(name, value)
	}
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("%s %v: %d %s", uri, header, rec.Code, rec.Body.String())
	}
	var got repoStateResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	return got
}

var sameOrigin = map[string]string{"Origin": "http://127.0.0.1"}

// refererFor is how a page of the global reader selects its workspace for an
// unqualified read.
func refererFor(id string) map[string]string {
	return map[string]string{"Sec-Fetch-Site": "same-origin", "Referer": "http://127.0.0.1/?workspace=" + id}
}

// noGit replaces git on PATH with a stand-in that records being started, and
// returns the file it records in.
func noGit(t *testing.T) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("POSIX shell stand-in")
	}
	bin := t.TempDir()
	marker := filepath.Join(t.TempDir(), "git-started")
	script := "#!/bin/sh\necho \"$@\" >> '" + marker + "'\nexit 1\n"
	if err := os.WriteFile(filepath.Join(bin, "git"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin)
	return marker
}

// gitCheckout is a repository with one commit, so a reader that ran Git would
// have a branch and a commit to report.
func gitCheckout(t *testing.T, root string) {
	t.Helper()
	repoGit(t, root, "init", "-q", "-b", "fixture")
	repoGit(t, root, "add", ".")
	repoGit(t, root, "commit", "-q", "-m", "first")
}

func TestGlobalReaderAnswersEveryRepoStateFormWithOneInstanceAndNoGit(t *testing.T) {
	root := t.TempDir()
	first := filepath.Join(root, "first")
	second := filepath.Join(root, "second")
	globalProject(t, first, "workspace/hosting/workspace-catalogue", "FIRST")
	globalProject(t, second, "workspace/hosting/workspace-catalogue", "SECOND")
	gitCheckout(t, first)
	gitCheckout(t, second)
	settings := filepath.Join(root, "config", "atlas.json")
	if err := saveGlobalSettings(settings, globalSettings{Patterns: []string{filepath.Join(root, "*")}}); err != nil {
		t.Fatal(err)
	}
	marker := noGit(t)
	dir := filepath.Join(t.TempDir(), "atlas-instances")
	own := t.TempDir()
	open := func(options ...GlobalOption) http.Handler {
		handler, closeGlobal, err := NewGlobal(t.Context(), settings, func(reg facet.Registry) *Server {
			// A workspace reader would keep its own identifier here.
			return &Server{Registry: reg, InstanceDir: own}
		}, options...)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(closeGlobal)
		return handler
	}
	handler := open(WithInstanceDir(dir))
	global := repoStateOf(t, handler, RepoStatePath, sameOrigin)
	if !global.Global || global.Repository || !instanceIDPattern.MatchString(global.Instance) {
		t.Fatalf("global answer %+v", global)
	}
	for _, workspace := range []string{first, second} {
		id := workspaceID(workspace)
		for _, form := range []struct {
			uri    string
			header map[string]string
		}{
			{RepoStatePath + "?workspace=" + id, sameOrigin},
			{RepoStatePath, refererFor(id)},
		} {
			got := repoStateOf(t, handler, form.uri, form.header)
			// One answer for every workspace names no registry.
			if !got.Global || got.Repository || got.Instance != global.Instance || got.Branch != "" || got.Commit != "" || len(got.History) != 0 || got.Registry != "" {
				t.Fatalf("%s %v: %+v, want the global answer with %q", form.uri, form.header, got, global.Instance)
			}
		}
	}
	// A restarted global reader reports the same identifier, whichever form
	// asks first.
	if again := repoStateOf(t, open(WithInstanceDir(dir)), RepoStatePath+"?workspace="+workspaceID(second), sameOrigin); again.Instance != global.Instance {
		t.Fatalf("restart changed the global instance: %q then %q", global.Instance, again.Instance)
	}
	// Without a directory it reports none.
	if none := repoStateOf(t, open(), RepoStatePath, sameOrigin); none.Instance != "" {
		t.Fatalf("unexpected instance %q", none.Instance)
	}
	// A foreign page reads nothing.
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1"+RepoStatePath, nil)
	req.Header.Set("Origin", "https://example.com")
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("foreign origin: %d", rec.Code)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 1 {
		t.Fatalf("want the one global identifier file, got %d", len(entries))
	}
	if entries, _ := os.ReadDir(own); len(entries) != 0 {
		t.Fatalf("a workspace reader kept %d identifier files", len(entries))
	}
	if started, err := os.ReadFile(marker); err == nil {
		t.Fatalf("git ran in global mode: %s", started)
	}
}

func TestAGlobalWorkspaceReaderServesNoRepoStateAndRunsNoGit(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "README.md"), []byte("app\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gitCheckout(t, root)
	marker := noGit(t)
	own := t.TempDir()
	reader := &Server{Registry: facet.Registry{Root: root}, InstanceDir: own, global: true}
	rec := httptest.NewRecorder()
	reader.Handler().ServeHTTP(rec, loopbackRequest(http.MethodGet, RepoStatePath, nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("a global workspace reader answered %d: %s", rec.Code, rec.Body.String())
	}
	if started, err := os.ReadFile(marker); err == nil {
		t.Fatalf("git ran: %s", started)
	}
	if entries, _ := os.ReadDir(own); len(entries) != 0 {
		t.Fatalf("the reader kept %d identifier files", len(entries))
	}
}
