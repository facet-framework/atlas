package review

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const applyRecord = "docs/facets/features/tasks/create/quick-add.yaml"

// applyRepo is a Git repository whose project root is sub (empty for the top
// level), holding one record with a staged change, an unrelated modified file
// and an unrelated staged file. Hooks come from hooks, so a test can make the
// commit fail.
type applyRepo struct {
	top, root, hooks string
	store            *Store
}

func newApplyRepo(t *testing.T, sub string) applyRepo {
	t.Helper()
	dir := t.TempDir()
	repo := applyRepo{top: filepath.Join(dir, "repo"), hooks: filepath.Join(dir, "hooks")}
	repo.root = filepath.Join(repo.top, filepath.FromSlash(sub))
	config := filepath.Join(dir, "gitconfig")
	body := "[user]\n\tname = Apply Test\n\temail = apply@example.invalid\n[commit]\n\tgpgsign = false\n[core]\n\thooksPath = " + repo.hooks + "\n"
	if err := os.WriteFile(config, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CONFIG_GLOBAL", config)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	t.Setenv("XDG_STATE_HOME", filepath.Join(dir, "state"))
	for name, content := range map[string]string{
		filepath.Join(repo.root, filepath.FromSlash(applyRecord)): formatted,
		filepath.Join(repo.top, "notes.txt"):                      "notes\n",
		filepath.Join(repo.top, "other.txt"):                      "other\n",
	} {
		if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(name, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	runGit(t, repo.top, "init", "--quiet", "--initial-branch=main")
	runGit(t, repo.top, "add", ".")
	runGit(t, repo.top, "commit", "--quiet", "-m", "Add record")
	// Unrelated work in progress that Apply must not touch.
	if err := os.WriteFile(filepath.Join(repo.top, "notes.txt"), []byte("notes, edited\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(repo.top, "staged.txt"), []byte("staged\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo.top, "add", "staged.txt")
	store, err := Open(repo.root)
	if err != nil {
		t.Fatal(err)
	}
	repo.store = store
	if _, err := store.Stage(Change{ID: "tasks/create/quick-add", Path: applyRecord, Scenario: "from-list", To: SourceOwner, By: ByReader}); err != nil {
		t.Fatal(err)
	}
	return repo
}

func gitOut(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("git %v: %v", args, err)
	}
	return strings.TrimSpace(string(out))
}

// untouched checks that a refused or rolled back Apply left the checkout,
// the record, the unrelated work and the staged entry as they were.
func (r applyRepo) untouched(t *testing.T, head, branch string) {
	t.Helper()
	if got := gitOut(t, r.top, "rev-parse", "HEAD"); got != head {
		t.Fatalf("HEAD moved from %s to %s", head, got)
	}
	if got := gitOut(t, r.top, "branch", "--show-current"); got != branch {
		t.Fatalf("checkout is on %q, want %q", got, branch)
	}
	if got := gitOut(t, r.top, "branch", "--list", "review/*"); got != "" {
		t.Fatalf("a review branch was left behind: %s", got)
	}
	status := gitOut(t, r.top, "status", "--porcelain")
	if status != "M notes.txt\nA  staged.txt" {
		t.Fatalf("work tree and index changed:\n%s", status)
	}
	record, err := os.ReadFile(filepath.Join(r.root, filepath.FromSlash(applyRecord)))
	if err != nil || string(record) != formatted {
		t.Fatalf("the record changed (%v)", err)
	}
	if state, err := r.store.Load(); err != nil || len(state.Entries) != 1 {
		t.Fatalf("staged entries after a failed apply: %+v (%v)", state.Entries, err)
	}
}

func failingHook(t *testing.T, hooks string) {
	t.Helper()
	if err := os.MkdirAll(hooks, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(hooks, "pre-commit"), []byte("#!/bin/sh\necho refused by hook >&2\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestApplyRollsBackAFailedCommit(t *testing.T) {
	for _, detached := range []bool{false, true} {
		t.Run(map[bool]string{false: "branch", true: "detached"}[detached], func(t *testing.T) {
			repo := newApplyRepo(t, "")
			head := gitOut(t, repo.top, "rev-parse", "HEAD")
			branch := "main"
			if detached {
				runGit(t, repo.top, "switch", "--quiet", "--detach", "HEAD")
				branch = ""
			}
			failingHook(t, repo.hooks)
			_, err := repo.store.Apply(context.Background(), ApplyOptions{Branch: "review/hooked"})
			if err == nil || !strings.Contains(err.Error(), "refused by hook") {
				t.Fatalf("apply past a failing hook: %v", err)
			}
			repo.untouched(t, head, branch)
		})
	}
}

func TestApplyRefusesAnExistingBranch(t *testing.T) {
	repo := newApplyRepo(t, "")
	head := gitOut(t, repo.top, "rev-parse", "HEAD")
	runGit(t, repo.top, "branch", "taken")
	if _, err := repo.store.Apply(context.Background(), ApplyOptions{Branch: "taken"}); err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Fatalf("apply onto an existing branch: %v", err)
	}
	runGit(t, repo.top, "branch", "--delete", "taken")
	repo.untouched(t, head, "main")
}

func TestApplyFromADetachedHead(t *testing.T) {
	repo := newApplyRepo(t, "")
	head := gitOut(t, repo.top, "rev-parse", "HEAD")
	runGit(t, repo.top, "switch", "--quiet", "--detach", "HEAD")
	result, err := repo.store.Apply(context.Background(), ApplyOptions{Branch: "review/detached"})
	if err != nil {
		t.Fatal(err)
	}
	if got := gitOut(t, repo.top, "branch", "--show-current"); got != "review/detached" {
		t.Fatalf("checkout is on %q", got)
	}
	if parent := gitOut(t, repo.top, "rev-parse", result.Commit+"^"); parent != head {
		t.Fatalf("the commit's parent is %s, want the detached %s", parent, head)
	}
}

func TestApplyFromAProjectInASubdirectory(t *testing.T) {
	repo := newApplyRepo(t, "products/tasks")
	result, err := repo.store.Apply(context.Background(), ApplyOptions{Branch: "review/sub"})
	if err != nil {
		t.Fatal(err)
	}
	if files := gitOut(t, repo.top, "show", "--format=", "--name-only", result.Commit); files != "products/tasks/"+applyRecord {
		t.Fatalf("the commit touches %q", files)
	}
	if !strings.Contains(result.Message, "- from-list: none -> owner (reader)\n") {
		t.Fatalf("commit message:\n%s", result.Message)
	}
	// The unrelated work stays uncommitted.
	if status := gitOut(t, repo.top, "status", "--porcelain"); status != "M notes.txt\nA  staged.txt" {
		t.Fatalf("status after apply:\n%s", status)
	}
	if state, err := repo.store.Load(); err != nil || len(state.Entries) != 0 {
		t.Fatalf("applied entries stayed staged: %+v (%v)", state.Entries, err)
	}
}
