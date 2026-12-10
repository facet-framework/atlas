package models

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/facet-framework/atlas/plugins/bpmn/sidecar/diagram"
	"github.com/facet-framework/atlas/plugins/dmn/sidecar/engine"
)

type svg struct {
	id  string
	xml string
}

type exportFile struct {
	entry manifestEntry
	data  []byte
}

type exportSet struct {
	files   map[string]exportFile
	sources map[string]bool
	failed  map[string]bool
}

func renderSources(root *os.Root, sources []source, diagnostics io.Writer) exportSet {
	result := exportSet{
		files:   make(map[string]exportFile),
		sources: make(map[string]bool),
		failed:  make(map[string]bool),
	}
	paths := make(map[string]string)
	for _, src := range sources {
		result.sources[src.path] = true
		if !fs.ValidPath(exportDir(src.path)) || strings.ContainsAny(src.path, "\\:\x00") {
			result.report(src.path, errors.New("the model path cannot be mirrored in the output"), diagnostics)
			continue
		}
		raw, err := root.ReadFile(src.path)
		if err != nil {
			result.report(src.path, err, diagnostics)
			continue
		}
		drawings, err := renderModel(src.path, raw)
		if err != nil {
			result.report(src.path, err, diagnostics)
		}
		entry := manifestEntry{Source: src.path, SourceSHA256: fmt.Sprintf("%x", sha256.Sum256(raw))}
		for _, drawing := range drawings {
			if !validID(drawing.id) {
				result.report(src.path, fmt.Errorf("invalid SVG filename for element ID %q", drawing.id), diagnostics)
				continue
			}
			name := path.Join(exportDir(src.path), drawing.id+".svg")
			key := strings.ToLower(name)
			if prior, exists := paths[key]; exists {
				previous := result.files[prior]
				result.report(src.path, fmt.Errorf("output %q also belongs to %s", name, previous.entry.Source), diagnostics)
				continue
			}
			paths[key] = name
			result.files[name] = exportFile{entry, []byte(drawing.xml)}
		}
	}
	return result
}

func (s exportSet) report(name string, err error, diagnostics io.Writer) {
	// Joined renderer diagnostics get their own source prefix on every line.
	for _, message := range strings.Split(err.Error(), "\n") {
		fmt.Fprintf(diagnostics, "%s: %s\n", name, message)
	}
	s.failed[name] = true
}

func renderModel(name string, raw []byte) ([]svg, error) {
	if strings.EqualFold(path.Ext(name), ".bpmn") {
		doc, err := diagram.Parse(raw)
		if err != nil {
			return nil, err
		}
		drawings, err := diagram.RenderDocumentSVG(doc)
		var out []svg
		for _, drawing := range drawings {
			out = append(out, svg{drawing.ID, drawing.SVG})
		}
		return out, err
	}
	model, err := engine.Parse(string(raw))
	if err != nil {
		return nil, err
	}
	var out []svg
	var failures []error
	for _, decision := range model.Decisions {
		if decision.Table == nil {
			continue
		}
		data, err := engine.RenderSVG(decision)
		if err != nil {
			failures = append(failures, err)
			continue
		}
		out = append(out, svg{decision.ID, data})
	}
	return out, errors.Join(failures...)
}

func exportDir(source string) string {
	return strings.TrimSuffix(source, path.Ext(source))
}

func validID(id string) bool {
	return id != "" && id != "." && id != ".." && !strings.ContainsAny(id, "/\\:<>|\"?*\x00") && filepath.IsLocal(id+".svg")
}
