package review

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeProject(t *testing.T, files map[string]string) string {
	t.Helper()
	root := t.TempDir()
	for rel, body := range files {
		file := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

const guardedRecord = "id: tasks/create/quick-add\ncontract:\n  scenarios:\n    - id: add\n      statement: x\n"
const guardedPath = "docs/facets/features/tasks/create/quick-add.yaml"

func TestStageAndApplyRefuseWhenSourceOrDeviationLivesInAnExtension(t *testing.T) {
	for _, field := range []string{"source", "deviation"} {
		t.Run(field, func(t *testing.T) {
			t.Setenv("XDG_STATE_HOME", t.TempDir())
			root := writeProject(t, map[string]string{
				".facetrc.yaml": "extensions:\n  review: [contract.scenarios." + field + "]\n",
				guardedPath:     guardedRecord,
			})
			store, err := Open(root)
			if err != nil {
				t.Fatal(err)
			}
			_, err = store.Stage(Change{ID: "tasks/create/quick-add", Path: guardedPath, Scenario: "add", To: SourceOwner, By: ByReader})
			if !errors.Is(err, ErrRefused) || !strings.Contains(err.Error(), "contract.scenarios."+field) || !strings.Contains(err.Error(), `"review" extension`) {
				t.Fatalf("stage: %v", err)
			}
			// An entry staged before the configuration moved the field is refused at apply.
			if _, err := store.Update(func(state *State) error {
				state.Entries = append(state.Entries, Entry{ID: "tasks/create/quick-add", Path: guardedPath, Scenario: "add", To: SourceOwner, StagedBy: ByReader})
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			if _, err := store.Apply(context.Background(), ApplyOptions{}); !errors.Is(err, ErrRefused) {
				t.Fatalf("apply: %v", err)
			}
			plan := store.Patch((func() []Entry { s, _ := store.Load(); return s.Entries })(), "")
			if len(plan.Applied) != 0 || len(plan.Skipped) != 1 || !strings.Contains(plan.Skipped[0].Reason, "main record") {
				t.Fatalf("patch: %+v", plan)
			}
			data, _ := os.ReadFile(filepath.Join(root, filepath.FromSlash(guardedPath)))
			if string(data) != guardedRecord {
				t.Fatalf("the main record must stay untouched: %q", data)
			}
		})
	}
}

func TestStageFollowsTheRegistryThatHoldsTheRecord(t *testing.T) {
	t.Setenv("XDG_STATE_HOME", t.TempDir())
	const webPath = "docs/web/features/tasks/create/quick-add.yaml"
	root := writeProject(t, map[string]string{
		".facetrc.yaml": "extensions:\n  review: [contract.scenarios.source]\nregistries:\n  web:\n    records: docs/web\n    extensions:\n      knowledge: [knowledge]\n",
		webPath:         guardedRecord,
	})
	store, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Stage(Change{ID: "tasks/create/quick-add", Path: webPath, Scenario: "add", To: SourceCodeReview, By: ByReader}); err != nil {
		t.Fatalf("the web registry keeps the source in its record, so review may stage: %v", err)
	}
}

func TestStageAndPatchFollowAWorkspaceProductsOwnConfiguration(t *testing.T) {
	t.Setenv("XDG_STATE_HOME", t.TempDir())
	const rel = "one/docs/facets/features/tasks/create/quick-add.yaml"
	root := writeProject(t, map[string]string{
		".facetrc.yaml":     "workspace:\n  one:\n    path: one\n",
		"one/.facetrc.yaml": "extensions:\n  review: [contract.scenarios.source]\n",
		rel:                 guardedRecord,
	})
	store, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.Stage(Change{ID: "tasks/create/quick-add", Path: rel, Scenario: "add", To: SourceOwner, By: ByReader})
	if !errors.Is(err, ErrRefused) || !strings.Contains(err.Error(), `"review" extension`) {
		t.Fatalf("stage: %v", err)
	}
	plan := store.Patch([]Entry{{ID: "tasks/create/quick-add", Path: rel, Scenario: "add", To: SourceOwner, StagedBy: ByReader}}, "")
	if len(plan.Applied) != 0 || len(plan.Skipped) != 1 {
		t.Fatalf("patch: %+v", plan)
	}
}

func TestStageFollowsARegistryWithoutARecordsKey(t *testing.T) {
	t.Setenv("XDG_STATE_HOME", t.TempDir())
	root := writeProject(t, map[string]string{
		".facetrc.yaml": "registries:\n  main:\n    extensions:\n      review: [contract.scenarios.source]\n",
		guardedPath:     guardedRecord,
	})
	store, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	_, err = store.Stage(Change{ID: "tasks/create/quick-add", Path: guardedPath, Scenario: "add", To: SourceOwner, By: ByReader})
	if !errors.Is(err, ErrRefused) {
		t.Fatalf("a registry without records: reads docs/facets, so its extensions apply: %v", err)
	}
}
