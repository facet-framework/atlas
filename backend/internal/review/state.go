// Package review keeps the scenario source changes staged in Atlas outside the
// repository, and turns them into a Git patch and a branch.
//
// Atlas reads a registry and never writes into it. A reviewer who confirms a
// scenario in the reader, or an agent that marks one as derived from code
// review through MCP, therefore stages the change in a per-project working
// directory under the user's state directory. 'facet review patch' and
// 'facet review apply' publish what was staged as an ordinary change to the
// records, reviewed like any other.
//
// @facet: workspace/hosting/registry-review
// @facet-role: primary
package review

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// Scenario sources and the value that removes the field.
const (
	SourceOwner      = "owner"
	SourceCodeReview = "code-review"
	SourceNone       = "none"
)

// Who staged an entry.
const (
	ByReader = "reader"
	ByMCP    = "mcp"
)

const stateVersion = 1

// Entry is one staged change to a scenario's source field.
type Entry struct {
	ID       string `json:"id"`
	Path     string `json:"path"`
	Scenario string `json:"scenario"`
	// From is the source the record declared when the change was staged;
	// empty when it declared none.
	From string `json:"from,omitempty"`
	// To is owner, code-review, or none to remove the field.
	To           string    `json:"to"`
	RecordSHA256 string    `json:"record_sha256"`
	StagedAt     time.Time `json:"staged_at"`
	StagedBy     string    `json:"staged_by"`
}

// Session is the reader's review process: which part of the registry is
// being worked through. Ending it keeps every staged entry.
type Session struct {
	Active    bool       `json:"active"`
	StartedAt *time.Time `json:"started_at,omitempty"`
	Scope     string     `json:"scope"`
}

// State is the content of review.json.
type State struct {
	Version     int     `json:"version"`
	ProjectRoot string  `json:"project_root"`
	Entries     []Entry `json:"entries"`
	Session     Session `json:"session"`
}

// StateDir is where Atlas keeps review state for every project:
// ${XDG_STATE_HOME:-~/.local/state}/facet/atlas.
func StateDir() (string, error) {
	base := os.Getenv("XDG_STATE_HOME")
	if base == "" || !filepath.IsAbs(base) {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", fmt.Errorf("locate the review state directory: %w", err)
		}
		base = filepath.Join(home, ".local", "state")
	}
	return filepath.Join(base, "facet", "atlas"), nil
}

// ProjectKey names a project's state directory: the readable base name of its
// root plus the first 12 hex digits of the SHA-256 of the absolute, cleaned
// root, so two checkouts with the same name never share staged changes.
func ProjectKey(root string) (string, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	abs = filepath.Clean(abs)
	// The same checkout reached through a symbolic link is the same project.
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		abs = resolved
	}
	sum := sha256.Sum256([]byte(abs))
	name := strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_', r == '.':
			return r
		}
		return '-'
	}, filepath.Base(abs))
	if name == "" || name == "." || name == ".." || name == string(filepath.Separator) {
		name = "project"
	}
	return name + "-" + hex.EncodeToString(sum[:])[:12], nil
}

// StatePath is the review.json of the project at root.
func StatePath(root string) (string, error) {
	dir, err := StateDir()
	if err != nil {
		return "", err
	}
	key, err := ProjectKey(root)
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, key, "review.json"), nil
}

// fileLocks serialises every read-modify-write of one state file inside this
// process, whichever Store value the caller holds: the reader API and the MCP
// handler each reach the same file.
var fileLocks sync.Map

// Store reads and writes one project's review state.
type Store struct {
	root string
	path string
	mu   *sync.Mutex
}

// Open returns the store for the project at root. Nothing is written until
// the first change.
func Open(root string) (*Store, error) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	path, err := StatePath(abs)
	if err != nil {
		return nil, err
	}
	lock, _ := fileLocks.LoadOrStore(path, &sync.Mutex{})
	return &Store{root: filepath.Clean(abs), path: path, mu: lock.(*sync.Mutex)}, nil
}

// Path is the state file.
func (s *Store) Path() string { return s.path }

// Root is the project root that entry paths are relative to.
func (s *Store) Root() string { return s.root }

// Load reads the state; a missing file is an empty state.
func (s *Store) Load() (State, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	dir := filepath.Dir(s.path)
	if _, err := os.Lstat(dir); errors.Is(err, os.ErrNotExist) {
		return s.empty(), nil
	}
	if err := checkOwned(dir, true); err != nil {
		return s.empty(), err
	}
	unlock, err := lockState(dir, false)
	if err != nil {
		return s.empty(), err
	}
	defer unlock()
	return s.load()
}

func (s *Store) empty() State {
	return State{Version: stateVersion, ProjectRoot: s.root, Entries: []Entry{}}
}

func (s *Store) load() (State, error) {
	state := s.empty()
	if err := checkOwned(s.path, false); errors.Is(err, os.ErrNotExist) {
		return state, nil
	} else if err != nil {
		return state, err
	}
	data, err := os.ReadFile(s.path)
	if err != nil {
		return state, err
	}
	if err := json.Unmarshal(data, &state); err != nil {
		return state, fmt.Errorf("read review state %s: %w", s.path, err)
	}
	if state.Version != stateVersion {
		return state, fmt.Errorf("review state %s has version %d; this Atlas reads version %d", s.path, state.Version, stateVersion)
	}
	if state.Entries == nil {
		state.Entries = []Entry{}
	}
	return state, nil
}

// Update applies change to the current state and writes the result
// atomically. An error from change leaves the file untouched. The state is
// locked against other processes from the read to the rename.
func (s *Store) Update(change func(*State) error) (State, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return s.empty(), err
	}
	if err := checkOwned(dir, true); err != nil {
		return s.empty(), err
	}
	if err := os.Chmod(dir, 0o700); err != nil {
		return s.empty(), err
	}
	unlock, err := lockState(dir, true)
	if err != nil {
		return s.empty(), err
	}
	defer unlock()
	state, err := s.load()
	if err != nil {
		return state, err
	}
	if err := change(&state); err != nil {
		return state, err
	}
	state.Version, state.ProjectRoot = stateVersion, s.root
	slices.SortFunc(state.Entries, func(a, b Entry) int {
		return strings.Compare(a.ID+"\x00"+a.Scenario, b.ID+"\x00"+b.Scenario)
	})
	return state, s.write(state)
}

// write replaces the state file through a temporary file in the same
// directory, so a reader never sees half a file and a crash leaves the
// previous state in place.
func (s *Store) write(state State) error {
	dir := filepath.Dir(s.path)
	data, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".review-*.json")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(append(data, '\n')); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), s.path)
}

// checkKind refuses a symbolic link, and an entry that is not the expected
// directory or regular file.
func checkKind(path string, info os.FileInfo, dir bool) error {
	switch {
	case info.Mode()&os.ModeSymlink != 0:
		return fmt.Errorf("review state %s is a symbolic link; refusing to follow it", path)
	case dir && !info.IsDir():
		return fmt.Errorf("review state %s is not a directory", path)
	case !dir && !info.Mode().IsRegular():
		return fmt.Errorf("review state %s is not a regular file", path)
	}
	return nil
}

// FileSHA256 is the hex SHA-256 of a record file's bytes.
func FileSHA256(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// ViewEntry is an entry with whether its record changed since it was staged.
type ViewEntry struct {
	Entry
	Stale bool `json:"stale"`
}

// View is what the reader API, MCP and 'facet review status --json' report.
type View struct {
	StateFile string      `json:"state_file"`
	Entries   []ViewEntry `json:"entries"`
	Session   Session     `json:"session"`
}

// View reads the state and checks every entry against its record file.
func (s *Store) View() (View, error) {
	state, err := s.Load()
	if err != nil {
		return View{}, err
	}
	return s.view(state), nil
}

func (s *Store) view(state State) View {
	out := View{StateFile: s.path, Entries: make([]ViewEntry, 0, len(state.Entries)), Session: state.Session}
	for _, entry := range state.Entries {
		out.Entries = append(out.Entries, ViewEntry{entry, s.stale(entry)})
	}
	return out
}

// stale reports whether the record's bytes differ from those staged against,
// including a record that is gone.
func (s *Store) stale(entry Entry) bool {
	data, err := os.ReadFile(s.file(entry.Path))
	return err != nil || FileSHA256(data) != entry.RecordSHA256
}

// file resolves an entry path, which is relative to the project root.
func (s *Store) file(rel string) string {
	return filepath.Join(s.root, filepath.FromSlash(rel))
}
