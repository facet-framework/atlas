package review

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// Two stores over the same file stand for two processes: each has its own
// in-process mutex, so only the file lock keeps their updates apart.
func TestConcurrentStoresLoseNoEntry(t *testing.T) {
	t.Setenv("XDG_STATE_HOME", t.TempDir())
	root := t.TempDir()
	var record strings.Builder
	record.WriteString("id: tasks/create/many\ncontract:\n  scenarios:\n")
	for i := range 40 {
		fmt.Fprintf(&record, "    - id: s%d\n      statement: x\n", i)
	}
	rel := "docs/facets/features/tasks/create/many.yaml"
	file := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(record.String()), 0o644); err != nil {
		t.Fatal(err)
	}
	opened, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	a := &Store{root: opened.root, path: opened.path, mu: &sync.Mutex{}}
	b := &Store{root: opened.root, path: opened.path, mu: &sync.Mutex{}}
	change := func(i int) Change {
		return Change{ID: "tasks/create/many", Path: rel, Scenario: fmt.Sprintf("s%d", i), To: SourceCodeReview, By: ByMCP}
	}
	for i := 30; i < 40; i++ {
		if _, err := a.Stage(change(i)); err != nil {
			t.Fatal(err)
		}
	}
	staged, err := a.Load()
	if err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	errs := make(chan error, 40)
	for i := range 30 {
		store := a
		if i%2 == 1 {
			store = b
		}
		wg.Go(func() {
			_, err := store.Stage(change(i))
			errs <- err
		})
	}
	for i, entry := range staged.Entries {
		store := b
		if i%2 == 1 {
			store = a
		}
		wg.Go(func() {
			_, err := store.Drop([]Entry{entry})
			errs <- err
		})
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	state, err := b.Load()
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, entry := range state.Entries {
		got[entry.Scenario] = true
	}
	for i := range 40 {
		if want := i < 30; got[fmt.Sprintf("s%d", i)] != want {
			t.Fatalf("s%d staged = %v, want %v; state holds %d entries", i, !want, want, len(state.Entries))
		}
	}
}

func TestStoreRefusesSymbolicLinks(t *testing.T) {
	t.Setenv("XDG_STATE_HOME", t.TempDir())
	root := t.TempDir()
	store, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.StartSession(""); err != nil {
		t.Fatal(err)
	}
	elsewhere := filepath.Join(t.TempDir(), "review.json")
	if err := os.Rename(store.Path(), elsewhere); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(elsewhere, store.Path()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Load(); err == nil || !strings.Contains(err.Error(), "symbolic link") {
		t.Fatalf("a linked state file: %v", err)
	}
	if _, err := store.EndSession(); err == nil || !strings.Contains(err.Error(), "symbolic link") {
		t.Fatalf("writing through a linked state file: %v", err)
	}

	dir := filepath.Dir(store.Path())
	if err := os.RemoveAll(dir); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(t.TempDir(), dir); err != nil {
		t.Fatal(err)
	}
	if _, err := store.StartSession(""); err == nil || !strings.Contains(err.Error(), "symbolic link") {
		t.Fatalf("a linked state directory: %v", err)
	}
}

func TestProjectKeyResolvesSymbolicLinks(t *testing.T) {
	real := filepath.Join(t.TempDir(), "atlas")
	if err := os.Mkdir(real, 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(t.TempDir(), "atlas")
	if err := os.Symlink(real, link); err != nil {
		t.Fatal(err)
	}
	a, err := ProjectKey(real)
	if err != nil {
		t.Fatal(err)
	}
	if b, err := ProjectKey(link); err != nil || a != b {
		t.Fatalf("keys %q and %q (%v)", a, b, err)
	}
}
