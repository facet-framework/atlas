package review

import (
	"fmt"
	"maps"
	"os"
	"path"
	"slices"
	"strings"
)

// Skipped is an entry left out of a patch, and why.
type Skipped struct {
	Entry  Entry
	Reason string
}

// Plan is a patch over the staged entries that still match their records.
type Plan struct {
	Diff    string
	Applied []Entry
	Skipped []Skipped
	// Files are the patched records, relative to the project root.
	Files []string
}

// Patch builds a unified Git diff that applies the staged entries to the
// records under the store's project root. prefix is the project root's path
// inside the Git work tree ("" when the root is the top level), so the diff
// applies from the top with 'git apply'.
//
// An entry whose record changed since it was staged is stale and skipped: its
// change was judged against text that no longer exists.
func (s *Store) Patch(entries []Entry, prefix string) Plan {
	var plan Plan
	byPath := map[string][]Entry{}
	for _, entry := range entries {
		byPath[entry.Path] = append(byPath[entry.Path], entry)
	}
	var diff strings.Builder
	for _, rel := range slices.Sorted(maps.Keys(byPath)) {
		group := byPath[rel]
		skip := func(entry Entry, reason string) {
			plan.Skipped = append(plan.Skipped, Skipped{entry, reason})
		}
		if !validRelative(rel) {
			for _, entry := range group {
				skip(entry, "record path is not inside the project")
			}
			continue
		}
		if err := s.guardExtensions(rel); err != nil {
			for _, entry := range group {
				skip(entry, err.Error())
			}
			continue
		}
		data, err := os.ReadFile(s.file(rel))
		if err != nil {
			for _, entry := range group {
				skip(entry, "record is missing")
			}
			continue
		}
		digest := FileSHA256(data)
		lines := splitLines(data)
		var edits []lineEdit
		var applied []Entry
		for _, entry := range group {
			if entry.RecordSHA256 != digest {
				skip(entry, "stale: the record changed since this was staged")
				continue
			}
			scenario, err := FindScenario(data, entry.Scenario)
			if err != nil {
				skip(entry, err.Error())
				continue
			}
			if entry.To == SourceOwner && scenario.Deviation {
				skip(entry, "'source: owner' is invalid beside a deviation")
				continue
			}
			edit, err := sourceEdits(lines, scenario, entry.To)
			if err != nil {
				skip(entry, err.Error())
				continue
			}
			if len(edit) == 0 {
				skip(entry, "the record already declares this source")
				continue
			}
			edits = append(edits, edit...)
			applied = append(applied, entry)
		}
		if len(applied) == 0 {
			continue
		}
		diff.WriteString(unifiedDiff(path.Join(prefix, rel), align(lines, edits)))
		plan.Applied = append(plan.Applied, applied...)
		plan.Files = append(plan.Files, rel)
	}
	plan.Diff = diff.String()
	return plan
}

// CommitMessage is a plain English message naming every changed scenario,
// grouped by record, with whether the reader or MCP staged it.
func CommitMessage(entries []Entry) string {
	records := map[string][]Entry{}
	for _, entry := range entries {
		records[entry.ID] = append(records[entry.ID], entry)
	}
	ids := slices.Sorted(maps.Keys(records))
	noun := "records"
	if len(ids) == 1 {
		noun = "record"
	}
	var out strings.Builder
	fmt.Fprintf(&out, "Update scenario sources in %d %s\n\n", len(ids), noun)
	for _, id := range ids {
		fmt.Fprintf(&out, "%s:\n", id)
		for _, entry := range records[id] {
			fmt.Fprintf(&out, "- %s: %s -> %s (%s)\n", entry.Scenario, Describe(entry.From), Describe(entry.To), entry.StagedBy)
		}
	}
	return out.String()
}

// Describe names a source for people: an absent field is "none".
func Describe(source string) string {
	if source == "" {
		return SourceNone
	}
	return source
}
