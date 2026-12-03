package server

import (
	"path/filepath"
	"testing"

	facet "github.com/facet-framework/core/registry"
)

func TestWorkspaceCorpusIncludesProducts(t *testing.T) {
	first := registryProject(t)
	second := t.TempDir()
	const other = "editor/navigation/jump"
	mustWriteCorpus(t, filepath.Join(second, "docs/facets/features", other+".yaml"), "id: "+other+"\nlifecycle: planned\n")
	corpus, err := buildWorkspace(t.TempDir(), []facet.ProductRegistry{{Product: "one", Registry: first}, {Product: "two", Registry: facet.Open(second)}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(corpus.Records) != 2 || corpus.Records["two/docs/facets/features/"+other+".yaml"] == "" {
		t.Fatalf("%v", corpus.Records)
	}
	anchors := corpus.Scan.Anchors["logistics/booking/release"]
	if len(anchors) != 1 || anchors[0].Path != "one/src/release.ts" {
		t.Fatalf("%v", anchors)
	}
}
