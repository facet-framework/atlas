package server

import (
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	facet "github.com/facet-framework/core/registry"
	"github.com/goccy/go-yaml"
)

type reviewObject = map[string]any

type reviewRecord struct {
	Path string       `json:"path"`
	Data reviewObject `json:"record"`
	raw  string
	// file is the record's absolute path, which staged changes are made to.
	file     string
	glossary facet.Glossary
}

type reviewCatalogue struct {
	domains      map[string]reviewObject
	capabilities map[string]reviewObject
	records      map[string]reviewRecord
	glossary     map[string]facet.GlossaryTerm
}

type reviewCatalogueCache struct {
	mu        sync.Mutex
	catalogue *reviewCatalogue
	err       error
	expires   time.Time
}

func (s *Server) reviewCatalogue() (*reviewCatalogue, error) {
	cache := &s.reviewCatalogueCache
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if time.Now().Before(cache.expires) {
		return cache.catalogue, cache.err
	}
	cache.catalogue, cache.err = s.buildReviewCatalogue()
	cache.expires = time.Now().Add(2 * time.Second)
	return cache.catalogue, cache.err
}

func (s *Server) buildReviewCatalogue() (*reviewCatalogue, error) {
	out := &reviewCatalogue{map[string]reviewObject{}, map[string]reviewObject{}, map[string]reviewRecord{}, map[string]facet.GlossaryTerm{}}
	products := s.Products
	if len(products) == 0 {
		products = []facet.ProductRegistry{{Registry: s.Registry}}
	}
	for _, product := range products {
		corpus, err := readReviewCorpus(product.Registry)
		if err != nil {
			return nil, err
		}
		if err := out.add(corpus, product.Product, product.Registry.Root); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// readReviewCorpus reads the registry documents needed for review without
// walking the source tree or scanning anchors.
func readReviewCorpus(reg facet.Registry) (*ReaderCorpus, error) {
	if err := reg.ValidateSourceView(); err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(reg.Root)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	corpus := &Corpus{Records: make(map[string]string)}
	for _, path := range []struct {
		name string
		out  *string
	}{{reg.TaxonomyPath(), &corpus.Taxonomy}, {reg.GlossaryPath(), &corpus.Glossary}} {
		data, err := root.ReadFile(reg.Rel(path.name))
		if err != nil && !os.IsNotExist(err) {
			return nil, err
		}
		*path.out = string(data)
	}
	for _, category := range facet.Categories {
		dir := reg.Rel(reg.CategoryDir(category))
		err := fs.WalkDir(root.FS(), dir, func(path string, entry fs.DirEntry, err error) error {
			if path == dir && os.IsNotExist(err) {
				return nil
			}
			if err != nil {
				return err
			}
			if !entry.Type().IsRegular() || filepath.Ext(path) != ".yaml" {
				return nil
			}
			data, err := root.ReadFile(path)
			if err != nil {
				return err
			}
			corpus.Records[path] = string(data)
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	// An extension file is not a record of its own: its configured fields
	// belong to the record it extends.
	facetrc, err := root.ReadFile(facet.ConfigName)
	if err != nil && !os.IsNotExist(err) {
		return nil, err
	}
	config, _ := readExtensionConfig(string(facetrc), reg.Name)
	extensions, _ := splitRecordExtensions(corpus.Records, config)
	return &ReaderCorpus{Corpus: corpus, RecordExtensions: extensions, Config: config}, nil
}

func (c *reviewCatalogue) add(corpus *ReaderCorpus, product, root string) error {
	var glossary facet.Glossary
	if corpus.Glossary != "" {
		if err := yaml.Unmarshal([]byte(corpus.Glossary), &glossary); err != nil {
			return fmt.Errorf("glossary: %w", err)
		}
	}
	for _, entry := range glossary.Terms {
		id := entry.Term
		if product != "" {
			id = product + "/" + id
		}
		c.glossary[id] = entry
	}

	var taxonomy struct {
		Domains map[string]reviewObject `yaml:"domains"`
	}
	if corpus.Taxonomy != "" {
		if err := yaml.Unmarshal([]byte(corpus.Taxonomy), &taxonomy); err != nil {
			return fmt.Errorf("taxonomy: %w", err)
		}
	}
	for id, domain := range taxonomy.Domains {
		capabilities, _ := domain["capabilities"].(map[string]any)
		delete(domain, "capabilities")
		if _, exists := c.domains[id]; !exists {
			c.domains[id] = domain
		}
		for name, capability := range capabilities {
			details, _ := capability.(map[string]any)
			key := id + "/" + name
			if _, exists := c.capabilities[key]; !exists {
				c.capabilities[key] = details
			}
		}
	}
	// A record's extensions are searched with its text.
	extensions := corpus.RecordExtensions
	for path, raw := range corpus.Records {
		var record reviewObject
		if err := yaml.Unmarshal([]byte(raw), &record); err != nil {
			return fmt.Errorf("record %s: %w", path, err)
		}
		for _, suffix := range slices.Sorted(maps.Keys(extensions[path])) {
			text := extensions[path][suffix]
			var extension reviewObject
			if err := yaml.Unmarshal([]byte(text), &extension); err != nil {
				return fmt.Errorf("record extension %s: %w", path, err)
			}
			mergeExtensionDoc(record, extension, corpus.Config[suffix])
			raw += "\n" + text
		}
		id, _ := record["id"].(string)
		if id == "" {
			return fmt.Errorf("record %s has no ID", path)
		}
		if _, exists := c.records[id]; exists {
			return fmt.Errorf("duplicate record ID %q", id)
		}
		file := filepath.Join(root, filepath.FromSlash(path))
		if product != "" {
			path = product + "/" + path
		}
		c.records[id] = reviewRecord{Path: path, Data: record, raw: raw, file: file, glossary: glossary}
	}
	return nil
}

func (r reviewRecord) scenarios() []reviewObject {
	contract, _ := r.Data["contract"].(map[string]any)
	raw, _ := contract["scenarios"].([]any)
	out := make([]reviewObject, 0, len(raw))
	for _, item := range raw {
		if scenario, ok := item.(map[string]any); ok {
			out = append(out, scenario)
		}
	}
	return out
}

var scenarioParameter = regexp.MustCompile(`<([^<>\r\n]+)>`)

func (r reviewRecord) scenarioDetails() []reviewObject {
	out := r.scenarios()
	terms := r.glossary.TermSet()
	for i, scenario := range out {
		details := maps.Clone(scenario)
		statement, _ := scenario["statement"].(string)
		parameters := map[string]bool{}
		for _, match := range scenarioParameter.FindAllStringSubmatch(statement, -1) {
			parameters[match[1]] = true
		}
		details["parameters"] = slices.Sorted(maps.Keys(parameters))
		examples, _ := yaml.Marshal(scenario["examples"])
		matches := facet.FindTerms(statement+"\n"+string(examples), terms)
		definitions := map[string]facet.GlossaryTerm{}
		for _, entry := range r.glossary.Terms {
			for _, match := range matches {
				if match.Term == entry.Term {
					definitions[entry.Term] = entry
				}
			}
		}
		details["glossary"] = definitions
		out[i] = details
	}
	return out
}

func containsReviewText(value, query string) bool {
	return strings.Contains(strings.ToLower(value), strings.ToLower(strings.TrimSpace(query)))
}
