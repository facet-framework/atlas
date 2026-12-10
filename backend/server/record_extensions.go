// @facet: workspace/hosting/registry-reader
// @facet-role: primary
package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/facet-framework/atlas/backend/recordext"
)

// RecordExtensions maps a main record's corpus path to its extension
// documents, keyed by suffix and kept verbatim. An extension of the record in
// `<stem>.yaml` is the file `<stem>.<suffix>.yaml` beside it; which suffixes
// exist and which fields each carries is declared under `extensions` in
// `.facetrc.yaml`.
type RecordExtensions map[string]map[string]string

// ExtensionConfig is the effective `extensions` section for one registry:
// suffix → the field paths that live in that extension (see recordext).
type ExtensionConfig = recordext.Config

// ExtensionError names a file that is neither a record nor a declared
// extension, or a malformed `extensions` entry in .facetrc.yaml.
type ExtensionError = recordext.Problem

// ReaderCorpus is the corpus the reader receives: Core's corpus plus the
// record extensions under "recordExtensions" and the files that are neither
// records nor extensions under "recordExtensionErrors".
//
// The pinned Core builds its corpus without knowing about extensions, so an
// extension file arrives in Records like a record of its own. Build moves it
// out again. A Core that already separates them leaves no dotted file in
// Records, its own "recordExtensions" passes through, and nothing is added.
type ReaderCorpus struct {
	*Corpus
	RecordExtensions RecordExtensions
	ExtensionErrors  []ExtensionError
	// Config is the effective extension configuration the split followed.
	Config ExtensionConfig
}

// MarshalJSON writes the corpus as Core serialises it and adds
// "recordExtensions" and "recordExtensionErrors" when there are any.
func (c ReaderCorpus) MarshalJSON() ([]byte, error) {
	if c.Corpus == nil {
		return nil, errors.New("reader corpus: no corpus")
	}
	data, err := json.Marshal(c.Corpus)
	if err != nil {
		return nil, err
	}
	return spliceExtensions(data, c.RecordExtensions, c.ExtensionErrors)
}

func spliceExtensions(data []byte, extensions RecordExtensions, problems []ExtensionError) ([]byte, error) {
	var err error
	if len(extensions) > 0 {
		if data, err = spliceJSONField(data, "recordExtensions", extensions); err != nil {
			return nil, err
		}
	}
	if len(problems) > 0 {
		if data, err = spliceJSONField(data, "recordExtensionErrors", problems); err != nil {
			return nil, err
		}
	}
	return data, nil
}

// readExtensionConfig reads the effective `extensions` of one registry from
// the text of `.facetrc.yaml` (see recordext.ReadConfig). A malformed entry is
// reported and left out instead of failing the corpus.
func readExtensionConfig(facetrc, registry string) (ExtensionConfig, []ExtensionError) {
	return recordext.ReadConfig(facetrc, registry)
}

// splitRecordExtensions removes every dotted file from records and returns the
// declared extensions under their main record's path (see recordext.Split).
func splitRecordExtensions(records map[string]string, config ExtensionConfig) (RecordExtensions, []ExtensionError) {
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

// spliceJSONField appends one field to a serialised JSON object. The object
// has to have at least one member already: "{}" would need no separating comma.
func spliceJSONField(data []byte, key string, value any) ([]byte, error) {
	field, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	data = bytes.TrimSpace(data)
	if len(data) < 2 || data[0] != '{' || data[len(data)-1] != '}' || len(bytes.TrimSpace(data[1:len(data)-1])) == 0 {
		return nil, fmt.Errorf("corpus: not an object with fields: %.40s", data)
	}
	name, err := json.Marshal(key)
	if err != nil {
		return nil, err
	}
	var b bytes.Buffer
	b.Write(data[:len(data)-1])
	b.WriteByte(',')
	b.Write(name)
	b.WriteByte(':')
	b.Write(field)
	b.WriteByte('}')
	return b.Bytes(), nil
}

// mergeExtensionDoc copies the fields the configuration assigns to one
// extension into a parsed record (see recordext.Merge).
func mergeExtensionDoc(record, extension map[string]any, fields []string) {
	recordext.Merge(record, extension, fields)
}
