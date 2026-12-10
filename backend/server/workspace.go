// @facet: registry/catalogue/contents-catalogue
// @facet-role: related
package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"sort"

	facet "github.com/facet-framework/core/registry"
	"github.com/goccy/go-yaml"
)

// WorkspaceCorpus is the corpus of a combined workspace: every product's
// records in one corpus, and which product each record belongs to.
type WorkspaceCorpus struct {
	*Corpus
	// RecordExtensions carries every product's extensions under the main
	// record's prefixed path, as Records does.
	RecordExtensions RecordExtensions
	ExtensionErrors  []ExtensionError
	Workspace        Workspace
}

// Workspace names the products a combined corpus holds. The merged .facetrc
// declares no registries, so a reference's prefix can only be checked against
// this list.
type Workspace struct {
	Products []WorkspaceProduct `json:"products"`
}

// WorkspaceProduct is one member of a combined workspace: its product name
// from the workspace configuration, the local registry name its own source
// uses as a reference prefix ("" for a single registry) and the ids of the
// records it declares, sorted.
type WorkspaceProduct struct {
	Name     string   `json:"name"`
	Registry string   `json:"registry"`
	Records  []string `json:"records"`
	// Extensions is the product's effective `extensions` configuration. The
	// merged .facetrc of a workspace declares none, so the reader takes each
	// product's from here.
	Extensions ExtensionConfig `json:"extensions,omitempty"`
}

// MarshalJSON writes the corpus as Core serialises it, then the record
// extensions under "recordExtensions" when there are any, then the workspace
// under the key "workspace". The corpus's own MarshalJSON would otherwise be
// promoted and drop the field. Without a corpus there is nothing to describe,
// so it is an error rather than a workspace beside no records.
func (w WorkspaceCorpus) MarshalJSON() ([]byte, error) {
	if w.Corpus == nil {
		return nil, errors.New("workspace corpus: no corpus")
	}
	data, err := json.Marshal(w.Corpus)
	if err != nil {
		return nil, err
	}
	// An empty workspace lists no products, not an unknown list.
	if w.Workspace.Products == nil {
		w.Workspace.Products = []WorkspaceProduct{}
	}
	if data, err = spliceExtensions(data, w.RecordExtensions, w.ExtensionErrors); err != nil {
		return nil, fmt.Errorf("workspace corpus: %w", err)
	}
	data, err = spliceJSONField(data, "workspace", w.Workspace)
	if err != nil {
		return nil, fmt.Errorf("workspace corpus: %w", err)
	}
	return data, nil
}

func buildWorkspace(root string, products []facet.ProductRegistry, report Report) (*WorkspaceCorpus, error) {
	members := make([]WorkspaceProduct, 0, len(products))
	combined := &Corpus{Facetrc: "schema_version: '0.1'\n", Records: map[string]string{}, Scan: Scan{Root: root, Anchors: map[string][]Anchor{}, LastChanged: map[string]string{}, Drift: []facet.Drift{}, ReferenceChanges: []facet.ReferenceChange{}, AnchoredFiles: []ScannedFile{}, UnanchoredFiles: []ScannedFile{}, OrphanAnchors: []Orphan{}}}
	owners := map[string]string{}
	extensions := RecordExtensions{}
	var problems []ExtensionError
	var paths []string
	domains := map[string]map[string]any{}
	for _, p := range products {
		member, err := Build(p.Registry, report)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", p.Product, err)
		}
		product := WorkspaceProduct{Name: p.Product, Registry: p.Registry.Name, Records: []string{}}
		if len(member.Config) > 0 {
			product.Extensions = member.Config
		}
		for _, problem := range member.ExtensionErrors {
			problem.Path = path.Join(p.Product, problem.Path)
			problems = append(problems, problem)
		}
		for file, raw := range member.Records {
			var header struct {
				ID string `yaml:"id"`
			}
			if yaml.Unmarshal([]byte(raw), &header) == nil && header.ID != "" {
				if owner, exists := owners[header.ID]; exists {
					return nil, fmt.Errorf("record %s is declared by %s and %s", header.ID, owner, p.Product)
				}
				owners[header.ID] = p.Product
				product.Records = append(product.Records, header.ID)
			}
			name := path.Join(p.Product, file)
			combined.Records[name] = raw
			paths = append(paths, name)
		}
		var taxonomy struct {
			Domains map[string]map[string]any `yaml:"domains"`
		}
		if err := yaml.Unmarshal([]byte(member.Taxonomy), &taxonomy); err != nil {
			return nil, fmt.Errorf("%s taxonomy: %w", p.Product, err)
		}
		for name, domain := range taxonomy.Domains {
			if current, exists := domains[name]; exists {
				capabilities, _ := current["capabilities"].(map[string]any)
				if capabilities == nil {
					capabilities = map[string]any{}
					current["capabilities"] = capabilities
				}
				incoming, _ := domain["capabilities"].(map[string]any)
				for k, v := range incoming {
					if _, exists := capabilities[k]; !exists {
						capabilities[k] = v
					}
				}
			} else {
				domains[name] = domain
			}
		}
		for main, suffixes := range member.RecordExtensions {
			extensions[path.Join(p.Product, main)] = suffixes
		}
		mergeWorkspaceScan(&combined.Scan, member.Scan, p.Product)
		sort.Strings(product.Records)
		members = append(members, product)
	}
	sort.Strings(paths)
	index, err := yaml.Marshal(map[string]any{"records": paths})
	if err != nil {
		return nil, err
	}
	combined.Index = string(index)
	taxonomy, err := yaml.Marshal(map[string]any{"schema_version": "0.1", "domains": domains})
	if err != nil {
		return nil, err
	}
	if len(domains) > 0 {
		combined.Taxonomy = string(taxonomy)
	}
	return &WorkspaceCorpus{Corpus: combined, RecordExtensions: extensions, ExtensionErrors: problems, Workspace: Workspace{Products: members}}, nil
}

func mergeWorkspaceScan(out *Scan, member Scan, product string) {
	out.ScannedAt = member.ScannedAt
	for _, drift := range member.Drift {
		drift.Path = path.Join(product, drift.Path)
		drift.Registry = product
		out.Drift = append(out.Drift, drift)
	}
	for _, change := range member.ReferenceChanges {
		change.Path = path.Join(product, change.Path)
		if change.NewPath != "" {
			change.NewPath = path.Join(product, change.NewPath)
		}
		change.Registry = product
		out.ReferenceChanges = append(out.ReferenceChanges, change)
	}
	out.TotalLoc += member.TotalLoc
	out.Files += member.Files
	for _, f := range member.AnchoredFiles {
		f.Path = path.Join(product, f.Path)
		out.AnchoredFiles = append(out.AnchoredFiles, f)
	}
	for _, f := range member.UnanchoredFiles {
		f.Path = path.Join(product, f.Path)
		out.UnanchoredFiles = append(out.UnanchoredFiles, f)
	}
	for id, anchors := range member.Anchors {
		for _, a := range anchors {
			a.Path = path.Join(product, a.Path)
			out.Anchors[id] = append(out.Anchors[id], a)
		}
	}
	for _, a := range member.OrphanAnchors {
		a.Path = path.Join(product, a.Path)
		out.OrphanAnchors = append(out.OrphanAnchors, a)
	}
	for file, date := range member.LastChanged {
		out.LastChanged[path.Join(product, file)] = date
	}
}
