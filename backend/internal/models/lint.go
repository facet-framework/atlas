package models

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/facet-framework/atlas/plugins/shared/modellint"
	"github.com/facet-framework/core/registry"
)

type modelPlugin struct {
	id, directory, extension, contractKey string
	config                                *facet.ModelConfig
}

type LintCall func(ctx context.Context, plugin string, request json.RawMessage) (facet.SidecarReply, error)

// @facet: customization/documents/dmn-analysis
// @facet-role: related
// @facet: customization/documents/bpmn-plugin
// @facet-role: related

func Lint(ctx context.Context, root string, cfg *facet.Config, registry string, call LintCall) []facet.Finding {
	plugins := []modelPlugin{
		{"dmn", cfg.DMNDirectory(), ".dmn", "business_rules", cfg.DMN},
		{"bpmn", cfg.BPMNDirectory(), ".bpmn", "processes", cfg.BPMN},
	}
	project, err := os.OpenRoot(root)
	if err != nil {
		return []facet.Finding{{Severity: facet.SeverityError, Check: "plugin-lint", Path: root, Message: err.Error()}}
	}
	defer project.Close()
	var records []facet.Record
	registries := map[string]string{}
	for _, reg := range cfg.All() {
		if registry != "" && reg.Name != registry {
			continue
		}
		features, err := reg.LoadFeatures()
		if err != nil {
			continue // Core reports any registry read or schema errors.
		}
		for _, record := range features {
			if _, exists := registries[record.ID]; !exists {
				registries[record.ID] = reg.Name
			}
		}
		records = append(records, features...)
	}
	history := gitModelHistory(ctx, root)
	var findings []facet.Finding
	for _, plugin := range plugins {
		for model, req := range plugin.requests(ctx, project, records, history) {
			result, err := callModelLint(ctx, call, plugin.id, req)
			if err != nil {
				findings = append(findings, facet.Finding{
					Severity: facet.SeverityError, Registry: registry, Path: model,
					Check: "plugin-lint:" + plugin.id, Message: fmt.Sprintf("[plugin %s] lint did not run (%v)", plugin.id, err),
				})
				continue
			}
			for _, finding := range result.Findings {
				findings = append(findings, facet.Finding{
					Severity: facet.SeverityError, Registry: registries[finding.FID], ID: finding.FID,
					Check:   "plugin-lint:" + plugin.id,
					Message: fmt.Sprintf("[plugin %s] %s: %s", plugin.id, finding.Category, finding.Message),
				})
			}
		}
	}
	return findings
}

func (p modelPlugin) requests(ctx context.Context, project *os.Root, records []facet.Record, history modelHistory) func(func(string, modellint.Request) bool) {
	return func(yield func(string, modellint.Request) bool) {
		byModel := p.recordsByModel(records)
		registryMode := p.config != nil && p.config.MaintainedBy == facet.ModelMaintainedByRegistry
		if registryMode && history.head != "" {
			_ = fs.WalkDir(project.FS(), p.directory, func(name string, d fs.DirEntry, err error) error {
				if err == nil && d.Type().IsRegular() && p.inScope(name) {
					if _, found := byModel[name]; !found {
						byModel[name] = nil
					}
				}
				return nil
			})
		}
		for _, model := range slices.Sorted(maps.Keys(byModel)) {
			records := byModel[model]
			req := modellint.Request{Records: records, Files: map[string]string{}}
			if registryMode {
				req.MaintainedBy = facet.ModelMaintainedByRegistry
			}
			if p.inScope(model) {
				source := modelBytes(project, p.directory, model)
				if source != nil {
					if utf8.Valid(source) {
						req.Files[model] = string(source)
					} else {
						req.FileBytes = map[string][]byte{model: source}
					}
				}
				if head := history.file(ctx, history.head, model); head != nil {
					if len(records) == 0 && (source == nil || string(head) == string(source)) {
						continue
					}
					req.HeadFiles = map[string][]byte{model: head}
				} else if len(records) == 0 {
					continue // A new unlinked model has no roundtrip baseline.
				}
				if len(records) != 0 && history.base != history.head {
					if base := history.file(ctx, history.base, model); base != nil {
						req.BaseFiles = map[string][]byte{model: base}
					}
				}
			}
			if !yield(model, req) {
				return
			}
		}
	}
}

func (p modelPlugin) recordsByModel(records []facet.Record) map[string][]modellint.Record {
	byModel := map[string][]modellint.Record{}
	for _, record := range records {
		contract, _ := record.Fields["contract"].(map[string]any)
		refs, _ := contract[p.contractKey].([]any)
		grouped := map[string][]modellint.Reference{}
		for _, value := range refs {
			ref, _ := value.(map[string]any)
			model, _ := ref["model"].(string)
			element, _ := ref["element"].(string)
			if model == "" || element == "" {
				continue // Core validates the required record fields.
			}
			completeness, _ := ref["completeness"].(string)
			grouped[model] = append(grouped[model], modellint.Reference{Model: model, Element: element, Completeness: completeness})
		}
		for model, refs := range grouped {
			contract := modellint.Contract{Processes: refs}
			if p.id == "dmn" {
				contract = modellint.Contract{BusinessRules: refs}
			}
			byModel[model] = append(byModel[model], modellint.Record{ID: record.ID, Contract: contract})
		}
	}
	return byModel
}

func (p modelPlugin) inScope(model string) bool {
	dir := path.Clean(p.directory)
	return fs.ValidPath(model) && !strings.Contains(model, `\`) &&
		strings.EqualFold(path.Ext(model), p.extension) &&
		(dir == "." || strings.HasPrefix(model, dir+"/"))
}

func modelBytes(project *os.Root, directory, model string) []byte {
	scope, err := project.OpenRoot(filepath.FromSlash(directory))
	if err != nil {
		return nil
	}
	defer scope.Close()
	name := filepath.FromSlash(strings.TrimPrefix(model, path.Clean(directory)+"/"))
	info, err := scope.Lstat(name)
	if err != nil || !info.Mode().IsRegular() || info.Size() > facet.RepoReadMaxBytes {
		return nil
	}
	f, err := scope.Open(name)
	if err != nil {
		return nil
	}
	defer f.Close()
	body, err := io.ReadAll(io.LimitReader(f, facet.RepoReadMaxBytes+1))
	if err != nil || len(body) > facet.RepoReadMaxBytes {
		return nil
	}
	return body
}

func callModelLint(ctx context.Context, call LintCall, plugin string, req modellint.Request) (modellint.Result, error) {
	raw, err := json.Marshal(req)
	if err != nil {
		return modellint.Result{}, err
	}
	reply, err := call(ctx, plugin, raw)
	if err != nil {
		return modellint.Result{}, err
	}
	if reply.Error != "" {
		return modellint.Result{}, errors.New(reply.Error)
	}
	var answer modellint.Result
	if err := json.Unmarshal(reply.Result, &answer); err != nil {
		return modellint.Result{}, err
	}
	if answer.Findings == nil {
		return modellint.Result{}, errors.New("sidecar returned no findings list")
	}
	return answer, nil
}
