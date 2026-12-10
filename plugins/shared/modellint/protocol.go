// Package modellint implements the lint protocol that the DMN and BPMN sidecars
// share.
package modellint

import (
	"fmt"
	"maps"
	"slices"
	"strings"
)

// MaxRequestBytes leaves room in an 8 MiB frame for the tool envelope.
const MaxRequestBytes = (8 << 20) - 4096

type Reference struct {
	Model        string `json:"model"`
	Element      string `json:"element"`
	Completeness string `json:"completeness,omitempty"`
}

type Record struct {
	ID       string   `json:"id"`
	Contract Contract `json:"contract"`
}

type Contract struct {
	BusinessRules []Reference `json:"business_rules,omitempty"`
	Processes     []Reference `json:"processes,omitempty"`
}

// Records and Files match Core's facet.lint input. Atlas supplies Git snapshots
// as optional inputs so sidecars do not need access to Git or the filesystem.
type Request struct {
	Records      []Record          `json:"records"`
	Files        map[string]string `json:"files"`
	FileBytes    map[string][]byte `json:"file_bytes,omitempty"`
	HeadFiles    map[string][]byte `json:"head_files,omitempty"`
	BaseFiles    map[string][]byte `json:"base_files,omitempty"`
	MaintainedBy string            `json:"maintained_by,omitempty"`
}

type Finding struct {
	FID      string `json:"fid"`
	Category string `json:"category"`
	Severity string `json:"severity"`
	Message  string `json:"message"`
}

type Result struct {
	Findings []Finding `json:"findings"`
}

type Check struct {
	Code, Reason string
}

type Rules struct {
	References                  func(Contract) []Reference
	Inspect                     func(string) (Index, error)
	Target                      func(Element) Check
	Missing, Invalid, Roundtrip string
}

// @facet: customization/documents/dmn-analysis
// @facet-role: related
// @facet: customization/documents/bpmn-plugin
// @facet-role: related

// Lint resolves record references before checking any changes in model metadata.
func Lint(req Request, rules Rules, checkClaim func(string, Reference) Check) Result {
	result := Result{Findings: []Finding{}}
	if req.Files == nil {
		req.Files = map[string]string{}
	}
	for path, source := range req.FileBytes {
		req.Files[path] = string(source)
	}
	add := func(fid string, ref Reference, check Check) {
		result.Findings = append(result.Findings, Finding{
			FID: fid, Category: check.Code, Severity: "Error",
			Message: fmt.Sprintf("%s#%s: %s.", ref.Model, ref.Element, strings.TrimRight(check.Reason, ".")),
		})
	}
	current := cacheIndexes(req.Files, rules.Inspect)
	base := cacheIndexes(req.BaseFiles, rules.Inspect)
	head := cacheIndexes(req.HeadFiles, rules.Inspect)
	historicalName := func(ref Reference, check Check) Check {
		for _, previous := range []func(string) (Index, error){base, head} {
			index, err := previous(ref.Model)
			if name := index.Elements[ref.Element].Name; err == nil && name != "" {
				check.Reason += " (was '" + strings.Join(strings.Fields(name), " ") + "')"
				break
			}
		}
		return check
	}
	owners := map[string]string{}
	directOwners := map[[2]string]string{}
	for _, rec := range req.Records {
		for _, ref := range rules.References(rec.Contract) {
			if _, ok := owners[ref.Model]; !ok {
				owners[ref.Model] = rec.ID
			}
			key := [2]string{ref.Model, ref.Element}
			if _, ok := directOwners[key]; !ok {
				directOwners[key] = rec.ID
			}
			index, err := current(ref.Model)
			var check Check
			switch {
			case err != nil:
				check = Check{rules.Invalid, "Model cannot be read (" + strings.Join(strings.Fields(err.Error()), " ") + ")"}
			case index.Elements == nil:
				check = Check{rules.Missing, "Model file is missing or outside the configured reads"}
			default:
				check = rules.Target(index.Elements[ref.Element])
			}
			if check.Code != "" {
				add(rec.ID, ref, historicalName(ref, check))
				continue
			}
			if checkClaim != nil && ref.Completeness == "claimed" {
				if check := checkClaim(req.Files[ref.Model], ref); check.Code != "" {
					add(rec.ID, ref, check)
				}
			}
		}
	}
	if req.MaintainedBy != "registry" {
		return result
	}
	for _, path := range slices.Sorted(maps.Keys(req.HeadFiles)) {
		source, exists := req.Files[path]
		if !exists || source == string(req.HeadFiles[path]) {
			continue
		}
		after, err := current(path)
		if err != nil {
			continue
		}
		before, err := head(path)
		if err != nil {
			continue
		}
		for _, id := range slices.Sorted(maps.Keys(before.Elements)) {
			old := before.Elements[id]
			element, kept := after.Elements[id]
			if !kept {
				continue
			}
			var changed []string
			for _, kind := range slices.Sorted(maps.Keys(old.DI)) {
				if element.DI[kind] < old.DI[kind] {
					changed = append(changed, kind+" DI was lost")
				}
			}
			if len(old.Extensions) > 0 && !slices.Equal(old.Extensions, element.Extensions) {
				changed = append(changed, "extensionElements changed")
			}
			if len(changed) > 0 {
				ref := Reference{Model: path, Element: id}
				check := Check{rules.Roundtrip, "HEAD metadata was not preserved (" + strings.Join(changed, ", ") + ")"}
				fid := directOwners[[2]string{path, id}]
				if fid == "" {
					fid = owners[path]
				}
				if fid == "" {
					fid = "(unlinked)"
				}
				add(fid, ref, check)
			}
		}
	}
	return result
}

func cacheIndexes[T ~string | ~[]byte](files map[string]T, inspect func(string) (Index, error)) func(string) (Index, error) {
	type parsed struct {
		index Index
		err   error
	}
	cache := map[string]parsed{}
	return func(path string) (Index, error) {
		source, exists := files[path]
		if !exists {
			return Index{}, nil
		}
		if found, ok := cache[path]; ok {
			return found.index, found.err
		}
		index, err := inspect(string(source))
		cache[path] = parsed{index, err}
		return index, err
	}
}
