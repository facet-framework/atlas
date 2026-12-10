package models

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"path"
	"slices"
	"strings"

	"github.com/facet-framework/atlas/plugins/bpmn/sidecar/diagram"
	"github.com/facet-framework/atlas/plugins/dmn/sidecar/engine"
)

const manifestFile = "manifest.json"

type manifestEntry struct {
	Source       string `json:"source"`
	SourceSHA256 string `json:"source_sha256"`
}

type manifest struct {
	Outputs   map[string]manifestEntry `json:"outputs"`
	Renderers map[string]string        `json:"renderers"`
}

func (s exportSet) manifests(output *os.Root) (previous, next manifest, err error) {
	raw, err := readOutput(output, manifestFile)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return previous, next, err
	}
	var parsed manifest
	if json.Unmarshal(raw, &parsed) == nil {
		previous.Outputs = parsed.Outputs
	}
	next = manifest{
		Outputs:   make(map[string]manifestEntry, len(s.files)),
		Renderers: map[string]string{"bpmn": diagram.SVGVersion, "dmn": engine.SVGVersion},
	}
	for name, file := range s.files {
		next.Outputs[name] = file.entry
	}
	for name, entry := range previous.Outputs {
		// Retain the prior export of a failed source until it can be read again.
		if _, replaced := next.Outputs[name]; !replaced && managed(name, entry) && s.failed[entry.Source] {
			next.Outputs[name] = entry
		}
	}
	return previous, next, nil
}

func managed(name string, entry manifestEntry) bool {
	ext := strings.ToLower(path.Ext(entry.Source))
	return (ext == ".dmn" || ext == ".bpmn") && fs.ValidPath(entry.Source) &&
		fs.ValidPath(name) && path.Dir(name) == exportDir(entry.Source) &&
		strings.HasSuffix(name, ".svg") && validID(strings.TrimSuffix(path.Base(name), ".svg")) &&
		!strings.ContainsAny(name, "\\:\x00")
}

func (s exportSet) check(output *os.Root, dst, fix string, diagnostics io.Writer) error {
	previous, next, err := s.manifests(output)
	if err != nil {
		return err
	}
	reasons := make(map[string]string)
	compare := func(name string, want []byte, sourceChanged bool) error {
		have, err := readOutput(output, name)
		switch {
		case errors.Is(err, fs.ErrNotExist):
			reasons[name] = "missing"
		case err != nil:
			return err
		case !bytes.Equal(have, want) || sourceChanged:
			reasons[name] = "stale"
		}
		return nil
	}
	for _, name := range slices.Sorted(maps.Keys(s.files)) {
		file := s.files[name]
		old, known := previous.Outputs[name]
		if err := compare(name, file.data, known && old != file.entry); err != nil {
			return err
		}
	}
	for _, name := range orphans(previous, next) {
		if output == nil {
			break
		}
		if _, err := output.Lstat(name); errors.Is(err, fs.ErrNotExist) {
			continue
		} else if err != nil {
			return err
		}
		entry := previous.Outputs[name]
		reasons[name] = "orphaned (source removed or no longer configured)"
		if s.sources[entry.Source] {
			reasons[name] = "orphaned (element removed)"
		}
	}
	if err := compare(manifestFile, manifestBytes(next), false); err != nil {
		return err
	}
	for _, name := range slices.Sorted(maps.Keys(reasons)) {
		fmt.Fprintf(diagnostics, "%s: %s. Run %s\n", path.Join(dst, name), reasons[name], fix)
	}
	if len(reasons) != 0 || len(s.failed) != 0 {
		return reportedFailure{}
	}
	return nil
}

func (s exportSet) write(output *os.Root) error {
	previous, next, err := s.manifests(output)
	if err != nil {
		return err
	}
	for _, name := range orphans(previous, next) {
		info, err := output.Lstat(name)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("cannot remove orphaned output %q: expected a regular file", name)
		}
		if err := output.Remove(name); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	for _, name := range slices.Sorted(maps.Keys(s.files)) {
		if err := writeOutput(output, name, s.files[name].data); err != nil {
			return err
		}
	}
	return writeOutput(output, manifestFile, manifestBytes(next))
}

func orphans(previous, next manifest) []string {
	var obsolete []string
	for name, entry := range previous.Outputs {
		if _, keep := next.Outputs[name]; !keep && managed(name, entry) {
			obsolete = append(obsolete, name)
		}
	}
	slices.Sort(obsolete)
	return obsolete
}

func manifestBytes(m manifest) []byte {
	// The manifest is composed solely of maps and strings. JSON sorts map keys.
	content, _ := json.MarshalIndent(m, "", "  ")
	return append(content, '\n')
}

func readOutput(output *os.Root, name string) ([]byte, error) {
	if output == nil {
		return nil, fs.ErrNotExist
	}
	info, err := output.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("cannot read output %q: expected a regular file", name)
	}
	return output.ReadFile(name)
}

func writeOutput(output *os.Root, name string, data []byte) error {
	current, err := readOutput(output, name)
	if err == nil && bytes.Equal(current, data) {
		return nil
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	dir := path.Dir(name)
	if err := output.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	temp := path.Join(dir, ".facet-model-"+rand.Text())
	f, err := output.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	defer output.Remove(temp)
	_, writeErr := f.Write(data)
	if err := errors.Join(writeErr, f.Close()); err != nil {
		return err
	}
	return output.Rename(temp, name)
}
