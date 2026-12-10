package models

import (
	"context"
	"io"
	"os/exec"
	"strings"
	"time"

	"github.com/facet-framework/core/registry"
)

type modelHistory struct {
	root, head, base string
}

func gitModelHistory(ctx context.Context, root string) modelHistory {
	history := modelHistory{root: root}
	history.head = history.revision(ctx, "rev-parse", "--verify", "HEAD")
	if history.head == "" {
		return history
	}
	history.base = history.revision(ctx, "merge-base", history.head, "@{upstream}")
	if history.base == "" || history.base == history.head {
		if branchBase := history.revision(ctx, "merge-base", history.head, "refs/remotes/origin/HEAD"); branchBase != "" {
			history.base = branchBase
		}
	}
	return history
}

func (h modelHistory) revision(ctx context.Context, args ...string) string {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	git := exec.CommandContext(ctx, "git", args...)
	git.Dir = h.root
	raw, err := git.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

func (h modelHistory) file(ctx context.Context, ref, path string) []byte {
	if ref == "" {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	git := exec.CommandContext(ctx, "git", "cat-file", "blob", ref+":./"+path)
	git.Dir = h.root
	stdout, err := git.StdoutPipe()
	if err != nil || git.Start() != nil {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(stdout, facet.RepoReadMaxBytes+1))
	if len(data) > facet.RepoReadMaxBytes {
		cancel()
	}
	if git.Wait() != nil || err != nil || len(data) > facet.RepoReadMaxBytes {
		return nil
	}
	return data
}
