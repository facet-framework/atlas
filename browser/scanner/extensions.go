//go:build facet_browser

// Record extensions in the browser scanner: the pinned Core reads a
// dotted file `<stem>.<suffix>.yaml` as a record of its own. The scanner
// moves it out of the records: a suffix .facetrc.yaml declares makes it an
// extension under "recordExtensions", any other is reported, as the local
// reader does (backend/server/record_extensions.go).
// @facet: workspace/hosting/registry-reader
// @facet-role: related

package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"github.com/facet-framework/atlas/backend/recordext"
	"github.com/goccy/go-yaml"
)

type extensionError = recordext.Problem

// extensionConfig reads the registry's effective `extensions` from the text
// of .facetrc.yaml, as the local reader does (see recordext.ReadConfig).
func extensionConfig(facetrc, registry string) (recordext.Config, []extensionError) {
	return recordext.ReadConfig(facetrc, registry)
}

// splitExtensions removes every dotted file from records and returns the
// declared extensions under their main record's path (see recordext.Split).
func splitExtensions(records map[string]string, config recordext.Config) (map[string]map[string]string, []extensionError) {
	return recordext.Split(records, config)
}

// recordIndex writes the record list in the form Core's corpus index uses.
func recordIndex(records map[string]string) string {
	paths := make([]string, 0, len(records))
	for p := range records {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	var b strings.Builder
	b.WriteString("records:\n")
	for _, p := range paths {
		fmt.Fprintf(&b, "  - %s\n", p)
	}
	return b.String()
}

// withExtensions appends "recordExtensions" and "recordExtensionErrors" to a
// serialised corpus object when there are any.
func withExtensions(data []byte, extensions map[string]map[string]string, problems []extensionError) ([]byte, error) {
	var err error
	if len(extensions) > 0 {
		if data, err = appendField(data, "recordExtensions", extensions); err != nil {
			return nil, err
		}
	}
	if len(problems) > 0 {
		if data, err = appendField(data, "recordExtensionErrors", problems); err != nil {
			return nil, err
		}
	}
	return data, nil
}

func appendField(data []byte, key string, value any) ([]byte, error) {
	field, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	data = bytes.TrimSpace(data)
	if len(data) < 2 || data[len(data)-1] != '}' {
		return nil, fmt.Errorf("corpus is not an object")
	}
	var b bytes.Buffer
	b.Write(data[:len(data)-1])
	b.WriteString(`,"` + key + `":`)
	b.Write(field)
	b.WriteByte('}')
	return b.Bytes(), nil
}

// recordIDs names the id of every main record. It reads the corpus text
// rather than loading the registry: Core's loader also reads each declared
// extension and fails on one that is not valid YAML, while the reader reports
// such a file beside its record and the snapshot goes on.
func recordIDs(records map[string]string) map[string]bool {
	known := map[string]bool{}
	for _, raw := range records {
		var head struct {
			ID string `yaml:"id"`
		}
		if yaml.Unmarshal([]byte(raw), &head) == nil && head.ID != "" {
			known[head.ID] = true
		}
	}
	return known
}
