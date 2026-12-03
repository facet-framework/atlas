// @facet: registry/catalogue/contents-catalogue
// @facet-role: related
package server

import (
	"fmt"
	"path"
	"sort"

	facet "github.com/facet-framework/core/registry"
	"github.com/goccy/go-yaml"
)

func buildWorkspace(root string, products []facet.ProductRegistry, report Report) (*Corpus, error) {
	combined := &Corpus{Facetrc: "schema_version: '0.1'\n", Records: map[string]string{}, Scan: Scan{Root: root, Anchors: map[string][]Anchor{}, LastChanged: map[string]string{}, Drift: []facet.Drift{}, ReferenceChanges: []facet.ReferenceChange{}, AnchoredFiles: []ScannedFile{}, UnanchoredFiles: []ScannedFile{}, OrphanAnchors: []Orphan{}}}
	owners := map[string]string{}
	var paths []string
	domains := map[string]map[string]any{}
	for _, p := range products {
		member, err := Build(p.Registry, report)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", p.Product, err)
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
		mergeWorkspaceScan(&combined.Scan, member.Scan, p.Product)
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
	return combined, nil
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
