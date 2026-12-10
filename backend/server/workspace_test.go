package server

import (
	"encoding/json"
	"io"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"testing/fstest"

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

// workspaceProducts builds a workspace of two products: "one" with a single
// registry and "two" whose own source calls its registry "billing".
func workspaceProducts(t *testing.T) []facet.ProductRegistry {
	t.Helper()
	first := registryProject(t)
	second := t.TempDir()
	for _, id := range []string{"editor/navigation/jump", "billing/invoices/export"} {
		mustWriteCorpus(t, filepath.Join(second, "docs/facets/features", id+".yaml"), "id: "+id+"\nlifecycle: planned\n")
	}
	billing := facet.Open(second)
	billing.Name = "billing"
	return []facet.ProductRegistry{{Product: "one", Registry: first}, {Product: "two", Registry: billing}}
}

func TestWorkspaceCorpusNamesEachProductWithItsRegistryAndRecords(t *testing.T) {
	corpus, err := buildWorkspace(t.TempDir(), workspaceProducts(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	want := []WorkspaceProduct{
		{Name: "one", Registry: "", Records: []string{"logistics/booking/release"}},
		{Name: "two", Registry: "billing", Records: []string{"billing/invoices/export", "editor/navigation/jump"}},
	}
	if !reflect.DeepEqual(corpus.Workspace.Products, want) {
		t.Fatalf("products: %+v", corpus.Workspace.Products)
	}
	// The merged .facetrc still declares no registries: the products are
	// their own field, not invented registries.
	if strings.Contains(corpus.Facetrc, "registries") {
		t.Fatalf("facetrc: %q", corpus.Facetrc)
	}
}

func TestWorkspaceCorpusSerialisesTheCorpusAndItsProducts(t *testing.T) {
	corpus, err := buildWorkspace(t.TempDir(), workspaceProducts(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(corpus)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Facetrc   string            `json:"facetrc"`
		Records   map[string]string `json:"records"`
		Workspace struct {
			Products []WorkspaceProduct `json:"products"`
		} `json:"workspace"`
	}
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("%v: %s", err, data)
	}
	if len(got.Records) != 3 || got.Facetrc == "" {
		t.Fatalf("Core's fields are kept: %s", data)
	}
	if len(got.Workspace.Products) != 2 || got.Workspace.Products[1].Registry != "billing" ||
		!reflect.DeepEqual(got.Workspace.Products[1].Records, []string{"billing/invoices/export", "editor/navigation/jump"}) {
		t.Fatalf("workspace: %s", data)
	}
}

func TestWorkspaceStreamSendsTheProducts(t *testing.T) {
	products := workspaceProducts(t)
	srv := httptest.NewServer((&Server{Registry: facet.Registry{Root: t.TempDir()}, Products: products, Assets: fstest.MapFS{}}).Handler())
	defer srv.Close()
	res, err := readerGET(srv.URL + StreamPath)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	all := events(t, string(body))
	last := all[len(all)-1]
	if last[0] != "ready" {
		t.Fatalf("want 'ready', got %q: %s", last[0], last[1])
	}
	var got struct {
		Workspace struct {
			Products []WorkspaceProduct `json:"products"`
		} `json:"workspace"`
	}
	if err := json.Unmarshal([]byte(last[1]), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Workspace.Products) != 2 || got.Workspace.Products[0].Name != "one" || got.Workspace.Products[1].Name != "two" {
		t.Fatalf("workspace: %s", last[1])
	}
}

func TestSingleRegistryStreamHasNoWorkspace(t *testing.T) {
	srv := testServer(t)
	res, err := readerGET(srv.URL + StreamPath)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	all := events(t, string(body))
	var got map[string]json.RawMessage
	if err := json.Unmarshal([]byte(all[len(all)-1][1]), &got); err != nil {
		t.Fatal(err)
	}
	if _, ok := got["workspace"]; ok {
		t.Fatal("a single registry corpus carries no workspace")
	}
}

func TestWorkspaceCorpusWithoutProductsListsNone(t *testing.T) {
	for name, corpus := range map[string]WorkspaceCorpus{
		"no products":    {Corpus: &Corpus{Records: map[string]string{}}},
		"empty products": {Corpus: &Corpus{Records: map[string]string{}}, Workspace: Workspace{Products: []WorkspaceProduct{}}},
	} {
		data, err := json.Marshal(corpus)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		var got map[string]json.RawMessage
		if err := json.Unmarshal(data, &got); err != nil {
			t.Fatalf("%s: not valid JSON: %v: %s", name, err, data)
		}
		if string(got["workspace"]) != `{"products":[]}` || got["records"] == nil {
			t.Fatalf("%s: %s", name, data)
		}
	}
	built, err := buildWorkspace(t.TempDir(), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if built.Workspace.Products == nil || len(built.Workspace.Products) != 0 {
		t.Fatalf("products: %#v", built.Workspace.Products)
	}
}

func TestWorkspaceCorpusWithoutACorpusIsAnError(t *testing.T) {
	data, err := json.Marshal(WorkspaceCorpus{})
	if err == nil {
		t.Fatalf("want an error, got %s", data)
	}
	if _, err := json.Marshal(&WorkspaceCorpus{Workspace: Workspace{Products: []WorkspaceProduct{{Name: "one"}}}}); err == nil {
		t.Fatal("want an error for a pointer without a corpus too")
	}
}
