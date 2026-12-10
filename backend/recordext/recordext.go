// Package recordext reads the record-extension configuration of
// `.facetrc.yaml` and sorts the files of a records directory into records and
// extensions. The local reader, the review store and the browser scanner share
// it, so each of them reads a record the same way.
//
// A record may keep some of its fields in `<stem>.<suffix>.yaml` beside
// `<stem>.yaml`. `extensions` in `.facetrc.yaml` maps each suffix to the field
// paths it carries: a top-level property, or `contract.scenarios.<property>`.
// A registry entry's own `extensions` replaces the project default whenever
// the key is present; null or `{}` there means the registry has none.
//
// @facet: workspace/hosting/registry-reader
// @facet-role: related
package recordext

import (
	"fmt"
	"path"
	"sort"
	"strings"

	"github.com/goccy/go-yaml"
)

// ConfigName is the project configuration file.
const ConfigName = ".facetrc.yaml"

// ScenarioPrefix introduces a per-scenario field path.
const ScenarioPrefix = "contract.scenarios."

// Config is the effective configuration of one registry: suffix → field paths.
type Config map[string][]string

// Problem names a file and what is wrong with it. Readers show it beside
// the records instead of failing the whole registry.
type Problem struct {
	Path    string `json:"path"`
	Message string `json:"message"`
}

type rawConfig struct {
	Extensions any                       `yaml:"extensions"`
	Registries map[string]map[string]any `yaml:"registries"`
}

// ReadConfig returns the effective configuration of registry ("" for a
// project without registries). A malformed entry is reported and left out;
// the valid suffixes stay. Text that is not YAML at all yields no
// configuration and one problem.
func ReadConfig(facetrc, registry string) (Config, []Problem) {
	var rc rawConfig
	if err := yaml.Unmarshal([]byte(facetrc), &rc); err != nil {
		return Config{}, []Problem{{ConfigName, fmt.Sprintf("extensions could not be read: %v", err)}}
	}
	if entry, ok := rc.Registries[registry]; ok {
		if value, present := entry["extensions"]; present {
			return parse(value, "registries."+registry+".extensions")
		}
	}
	return parse(rc.Extensions, "extensions")
}

func parse(value any, where string) (Config, []Problem) {
	out := Config{}
	if value == nil {
		return out, nil
	}
	suffixes, ok := value.(map[string]any)
	if !ok {
		return out, []Problem{{ConfigName, fmt.Sprintf("%s must map each suffix to a list of field paths", where)}}
	}
	var problems []Problem
	for _, suffix := range sortedKeys(suffixes) {
		list, ok := suffixes[suffix].([]any)
		if !ok {
			problems = append(problems, Problem{ConfigName, fmt.Sprintf("%s.%s must be a list of field paths", where, suffix)})
			continue
		}
		fields := make([]string, 0, len(list))
		valid := true
		for _, item := range list {
			field, isString := item.(string)
			if !isString || !ValidField(field) {
				problems = append(problems, Problem{ConfigName, fmt.Sprintf("%s.%s: %v is not a top-level property or contract.scenarios.<property>", where, suffix, item)})
				valid = false
				break
			}
			fields = append(fields, field)
		}
		if valid {
			out[suffix] = fields
		}
	}
	return out, problems
}

// ValidField reports whether field is one of the two supported path forms.
func ValidField(field string) bool {
	name := strings.TrimPrefix(field, ScenarioPrefix)
	return name != "" && !strings.Contains(name, ".")
}

// Assigns names the suffix the configuration assigns field to, or "".
func (c Config) Assigns(field string) string {
	for _, suffix := range sortedKeys(c) {
		for _, f := range c[suffix] {
			if f == field {
				return suffix
			}
		}
	}
	return ""
}

// Split removes every dotted file `<stem>.<suffix>.yaml` from records: a
// dotted file is never a record. One whose suffix config declares and whose
// main record `<stem>.yaml` exists is an extension, returned under the main
// record's path; any other is reported.
func Split(records map[string]string, config Config) (map[string]map[string]string, []Problem) {
	out := map[string]map[string]string{}
	var problems []Problem
	for file, raw := range records {
		main, suffix, ok := MainOf(file)
		if !ok {
			continue
		}
		delete(records, file)
		if _, declared := config[suffix]; !declared {
			problems = append(problems, Problem{file, fmt.Sprintf("not a record: the extension suffix %q is not declared under extensions in %s", suffix, ConfigName)})
			continue
		}
		if _, exists := records[main]; !exists {
			problems = append(problems, Problem{file, fmt.Sprintf("extension without its record: %s does not exist", main)})
			continue
		}
		if out[main] == nil {
			out[main] = map[string]string{}
		}
		out[main][suffix] = raw
	}
	sort.Slice(problems, func(i, j int) bool { return problems[i].Path < problems[j].Path })
	return out, problems
}

// MainOf names the main record and the suffix of a dotted file, as Core does:
// the stem up to its first dot names the record, the rest is the suffix.
func MainOf(file string) (main, suffix string, ok bool) {
	dir, base := path.Split(file)
	stem, found := strings.CutSuffix(base, ".yaml")
	if !found {
		return "", "", false
	}
	i := strings.IndexByte(stem, '.')
	if i <= 0 || i == len(stem)-1 {
		return "", "", false
	}
	return dir + stem[:i] + ".yaml", stem[i+1:], true
}

// Merge copies the configured fields of one parsed extension into a parsed
// record: a top-level property as it is, `contract.scenarios.<property>` into
// the scenario with the same id. A property the record already has keeps the
// record's value; anything else in the extension is ignored.
func Merge(record, extension map[string]any, fields []string) {
	for _, field := range fields {
		if !ValidField(field) {
			continue
		}
		if name, ok := strings.CutPrefix(field, ScenarioPrefix); ok {
			mergeScenarioField(record, extension, name)
			continue
		}
		if value, present := extension[field]; present {
			if _, exists := record[field]; !exists {
				record[field] = value
			}
		}
	}
}

func scenariosOf(doc map[string]any) []any {
	contract, _ := doc["contract"].(map[string]any)
	scenarios, _ := contract["scenarios"].([]any)
	return scenarios
}

func mergeScenarioField(record, extension map[string]any, name string) {
	byID := map[string]map[string]any{}
	for _, item := range scenariosOf(record) {
		if scenario, ok := item.(map[string]any); ok {
			if id, _ := scenario["id"].(string); id != "" {
				byID[id] = scenario
			}
		}
	}
	for _, item := range scenariosOf(extension) {
		props, _ := item.(map[string]any)
		id, _ := props["id"].(string)
		target := byID[id]
		value, present := props[name]
		if target == nil || !present {
			continue
		}
		if _, exists := target[name]; !exists {
			target[name] = value
		}
	}
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}
