package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/facet-framework/atlas/backend/internal/review"
	"github.com/facet-framework/atlas/backend/server"
	facet "github.com/facet-framework/core/registry"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	reviewRecord = "docs/facets/features/workspace/hosting/registry-review.yaml"
	scanRecord   = "docs/facets/features/workspace/hosting/scan-progress.yaml"
)

var evidenceFile = regexp.MustCompile(`(?m)^\s+- id: ([\w./-]+\.(?:go|tsx?))(?:::\w+)?$`)

// reviewProject is a Git repository holding two of Atlas's own records, the
// source files that anchor them, and the schema of a Core that knows the
// scenario source field.
func reviewProject(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	repo, err := filepath.Abs(filepath.Join("..", "..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	schema, err := os.ReadFile(filepath.Join("testdata", "review", "facet.schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	files := map[string]string{
		".facetrc.yaml":                        "schema_version: \"0.1\"\nrecords: docs/facets\nsources:\n  - src\n",
		"docs/facets/schema/facet.schema.json": string(schema),
		"docs/facets/taxonomy.yaml": "schema_version: '0.1'\ndomains:\n  workspace:\n    title: Workspace\n    purpose: The application readers work in.\n" +
			"    owner:\n      team: atlas\n    capabilities:\n      hosting:\n        title: Hosting\n        purpose: Serve the reader.\n",
		"src/review.go": "package src\n\n// @facet: workspace/hosting/registry-review\n// @facet-role: primary\nfunc Review() {}\n",
		"src/scan.go":   "package src\n\n// @facet: workspace/hosting/scan-progress\n// @facet-role: primary\nfunc Scan() {}\n",
	}
	for _, record := range []string{reviewRecord, scanRecord} {
		data, err := os.ReadFile(filepath.Join(repo, filepath.FromSlash(record)))
		if err != nil {
			t.Fatal(err)
		}
		files[record] = string(data)
		// The tests a record names as its evidence come along, outside the
		// source tree, so lint finds them where the record says.
		for _, match := range evidenceFile.FindAllStringSubmatch(string(data), -1) {
			test, err := os.ReadFile(filepath.Join(repo, filepath.FromSlash(match[1])))
			if err != nil {
				t.Fatal(err)
			}
			files[match[1]] = string(test)
		}
	}
	for name, body := range files {
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	reviewGit(t, root, "init", "--quiet", "--initial-branch=main")
	reviewGit(t, root, "add", ".")
	reviewGit(t, root, "commit", "--quiet", "-m", "Add records")
	return root
}

// isolateGit keeps the developer's Git configuration and hooks out of the
// repository the test commits to.
func isolateGit(t *testing.T) {
	t.Helper()
	dir := t.TempDir()
	config := filepath.Join(dir, "gitconfig")
	body := "[user]\n\tname = Review Test\n\temail = review@example.invalid\n[commit]\n\tgpgsign = false\n[core]\n\thooksPath = " +
		filepath.Join(dir, "no-hooks") + "\n"
	if err := os.WriteFile(config, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CONFIG_GLOBAL", config)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	t.Setenv("XDG_STATE_HOME", filepath.Join(dir, "state"))
}

func reviewGit(t *testing.T, root string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = root
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return string(out)
}

// runFacet runs the facet command in this process and returns its stdout,
// stderr and error.
func runFacet(t *testing.T, args ...string) (string, string, error) {
	t.Helper()
	var stdout, stderr bytes.Buffer
	cmd := newRootCmd()
	cmd.SetOut(&stdout)
	cmd.SetErr(&stderr)
	cmd.SetArgs(args)
	err := cmd.ExecuteContext(context.Background())
	return stdout.String(), stderr.String(), err
}

func TestReviewApplyCommitsStagedSourceLines(t *testing.T) {
	isolateGit(t)
	root := reviewProject(t)
	if out, errOut, err := runFacet(t, "--root", root, "lint"); err != nil {
		t.Fatalf("the project does not lint before the review: %v\n%s%s", err, out, errOut)
	}

	store, err := review.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	access := server.ReviewAccess{ReadToken: strings.Repeat("r", 32), WriteToken: strings.Repeat("w", 32)}
	atlas := &server.Server{Registry: facet.Open(root), ReviewAccess: access, ReviewStore: store}
	site := httptest.NewServer(atlas.Handler())
	defer site.Close()
	mcpSite := httptest.NewServer(atlas.ReviewMCPHandler())
	defer mcpSite.Close()

	// An agent marks one scenario as derived from code review.
	ctx := context.Background()
	session, err := mcp.NewClient(&mcp.Implementation{Name: "review-apply-test", Version: "1"}, nil).Connect(ctx,
		&mcp.StreamableClientTransport{Endpoint: mcpSite.URL + server.ReviewMCPPath, HTTPClient: &http.Client{Transport: bearer(access.WriteToken)}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "atlas_review", Arguments: map[string]string{
		"action": "set_source", "id": "workspace/hosting/registry-review", "scenario": "read-review-material", "to": "code-review",
	}})
	if err != nil || result.IsError {
		t.Fatalf("MCP set_source: %+v (%v)", result, err)
	}

	// The reader confirms two scenarios and stages one in a second record.
	for _, body := range []string{
		`{"id":"workspace/hosting/registry-review","scenario":"persist-staged-changes","to":"owner"}`,
		`{"id":"workspace/hosting/registry-review","scenario":"skip-stale-entries","to":"code-review"}`,
		`{"id":"workspace/hosting/scan-progress","scenario":"scan-progress","to":"owner"}`,
	} {
		req, err := http.NewRequest(http.MethodPost, site.URL+server.ReviewSourcePath, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Origin", site.URL)
		resp, err := site.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("reader staging %s returned %d", body, resp.StatusCode)
		}
	}

	// The second record changes after staging, so its entry is stale.
	scanFile := filepath.Join(root, filepath.FromSlash(scanRecord))
	data, err := os.ReadFile(scanFile)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(scanFile, append(data, []byte("# reviewed elsewhere\n")...), 0o644); err != nil {
		t.Fatal(err)
	}
	reviewGit(t, root, "commit", "--quiet", "-am", "Edit scan progress")

	status, _, err := runFacet(t, "--root", root, "review", "status")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"Review state: " + store.Path(), "workspace/hosting/registry-review (" + reviewRecord + ")",
		"persist-staged-changes: none -> owner  [reader", "read-review-material: none -> code-review  [mcp",
		"scan-progress: none -> owner  [reader", "STALE", "4 staged, 1 stale."} {
		if !strings.Contains(status, want) {
			t.Fatalf("status lacks %q:\n%s", want, status)
		}
	}
	statusJSON, _, err := runFacet(t, "--root", root, "review", "status", "--json")
	if err != nil {
		t.Fatal(err)
	}
	var view review.View
	if err := json.Unmarshal([]byte(statusJSON), &view); err != nil || len(view.Entries) != 4 || view.StateFile != store.Path() {
		t.Fatalf("status --json: %+v (%v)", view, err)
	}

	patchFile := filepath.Join(t.TempDir(), "sources.patch")
	_, warnings, err := runFacet(t, "--root", root, "review", "patch", "-o", patchFile)
	if err != nil || !strings.Contains(warnings, "warning: skipped workspace/hosting/scan-progress#scan-progress: stale") {
		t.Fatalf("patch: %v\n%s", err, warnings)
	}
	reviewGit(t, root, "apply", "--check", patchFile)

	// A record with uncommitted changes is refused, and nothing moves.
	reviewFile := filepath.Join(root, filepath.FromSlash(reviewRecord))
	if err := os.Chmod(reviewFile, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, _, err := runFacet(t, "--root", root, "review", "apply"); err == nil || !strings.Contains(err.Error(), "uncommitted changes") {
		t.Fatalf("apply over a dirty record: %v", err)
	}
	if err := os.Chmod(reviewFile, 0o644); err != nil {
		t.Fatal(err)
	}
	if branch := strings.TrimSpace(reviewGit(t, root, "branch", "--show-current")); branch != "main" {
		t.Fatalf("a refused apply switched to %s", branch)
	}

	out, warnings, err := runFacet(t, "--root", root, "review", "apply", "--branch", "review/sources")
	if err != nil {
		t.Fatalf("apply: %v\n%s%s", err, out, warnings)
	}
	commit := strings.TrimSpace(reviewGit(t, root, "rev-parse", "HEAD"))
	for _, want := range []string{"Branch: review/sources", "Commit: " + commit, "Applied 3 change(s) in 1 record(s): workspace/hosting/registry-review",
		"Next: git push -u origin review/sources"} {
		if !strings.Contains(out, want) {
			t.Fatalf("apply output lacks %q:\n%s", want, out)
		}
	}
	if !strings.Contains(warnings, "skipped workspace/hosting/scan-progress#scan-progress") {
		t.Fatalf("apply did not warn about the stale entry: %s", warnings)
	}
	if branch := strings.TrimSpace(reviewGit(t, root, "branch", "--show-current")); branch != "review/sources" {
		t.Fatalf("apply left HEAD on %s", branch)
	}
	if files := strings.Fields(reviewGit(t, root, "show", "--format=", "--name-only", "HEAD")); len(files) != 1 || files[0] != reviewRecord {
		t.Fatalf("the commit touches %v", files)
	}
	message := reviewGit(t, root, "log", "-1", "--format=%B")
	if !strings.HasPrefix(message, "Update scenario sources in 1 record\n") || !strings.Contains(message, "- persist-staged-changes: none -> owner (reader)\n") ||
		!strings.Contains(message, "- read-review-material: none -> code-review (mcp)\n") {
		t.Fatalf("commit message:\n%s", message)
	}

	// The commit is exactly three added source lines, each right below its id.
	var changed []string
	for _, line := range strings.Split(reviewGit(t, root, "show", "--format=", "-U0", "HEAD"), "\n") {
		if (strings.HasPrefix(line, "+") || strings.HasPrefix(line, "-")) && !strings.HasPrefix(line, "+++") && !strings.HasPrefix(line, "---") {
			changed = append(changed, line)
		}
	}
	want := []string{"+      source: code-review", "+      source: owner", "+      source: code-review"}
	if strings.Join(changed, "\n") != strings.Join(want, "\n") {
		t.Fatalf("the commit changes\n%s\nwant\n%s", strings.Join(changed, "\n"), strings.Join(want, "\n"))
	}
	applied, err := os.ReadFile(reviewFile)
	if err != nil {
		t.Fatal(err)
	}
	for _, pair := range []string{"- id: read-review-material\n      source: code-review\n", "- id: persist-staged-changes\n      source: owner\n", "- id: skip-stale-entries\n      source: code-review\n"} {
		if !strings.Contains(string(applied), pair) {
			t.Fatalf("record lacks %q", pair)
		}
	}
	if out, errOut, err := runFacet(t, "--root", root, "lint"); err != nil {
		t.Fatalf("the applied record does not lint: %v\n%s%s", err, out, errOut)
	}

	// Only the stale entry stays staged, and a second apply has nothing to do.
	state, err := store.Load()
	if err != nil || len(state.Entries) != 1 || state.Entries[0].Scenario != "scan-progress" {
		t.Fatalf("state after apply: %+v (%v)", state, err)
	}
	if _, _, err := runFacet(t, "--root", root, "review", "apply"); err == nil || !strings.Contains(err.Error(), "every staged change was skipped") {
		t.Fatalf("second apply: %v", err)
	}
}

type bearer string

func (b bearer) RoundTrip(req *http.Request) (*http.Response, error) {
	req = req.Clone(req.Context())
	req.Header.Set("Authorization", "Bearer "+string(b))
	return http.DefaultTransport.RoundTrip(req)
}
