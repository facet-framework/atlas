package review

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path"
	"strings"
	"time"
)

// GitPrefix is the project root's path inside its Git work tree: "" at the
// top level. It fails outside a Git work tree.
func GitPrefix(ctx context.Context, root string) (string, error) {
	out, err := git(ctx, root, nil, "rev-parse", "--show-prefix")
	if err != nil {
		return "", err
	}
	return strings.TrimSuffix(strings.TrimSpace(out), "/"), nil
}

// ApplyOptions configures Apply.
type ApplyOptions struct {
	// Branch is the branch to create; empty picks
	// review/scenario-sources-<yyyymmdd-hhmm>.
	Branch string
	// Keep leaves the applied entries staged.
	Keep bool
	Now  time.Time
}

// ApplyResult says what Apply published.
type ApplyResult struct {
	Branch  string
	Commit  string
	Plan    Plan
	Message string
}

// DefaultBranch names the branch Apply creates when none is given.
func DefaultBranch(now time.Time) string {
	return "review/scenario-sources-" + now.Format("20060102-1504")
}

// Apply creates a branch from HEAD, applies the patch over the staged entries
// that still match their records, and commits it. It does not push. The
// applied entries leave the state unless opts.Keep is set.
func (s *Store) Apply(ctx context.Context, opts ApplyOptions) (ApplyResult, error) {
	state, err := s.Load()
	if err != nil {
		return ApplyResult{}, err
	}
	if len(state.Entries) == 0 {
		return ApplyResult{}, fmt.Errorf("nothing is staged in %s", s.path)
	}
	for _, entry := range state.Entries {
		if err := s.guardExtensions(entry.Path); err != nil {
			return ApplyResult{}, err
		}
	}
	prefix, err := GitPrefix(ctx, s.root)
	if err != nil {
		return ApplyResult{}, fmt.Errorf("%s is not inside a Git work tree: %w", s.root, err)
	}
	plan := s.Patch(state.Entries, prefix)
	result := ApplyResult{Plan: plan}
	if len(plan.Applied) == 0 {
		return result, fmt.Errorf("every staged change was skipped; nothing to apply")
	}
	top, err := git(ctx, s.root, nil, "rev-parse", "--show-toplevel")
	if err != nil {
		return result, err
	}
	top = strings.TrimSpace(top)
	files := make([]string, len(plan.Files))
	for i, file := range plan.Files {
		files[i] = path.Join(prefix, file)
	}
	status, err := git(ctx, top, nil, append([]string{"status", "--porcelain", "--untracked-files=all", "--"}, files...)...)
	if err != nil {
		return result, err
	}
	if strings.TrimSpace(status) != "" {
		return result, fmt.Errorf("these records have uncommitted changes; commit or stash them first:\n%s", status)
	}
	if _, err := git(ctx, top, []byte(plan.Diff), "apply", "--check", "-"); err != nil {
		return result, fmt.Errorf("the patch does not apply: %w", err)
	}
	if opts.Now.IsZero() {
		opts.Now = time.Now()
	}
	result.Branch = opts.Branch
	if result.Branch == "" {
		result.Branch = DefaultBranch(opts.Now)
	}
	if _, err := git(ctx, top, nil, "check-ref-format", "--branch", result.Branch); err != nil {
		return result, fmt.Errorf("invalid branch name %q", result.Branch)
	}
	// Where to return to when the commit fails: the branch, or the commit of
	// a detached HEAD.
	previous, err := git(ctx, top, nil, "symbolic-ref", "--quiet", "--short", "HEAD")
	detached := err != nil
	if detached {
		if previous, err = git(ctx, top, nil, "rev-parse", "--verify", "HEAD"); err != nil {
			return result, err
		}
	}
	previous = strings.TrimSpace(previous)
	if _, err := git(ctx, top, nil, "switch", "--create", result.Branch); err != nil {
		return result, err
	}
	// rollback undoes only what Apply did: the patched records, which were
	// clean before, and the new branch. Other changes in the work tree and
	// the index are left as they were.
	rollback := func() {
		_, _ = git(ctx, top, nil, append([]string{"reset", "--quiet", "--"}, files...)...)
		_, _ = git(ctx, top, nil, append([]string{"checkout", "--"}, files...)...)
		if detached {
			_, _ = git(ctx, top, nil, "switch", "--detach", previous)
		} else {
			_, _ = git(ctx, top, nil, "switch", previous)
		}
		_, _ = git(ctx, top, nil, "branch", "--delete", "--force", result.Branch)
	}
	if _, err := git(ctx, top, []byte(plan.Diff), "apply", "--index", "-"); err != nil {
		rollback()
		return result, err
	}
	result.Message = CommitMessage(plan.Applied)
	if _, err := git(ctx, top, []byte(result.Message), append([]string{"commit", "--file", "-", "--"}, files...)...); err != nil {
		rollback()
		return result, err
	}
	commit, err := git(ctx, top, nil, "rev-parse", "HEAD")
	if err != nil {
		return result, err
	}
	result.Commit = strings.TrimSpace(commit)
	if !opts.Keep {
		if _, err := s.Drop(plan.Applied); err != nil {
			return result, fmt.Errorf("committed %s, but could not drop the applied entries: %w", result.Commit, err)
		}
	}
	return result, nil
}

func git(ctx context.Context, dir string, stdin []byte, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	if stdin != nil {
		cmd.Stdin = bytes.NewReader(stdin)
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		return stdout.String(), fmt.Errorf("git %s: %v: %s", strings.Join(args, " "), err, strings.TrimSpace(stderr.String()))
	}
	return stdout.String(), nil
}
