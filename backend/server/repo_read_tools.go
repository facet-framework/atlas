package server

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"github.com/facet-framework/core/registry"
)

// repoReadEntry is one file as the list tool answers it — enough for a rail
// row without the reader parsing the whole file for that.
type repoReadEntry struct {
	// Path is the file's name relative to the declared directory, exactly
	// what hostRepoRead takes back.
	Path   string `json:"path"`
	Number string `json:"number"`
	Slug   string `json:"slug"`
}

// declaredReadDir answers the absolute directory a plugin's own manifest
// names and the extensions it allows there, refusing a directory the
// manifest never declared the same way an undeclared tool is refused — the
// manifest asks, and reading a directory nobody named would be a right the
// plugin granted itself. The extensions are resolved per call from the
// installed manifest, never from a constant: a file with an extension the
// entry does not list is refused exactly like an undeclared directory.
func (s *Server) declaredReadDir(pluginID, rel string) (string, []string, error) {
	broker := s.PluginBroker()
	if broker == nil {
		return "", nil, fmt.Errorf("no plugin directory is configured")
	}
	m, err := broker.Manifest(pluginID)
	if err != nil {
		return "", nil, err
	}
	// Resolve the official readers' configured scopes without mutating the
	// broker's shared manifest.
	if defaultDir := defaultRepoReadDir(pluginID); defaultDir != "" {
		cfg, err := s.selectedConfig()
		if err != nil {
			return "", nil, err
		}
		if pluginID == "adr" {
			m.Reads = []facet.ReadDecl{{Dir: cfg.ADRDirectory()}}
		} else {
			m.Reads = append([]facet.ReadDecl(nil), m.Reads...)
			for i := range m.Reads {
				if m.Reads[i].Dir == defaultDir {
					m.Reads[i].Dir = configuredRepoReadDir(cfg, pluginID)
				}
			}
		}
		// A business rule task calls a DMN decision. The processes reader
		// links that edge only when the decision exists in a model, which
		// it learns by reading the project's DMN files: the host grants its
		// bundled reader that one directory with that one extension. When
		// both kinds share a directory the grant is left out, so the process
		// listing never mixes in decision models.
		if pluginID == "bpmn" && cfg.DMNDirectory() != cfg.BPMNDirectory() {
			// Built through the manifest's own object form, so the entry
			// carries its extension and never the plain form's Markdown.
			var decisions facet.ReadDecl
			entry, _ := json.Marshal(map[string]any{"dir": cfg.DMNDirectory(), "ext": []string{".dmn"}})
			if err := json.Unmarshal(entry, &decisions); err != nil {
				return "", nil, err
			}
			m.Reads = append(m.Reads, decisions)
		}
	}
	exts, err := facet.ReadExtsFor(m.Reads, rel)
	if err != nil {
		return "", nil, fmt.Errorf("plugin %q: %w", pluginID, err)
	}
	if len(exts) == 0 {
		return "", nil, fmt.Errorf("plugin %q does not declare %q under \"reads\"", pluginID, rel)
	}
	// Checked on every call, not only by the schema at install: a bundled
	// manifest never passes the schema, and an installed one is a file on
	// disk that can change after it did.
	dir, err := facet.ResolveReadDir(s.Registry.Root, rel)
	if err != nil {
		return "", nil, err
	}
	return dir, exts, nil
}

func defaultRepoReadDir(pluginID string) string {
	switch pluginID {
	case "adr":
		return "docs/adr"
	case "bpmn":
		return "docs/bpmn"
	case "dmn":
		return "rules"
	}
	return ""
}

// @facet: customization/documents/dmn-analysis
// @facet-role: config

func configuredRepoReadDir(cfg *facet.Config, pluginID string) string {
	switch pluginID {
	case "adr":
		return cfg.ADRDirectory()
	case "bpmn":
		return cfg.BPMNDirectory()
	case "dmn":
		return cfg.DMNDirectory()
	}
	return ""
}

// resolveRepoReadDir answers the directory a list or read call means: the
// one it names, else the configured directory of the model kind it names
// ("bpmn" or "dmn"), else the plugin's own configured directory. Whether the
// plugin may read there is declaredReadDir's answer, not this one's.
func (s *Server) resolveRepoReadDir(pluginID, dir, kind string) (string, error) {
	if dir != "" {
		return dir, nil
	}
	if kind != "" {
		if kind != "bpmn" && kind != "dmn" {
			return "", fmt.Errorf("unknown model kind %q", kind)
		}
		pluginID = kind
	}
	if defaultRepoReadDir(pluginID) == "" {
		return "", nil
	}
	cfg, err := s.selectedConfig()
	if err != nil {
		return "", err
	}
	return configuredRepoReadDir(cfg, pluginID), nil
}

// hostRepoList answers the list of files, of the extensions the manifest declares, under one of a plugin's
// declared read directories — the raw filenames, unparsed. The plugin's own
// model builder reads each one's headers; this tool only says which files
// exist, the way repo.state answers what the host measured rather than what
// a page has computed from it.
func (s *Server) hostRepoList(pluginID string, args json.RawMessage) (any, error) {
	var req struct {
		Dir  string `json:"dir"`
		Kind string `json:"kind"`
	}
	if err := decodeArgs(args, &req); err != nil {
		return nil, err
	}
	rel, err := s.resolveRepoReadDir(pluginID, req.Dir, req.Kind)
	if err != nil {
		return nil, err
	}
	dir, exts, err := s.declaredReadDir(pluginID, rel)
	if err != nil {
		return nil, err
	}
	names, err := facet.ListRepoFilesExts(dir, exts)
	if err != nil {
		return nil, err
	}
	entries := make([]repoReadEntry, 0, len(names))
	for _, name := range names {
		number, slug := splitRepoReadName(name)
		entries = append(entries, repoReadEntry{Path: name, Number: number, Slug: slug})
	}
	result := map[string]any{"dir": rel, "files": entries}
	maintenance, err := s.modelMaintenance(pluginID, rel)
	if err != nil {
		return nil, err
	}
	if maintenance != nil {
		result["maintenance"] = maintenance
	}
	return result, nil
}

// modelMaintenance is where the models of a model plugin's configured
// directory are maintained, as the project's configuration declares it for
// that kind. Nil when the plugin reads no model kind, when the listing is not
// of the configured directory, or when the project declares no section for
// the kind: an undeclared section makes no claim, so none is answered.
//
// @facet: customization/documents/processes
// @facet-role: related
// @facet: customization/documents/dmn-analysis
// @facet-role: related
func (s *Server) modelMaintenance(pluginID, rel string) (*maintenanceInfo, error) {
	if pluginID != "bpmn" && pluginID != "dmn" {
		return nil, nil
	}
	cfg, err := s.selectedConfig()
	if err != nil {
		return nil, err
	}
	if rel != configuredRepoReadDir(cfg, pluginID) {
		return nil, nil
	}
	section := cfg.BPMN
	if pluginID == "dmn" {
		section = cfg.DMN
	}
	if section == nil {
		return nil, nil
	}
	return &maintenanceInfo{MaintainedBy: section.MaintainedBy, Tool: section.Tool, URL: section.URL}, nil
}

// maintenanceInfo is the answer modelMaintenance gives: the configuration's
// own three fields, defaults applied by Core.
type maintenanceInfo struct {
	MaintainedBy string `json:"maintained_by"`
	Tool         string `json:"tool,omitempty"`
	URL          string `json:"url,omitempty"`
}

// @facet: customization/execution/repo-read-tool
// @facet-role: primary
// hostRepoRead returns the file named by hostRepoList under the same declared
// directory. The body field carries the file as JSON text. For
// invalid UTF-8, body_base64 carries the original bytes and encoding is "base64".
func (s *Server) hostRepoRead(pluginID string, args json.RawMessage) (any, error) {
	var req struct {
		Dir  string `json:"dir"`
		Kind string `json:"kind"`
		Path string `json:"path"`
	}
	if err := decodeArgs(args, &req); err != nil {
		return nil, err
	}
	rel, err := s.resolveRepoReadDir(pluginID, req.Dir, req.Kind)
	if err != nil {
		return nil, err
	}
	dir, exts, err := s.declaredReadDir(pluginID, rel)
	if err != nil {
		return nil, err
	}
	body, err := facet.ReadRepoFileExts(dir, req.Path, exts)
	if err != nil {
		return nil, err
	}
	result := map[string]any{"path": req.Path, "body": body}
	if !utf8.ValidString(body) {
		result["body_base64"] = base64.StdEncoding.EncodeToString([]byte(body))
		result["encoding"] = "base64"
	}
	return result, nil
}

// splitRepoReadName pulls the leading number off a filename, the way
// "0001-offline-first-storage.md" names itself. A name that does not start
// with digits answers an empty number and the whole stem as the slug — seen,
// not hidden: a file that does not follow the convention still gets listed
// and read, only without a number to sort or show.
func splitRepoReadName(name string) (number, slug string) {
	stem := strings.TrimSuffix(name, filepath.Ext(name))
	i := 0
	for i < len(stem) && stem[i] >= '0' && stem[i] <= '9' {
		i++
	}
	if i == 0 {
		return "", stem
	}
	number = stem[:i]
	slug = stem[i:]
	if len(slug) > 0 && slug[0] == '-' {
		slug = slug[1:]
	}
	return number, slug
}
