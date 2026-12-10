package review

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// formatted exercises what a hand-written record carries: comments, quoting,
// a scenario that opens with its source, flow examples and odd spacing.
const formatted = `# Record kept by hand.
schema_version: "0.1"
id: tasks/create/quick-add   # stable id
lifecycle: active
intent:
  summary: 'Add a task.'
contract:
  scenarios:
    # The everyday path.
    - id: from-list
      statement: |
        Given a list
        When a task is added
        Then it is listed
      examples:
        - {name: standard, columns: [task], rows: [[Deliver]]}
    - source: 'code-review'   # read from the handler
      id: quoted
      statement: Given a task When it is renamed Then the list shows the new name
    -   id: wide
        source: "owner"
        statement: Given a done task When it is reopened Then it is open
    - id: plain-source
      source: code-review # inferred
      statement: Given two tasks When one is removed Then one is left
`

func TestSetSourceEditsOnlyTheSourceLine(t *testing.T) {
	for _, tc := range []struct {
		scenario, to string
		removed      []string
		added        []string
	}{
		{"from-list", SourceOwner, nil, []string{"      source: owner\n"}},
		{"quoted", SourceOwner, []string{"    - source: 'code-review'   # read from the handler\n"}, []string{"    - source: 'owner'   # read from the handler\n"}},
		{"quoted", SourceNone, []string{"    - source: 'code-review'   # read from the handler\n", "      id: quoted\n"}, []string{"    - id: quoted\n"}},
		{"wide", SourceCodeReview, []string{`        source: "owner"` + "\n"}, []string{`        source: "code-review"` + "\n"}},
		{"wide", SourceNone, []string{`        source: "owner"` + "\n"}, nil},
		{"plain-source", SourceOwner, []string{"      source: code-review # inferred\n"}, []string{"      source: owner # inferred\n"}},
	} {
		t.Run(tc.scenario+"-"+tc.to, func(t *testing.T) {
			out, err := SetSource([]byte(formatted), tc.scenario, tc.to)
			if err != nil {
				t.Fatal(err)
			}
			after, err := FindScenario(out, tc.scenario)
			if err != nil {
				t.Fatal(err)
			}
			want := tc.to
			if want == SourceNone {
				want = ""
			}
			if after.Source != want {
				t.Fatalf("source is %q after setting %q:\n%s", after.Source, tc.to, out)
			}
			removed, added := lineDelta(formatted, string(out))
			if strings.Join(removed, "") != strings.Join(tc.removed, "") || strings.Join(added, "") != strings.Join(tc.added, "") {
				t.Fatalf("changed lines\n-%q\n+%q\nwant\n-%q\n+%q", removed, added, tc.removed, tc.added)
			}
		})
	}
}

func TestSetSourceKeepsLineEndings(t *testing.T) {
	crlf := strings.ReplaceAll(formatted, "\n", "\r\n")
	out, err := SetSource([]byte(crlf), "from-list", SourceCodeReview)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(out), "    - id: from-list\r\n      source: code-review\r\n") || strings.Count(string(out), "\r\n") != strings.Count(crlf, "\r\n")+1 {
		t.Fatalf("line endings changed:\n%q", out)
	}
	unterminated := "id: a/b/c\ncontract:\n  scenarios:\n    - id: last"
	out, err = SetSource([]byte(unterminated), "last", SourceOwner)
	if err != nil {
		t.Fatal(err)
	}
	if string(out) != unterminated+"\n      source: owner" {
		t.Fatalf("unterminated last line: %q", out)
	}
}

func TestSetSourceTakesTheLineEndingOfTheLineBefore(t *testing.T) {
	unterminated := "id: a/b/c\r\ncontract:\r\n  scenarios:\r\n    - id: last"
	out, err := SetSource([]byte(unterminated), "last", SourceOwner)
	if err != nil {
		t.Fatal(err)
	}
	if string(out) != unterminated+"\r\n      source: owner" {
		t.Fatalf("CRLF file without a final line break: %q", out)
	}
}

func TestSetSourceRefusesAnIdOnSeveralLines(t *testing.T) {
	for name, tc := range map[string]struct{ record, scenario string }{
		"literal":          {"contract:\n  scenarios:\n    - id: |-\n        last\n      statement: x\n", "last"},
		"folded":           {"contract:\n  scenarios:\n    - id: >-\n        last\n      statement: x\n", "last"},
		"plain-continued":  {"contract:\n  scenarios:\n    - id: from\n        list\n      statement: x\n", "from list"},
		"quoted-continued": {"contract:\n  scenarios:\n    - id: 'from\n        list'\n      statement: x\n", "from list"},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := FindScenario([]byte(tc.record), tc.scenario); err != nil {
				t.Fatalf("the fixture does not hold scenario %q: %v", tc.scenario, err)
			}
			out, err := SetSource([]byte(tc.record), tc.scenario, SourceOwner)
			if err == nil || !strings.Contains(err.Error(), "not on one line") {
				t.Fatalf("SetSource on a multi-line id returned %v:\n%s", err, out)
			}
		})
	}
}

func TestSetSourceRefusesWhatItCannotEditInPlace(t *testing.T) {
	flow := "id: a/b/c\ncontract:\n  scenarios:\n    - {id: flow, statement: x}\n"
	if _, err := SetSource([]byte(flow), "flow", SourceOwner); err == nil || !strings.Contains(err.Error(), "flow mapping") {
		t.Fatalf("flow mapping: %v", err)
	}
	if _, err := SetSource([]byte(formatted), "missing", SourceOwner); err != ErrNoScenario {
		t.Fatalf("missing scenario: %v", err)
	}
}

// The patch over several entries is a diff git applies cleanly, and the
// result is the same as each edit made on its own.
func TestPatchAppliesWithGit(t *testing.T) {
	t.Setenv("XDG_STATE_HOME", t.TempDir())
	root := t.TempDir()
	rel := "docs/facets/features/tasks/create/quick-add.yaml"
	file := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(formatted), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, root, "init", "--quiet")
	store, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, change := range []Change{
		{ID: "tasks/create/quick-add", Path: rel, Scenario: "from-list", To: SourceOwner, By: ByReader},
		{ID: "tasks/create/quick-add", Path: rel, Scenario: "quoted", To: SourceNone, By: ByMCP},
		{ID: "tasks/create/quick-add", Path: rel, Scenario: "wide", To: SourceCodeReview, By: ByReader},
	} {
		if _, err := store.Stage(change); err != nil {
			t.Fatal(err)
		}
	}
	state, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	plan := store.Patch(state.Entries, "")
	if len(plan.Applied) != 3 || len(plan.Skipped) != 0 {
		t.Fatalf("plan: %+v", plan)
	}
	patch := filepath.Join(t.TempDir(), "review.patch")
	if err := os.WriteFile(patch, []byte(plan.Diff), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, root, "apply", "--check", patch)
	runGit(t, root, "apply", patch)
	got, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	want := []byte(formatted)
	for _, entry := range state.Entries {
		if want, err = SetSource(want, entry.Scenario, entry.To); err != nil {
			t.Fatal(err)
		}
	}
	if string(got) != string(want) {
		t.Fatalf("git applied\n%s\nwant\n%s\npatch\n%s", got, want, plan.Diff)
	}

	// The record changed, so every entry is now stale and skipped.
	plan = store.Patch(state.Entries, "")
	if len(plan.Applied) != 0 || len(plan.Skipped) != 3 || !strings.HasPrefix(plan.Skipped[0].Reason, "stale") {
		t.Fatalf("stale plan: %+v", plan)
	}
	if _, err := GitPrefix(context.Background(), root); err != nil {
		t.Fatal(err)
	}
}

func TestProjectKeyIsReadableAndPathBound(t *testing.T) {
	a, err := ProjectKey("/work/one/atlas")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := ProjectKey("/work/two/atlas/")
	if !strings.HasPrefix(a, "atlas-") || len(a) != len("atlas-")+12 || a == b {
		t.Fatalf("keys %q and %q", a, b)
	}
	t.Setenv("XDG_STATE_HOME", "/state")
	path, err := StatePath("/work/one/atlas")
	if err != nil || path != filepath.Join("/state", "facet", "atlas", a, "review.json") {
		t.Fatalf("state path %q (%v)", path, err)
	}
}

// lineDelta lists the lines only in a and only in b, in order.
func lineDelta(a, b string) (removed, added []string) {
	al, bl := splitLines([]byte(a)), splitLines([]byte(b))
	i, j := 0, 0
	for i < len(al) || j < len(bl) {
		switch {
		case i < len(al) && j < len(bl) && al[i] == bl[j]:
			i++
			j++
		case j < len(bl) && (i >= len(al) || contains(al[i:], bl[j]) == -1):
			added = append(added, bl[j])
			j++
		default:
			removed = append(removed, al[i])
			i++
		}
	}
	return removed, added
}

func contains(lines []string, line string) int {
	for i, l := range lines {
		if l == line {
			return i
		}
	}
	return -1
}

func runGit(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}
