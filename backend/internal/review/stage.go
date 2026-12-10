package review

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/facet-framework/atlas/backend/recordext"
	facet "github.com/facet-framework/core/registry"
)

// Errors a caller maps to its own answer: a request that names nothing, one
// the rules refuse, and one that is malformed.
var (
	ErrNotFound = errors.New("not found")
	ErrRefused  = errors.New("refused")
	ErrInvalid  = errors.New("invalid")
)

// Change asks for one scenario's source to become To.
type Change struct {
	ID       string
	Path     string // record path relative to the project root
	Scenario string
	To       string
	By       string
}

// Stage records a change against the record as it is on disk now. Setting a
// scenario back to the source its record declares drops the entry.
//
// MCP may stage code-review or none, never owner: owner confirmation happens
// in the reader only. MCP also leaves alone what the reader staged and any
// scenario the owner already confirmed.
func (s *Store) Stage(change Change) (View, error) {
	switch change.To {
	case SourceOwner, SourceCodeReview, SourceNone:
	default:
		return View{}, fmt.Errorf("%w: to must be owner, code-review or none", ErrInvalid)
	}
	if change.By != ByReader && change.By != ByMCP {
		return View{}, fmt.Errorf("%w: unknown stager %q", ErrInvalid, change.By)
	}
	if change.By == ByMCP && change.To == SourceOwner {
		return View{}, fmt.Errorf("%w: owner confirmation happens in the Atlas reader only; MCP may stage code-review or none", ErrRefused)
	}
	if !validRelative(change.Path) {
		return View{}, fmt.Errorf("%w: record path %q is not inside the project", ErrInvalid, change.Path)
	}
	if err := s.guardExtensions(change.Path); err != nil {
		return View{}, err
	}
	data, err := os.ReadFile(s.file(change.Path))
	if err != nil {
		return View{}, fmt.Errorf("%w: record %s: %v", ErrNotFound, change.ID, err)
	}
	scenario, err := FindScenario(data, change.Scenario)
	if errors.Is(err, ErrNoScenario) {
		return View{}, fmt.Errorf("%w: record %s has no scenario %q", ErrNotFound, change.ID, change.Scenario)
	}
	if err != nil {
		return View{}, fmt.Errorf("%w: %v", ErrInvalid, err)
	}
	if change.To == SourceOwner && scenario.Deviation {
		return View{}, fmt.Errorf("%w: scenario %q declares a deviation, and a deviation records behaviour nobody intends; 'source: owner' is invalid beside it", ErrRefused, change.Scenario)
	}
	if change.By == ByMCP && scenario.Source == SourceOwner {
		return View{}, fmt.Errorf("%w: scenario %q is confirmed by its owner; only the reader can change it", ErrRefused, change.Scenario)
	}
	lines := splitLines(data)
	if _, err := sourceEdits(lines, scenario, change.To); err != nil {
		return View{}, fmt.Errorf("%w: %v", ErrInvalid, err)
	}
	digest := FileSHA256(data)
	state, err := s.Update(func(state *State) error {
		i := slices.IndexFunc(state.Entries, func(e Entry) bool { return e.ID == change.ID && e.Scenario == change.Scenario })
		if i >= 0 && change.By == ByMCP && state.Entries[i].StagedBy == ByReader {
			return fmt.Errorf("%w: the reader staged this scenario; only the reader can change it", ErrRefused)
		}
		if i >= 0 {
			state.Entries = slices.Delete(state.Entries, i, i+1)
		}
		if change.To == scenario.Source || change.To == SourceNone && scenario.Source == "" {
			return nil
		}
		state.Entries = append(state.Entries, Entry{
			ID: change.ID, Path: change.Path, Scenario: change.Scenario,
			From: scenario.Source, To: change.To, RecordSHA256: digest,
			StagedAt: time.Now().UTC().Truncate(time.Second), StagedBy: change.By,
		})
		return nil
	})
	if err != nil {
		return View{}, err
	}
	return s.view(state), nil
}

// Unstage drops the entry for one scenario. MCP cannot drop what the reader
// staged. Dropping an entry that does not exist changes nothing.
func (s *Store) Unstage(id, scenario, by string) (View, error) {
	state, err := s.Update(func(state *State) error {
		i := slices.IndexFunc(state.Entries, func(e Entry) bool { return e.ID == id && e.Scenario == scenario })
		if i < 0 {
			return nil
		}
		if by == ByMCP && state.Entries[i].StagedBy == ByReader {
			return fmt.Errorf("%w: the reader staged this scenario; only the reader can drop it", ErrRefused)
		}
		state.Entries = slices.Delete(state.Entries, i, i+1)
		return nil
	})
	if err != nil {
		return View{}, err
	}
	return s.view(state), nil
}

// ClearBy drops every entry the given stager made.
func (s *Store) ClearBy(by string) (View, error) {
	state, err := s.Update(func(state *State) error {
		state.Entries = slices.DeleteFunc(state.Entries, func(e Entry) bool { return e.StagedBy == by })
		return nil
	})
	if err != nil {
		return View{}, err
	}
	return s.view(state), nil
}

// Drop removes the given entries, matched by record, scenario and the bytes
// they were staged against, so an entry restaged meanwhile survives.
func (s *Store) Drop(entries []Entry) (View, error) {
	state, err := s.Update(func(state *State) error {
		state.Entries = slices.DeleteFunc(state.Entries, func(e Entry) bool {
			return slices.ContainsFunc(entries, func(d Entry) bool {
				return d.ID == e.ID && d.Scenario == e.Scenario && d.RecordSHA256 == e.RecordSHA256 && d.To == e.To
			})
		})
		return nil
	})
	if err != nil {
		return View{}, err
	}
	return s.view(state), nil
}

// StartSession begins a review process over scope, replacing any earlier one.
func (s *Store) StartSession(scope string) (View, error) {
	state, err := s.Update(func(state *State) error {
		now := time.Now().UTC().Truncate(time.Second)
		state.Session = Session{Active: true, StartedAt: &now, Scope: scope}
		return nil
	})
	if err != nil {
		return View{}, err
	}
	return s.view(state), nil
}

// EndSession ends the review process and keeps every staged entry.
func (s *Store) EndSession() (View, error) {
	state, err := s.Update(func(state *State) error {
		state.Session = Session{}
		return nil
	})
	if err != nil {
		return View{}, err
	}
	return s.view(state), nil
}

func validRelative(path string) bool {
	if path == "" || filepath.IsAbs(path) || strings.Contains(path, "\\") {
		return false
	}
	clean := filepath.ToSlash(filepath.Clean(filepath.FromSlash(path)))
	return clean == path && clean != ".." && !strings.HasPrefix(clean, "../")
}

// reviewedFields are the scenario fields review reads and writes in the main
// record: the source it changes and the deviation that forbids an owner.
var reviewedFields = []string{recordext.ScenarioPrefix + "source", recordext.ScenarioPrefix + "deviation"}

// guardExtensions refuses review for a record whose configuration keeps a
// scenario's source or deviation in an extension file. Review reads and
// writes only the main record: it would miss a deviation kept elsewhere, and
// a source it wrote would then live in two files.
//
// The configuration is the one the reader reads the record with: that of the
// registry whose records directory holds the record, from that registry's own
// .facetrc.yaml (a workspace product's, not the workspace root's).
func (s *Store) guardExtensions(rel string) error {
	reg, err := s.registryFor(rel)
	if err != nil {
		return fmt.Errorf("%w: %s: %v", ErrInvalid, recordext.ConfigName, err)
	}
	data, err := os.ReadFile(filepath.Join(reg.Root, recordext.ConfigName))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("%w: %s: %v", ErrInvalid, recordext.ConfigName, err)
	}
	config, _ := recordext.ReadConfig(string(data), reg.Name)
	for _, field := range reviewedFields {
		if suffix := config.Assigns(field); suffix != "" {
			return fmt.Errorf("%w: %s assigns %s to the %q extension; review reads and writes only the main record, so it cannot review %s", ErrRefused, recordext.ConfigName, field, suffix, rel)
		}
	}
	return nil
}

// registryFor resolves the registry that holds rel the way the reader does:
// every registry of the project and of its workspace products, each with its
// records directory as Core resolves it (DefaultRecordsDir when a registry
// names none), and the longest records directory containing rel wins. A
// record no registry holds is judged by the project's default registry.
func (s *Store) registryFor(rel string) (facet.Registry, error) {
	cfg, err := facet.LoadConfig(s.root)
	if err != nil {
		return facet.Registry{}, err
	}
	candidates := cfg.All()
	if len(cfg.Workspace) > 0 {
		products, err := cfg.WorkspaceRegistries()
		if err != nil {
			return facet.Registry{}, err
		}
		for _, p := range products {
			candidates = append(candidates, p.Registry)
		}
	}
	file := filepath.Clean(s.file(rel))
	best, bestLen := candidates[0], -1
	for _, reg := range candidates {
		dir := filepath.Clean(reg.RecordsDir)
		if strings.HasPrefix(file, dir+string(filepath.Separator)) && len(dir) > bestLen {
			best, bestLen = reg, len(dir)
		}
	}
	return best, nil
}
