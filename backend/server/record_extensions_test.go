package server

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	facet "github.com/facet-framework/core/registry"
)

const extendedRecord = `schema_version: '0.1'
id: tasks/create/quick-add
lifecycle: active
intent:
  summary: Add a task in one line.
contract:
  scenarios:
    - id: add-task
      statement: Given a list When I type a line Then a task appears
`

const extendedKnowledge = `schema_version: "0.1"
extends: tasks/create/quick-add
knowledge:
  discoverability:
    question: Where do I add a task?
    answer: In the field at the top of every list.
`

const extendedMedia = `schema_version: "0.1"
extends: tasks/create/quick-add
contract:
  scenarios:
    - id: add-task
      media: quick-add.mp4
`

const extensionFacetrc = `schema_version: '0.1'
extensions:
  media: [media, contract.scenarios.media]
  knowledge: [knowledge]
  defects: [defects]
`

// extensionProject writes a project whose record keeps knowledge and scenario
// media in two extension files beside it.
func extensionProject(t *testing.T) facet.Registry {
	t.Helper()
	root := t.TempDir()
	dir := filepath.Join(root, "docs/facets/features/tasks/create")
	mustWriteCorpus(t, filepath.Join(root, ".facetrc.yaml"), extensionFacetrc)
	mustWriteCorpus(t, filepath.Join(dir, "quick-add.yaml"), extendedRecord)
	mustWriteCorpus(t, filepath.Join(dir, "quick-add.knowledge.yaml"), extendedKnowledge)
	mustWriteCorpus(t, filepath.Join(dir, "quick-add.media.yaml"), extendedMedia)
	return facet.Open(root)
}

func TestBuildMovesRecordExtensionsOutOfTheRecords(t *testing.T) {
	corpus, err := Build(extensionProject(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	const main = "docs/facets/features/tasks/create/quick-add.yaml"
	if len(corpus.Records) != 1 || corpus.Records[main] != extendedRecord {
		t.Fatalf("records must hold the main record only, verbatim: %v", corpus.Records)
	}
	want := RecordExtensions{main: {"knowledge": extendedKnowledge, "media": extendedMedia}}
	if !reflect.DeepEqual(corpus.RecordExtensions, want) {
		t.Fatalf("extensions: %#v", corpus.RecordExtensions)
	}
	if corpus.Index != "records:\n  - "+main+"\n" {
		t.Fatalf("index must list the main record only: %q", corpus.Index)
	}
	if !strings.Contains(corpus.Facetrc, "knowledge: [knowledge]") {
		t.Fatalf("facetrc must be carried verbatim: %q", corpus.Facetrc)
	}

	data, err := json.Marshal(corpus)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Records          map[string]string            `json:"records"`
		RecordExtensions map[string]map[string]string `json:"recordExtensions"`
	}
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatal(err)
	}
	if got.RecordExtensions[main]["media"] != extendedMedia || len(got.Records) != 1 {
		t.Fatalf("serialised corpus: %s", data)
	}
}

func TestBuildOmitsRecordExtensionsWhenThereAreNone(t *testing.T) {
	corpus, err := Build(registryProject(t), nil)
	if err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(corpus)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "recordExtensions") {
		t.Fatalf("a corpus without extensions must not carry the key: %.200s", data)
	}
}

func TestBuildReportsAnExtensionWithoutItsMainRecord(t *testing.T) {
	reg := extensionProject(t)
	mustWriteCorpus(t, filepath.Join(reg.Root, "docs/facets/features/tasks/create/gone.knowledge.yaml"), "extends: tasks/create/gone\nknowledge: {}\n")
	corpus, err := Build(reg, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(corpus.Records) != 1 || len(corpus.RecordExtensions) != 1 {
		t.Fatalf("records %v, extensions %v", corpus.Records, corpus.RecordExtensions)
	}
	if len(corpus.ExtensionErrors) != 1 || corpus.ExtensionErrors[0].Path != "docs/facets/features/tasks/create/gone.knowledge.yaml" {
		t.Fatalf("errors: %+v", corpus.ExtensionErrors)
	}
}

func TestBuildReportsADottedFileWithAnUndeclaredSuffix(t *testing.T) {
	reg := extensionProject(t)
	const notes = "docs/facets/features/tasks/create/quick-add.notes.yaml"
	mustWriteCorpus(t, filepath.Join(reg.Root, notes), "extends: tasks/create/quick-add\nknowledge: {}\n")
	corpus, err := Build(reg, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, isRecord := corpus.Records[notes]; isRecord || corpus.RecordExtensions["docs/facets/features/tasks/create/quick-add.yaml"]["notes"] != "" {
		t.Fatalf("an undeclared suffix is neither a record nor an extension: %v %v", corpus.Records, corpus.RecordExtensions)
	}
	if strings.Contains(corpus.Index, notes) {
		t.Fatalf("index: %q", corpus.Index)
	}
	data, err := json.Marshal(corpus)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Errors []ExtensionError `json:"recordExtensionErrors"`
	}
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Errors) != 1 || got.Errors[0].Path != notes || !strings.Contains(got.Errors[0].Message, `"notes" is not declared`) {
		t.Fatalf("errors: %+v", got.Errors)
	}
}

func TestBuildWithoutExtensionsConfigHasNoExtensions(t *testing.T) {
	reg := extensionProject(t)
	mustWriteCorpus(t, filepath.Join(reg.Root, ".facetrc.yaml"), "schema_version: '0.1'\n")
	corpus, err := Build(reg, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(corpus.RecordExtensions) != 0 || len(corpus.Records) != 1 || len(corpus.ExtensionErrors) != 2 {
		t.Fatalf("records %v, extensions %v, errors %+v", corpus.Records, corpus.RecordExtensions, corpus.ExtensionErrors)
	}
}

func TestARegistryEntryReplacesTheProjectExtensions(t *testing.T) {
	const rc = `extensions:
  media: [media, contract.scenarios.media]
  knowledge: [knowledge]
registries:
  web:
    records: docs/web
    extensions:
      notes: [knowledge]
  api:
    records: docs/api
`
	web, problems := readExtensionConfig(rc, "web")
	if len(problems) != 0 {
		t.Fatal(problems)
	}
	if !reflect.DeepEqual(web, ExtensionConfig{"notes": {"knowledge"}}) {
		t.Fatalf("the registry entry replaces the project default, never merges: %v", web)
	}
	api, problems := readExtensionConfig(rc, "api")
	if len(problems) != 0 {
		t.Fatal(problems)
	}
	if !reflect.DeepEqual(api, ExtensionConfig{"media": {"media", "contract.scenarios.media"}, "knowledge": {"knowledge"}}) {
		t.Fatalf("a registry without its own entry takes the project default: %v", api)
	}
	none, problems := readExtensionConfig("schema_version: '0.1'\n", "")
	if len(problems) != 0 || len(none) != 0 {
		t.Fatalf("without extensions there are none: %v %v", none, problems)
	}
}

func TestBuildReportsAMalformedExtensionsEntryAndKeepsTheValidOnes(t *testing.T) {
	reg := extensionProject(t)
	mustWriteCorpus(t, filepath.Join(reg.Root, ".facetrc.yaml"), "schema_version: '0.1'\nextensions:\n  media: media\n  knowledge: [knowledge]\n")
	corpus, err := Build(reg, nil)
	if err != nil {
		t.Fatalf("a malformed entry must not fail the corpus: %v", err)
	}
	const main = "docs/facets/features/tasks/create/quick-add.yaml"
	if corpus.RecordExtensions[main]["knowledge"] != extendedKnowledge {
		t.Fatalf("the valid suffix stays: %v", corpus.RecordExtensions)
	}
	paths := []string{}
	for _, p := range corpus.ExtensionErrors {
		paths = append(paths, p.Path)
	}
	if !reflect.DeepEqual(paths, []string{".facetrc.yaml", "docs/facets/features/tasks/create/quick-add.media.yaml"}) {
		t.Fatalf("errors: %+v", corpus.ExtensionErrors)
	}
}

func TestBuildFollowsTheRegistryEntry(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "docs/web/features/tasks/create")
	mustWriteCorpus(t, filepath.Join(root, ".facetrc.yaml"), `schema_version: '0.1'
extensions:
  knowledge: [knowledge]
registries:
  web:
    records: docs/web
    extensions:
      notes: [knowledge]
`)
	mustWriteCorpus(t, filepath.Join(dir, "quick-add.yaml"), extendedRecord)
	mustWriteCorpus(t, filepath.Join(dir, "quick-add.notes.yaml"), extendedKnowledge)
	mustWriteCorpus(t, filepath.Join(dir, "quick-add.knowledge.yaml"), extendedKnowledge)
	cfg, err := facet.LoadConfig(root)
	if err != nil {
		t.Fatal(err)
	}
	reg, err := cfg.Select("web")
	if err != nil {
		t.Fatal(err)
	}
	corpus, err := Build(reg, nil)
	if err != nil {
		t.Fatal(err)
	}
	const main = "docs/web/features/tasks/create/quick-add.yaml"
	if corpus.RecordExtensions[main]["notes"] != extendedKnowledge || corpus.RecordExtensions[main]["knowledge"] != "" {
		t.Fatalf("extensions: %v", corpus.RecordExtensions)
	}
	if len(corpus.ExtensionErrors) != 1 || corpus.ExtensionErrors[0].Path != "docs/web/features/tasks/create/quick-add.knowledge.yaml" {
		t.Fatalf("the project's suffix does not apply to this registry: %+v", corpus.ExtensionErrors)
	}
}

func TestWorkspaceCorpusPrefixesRecordExtensionsLikeRecords(t *testing.T) {
	corpus, err := buildWorkspace(t.TempDir(), []facet.ProductRegistry{{Product: "one", Registry: registryProject(t)}, {Product: "two", Registry: extensionProject(t)}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	const main = "two/docs/facets/features/tasks/create/quick-add.yaml"
	if corpus.Records[main] != extendedRecord {
		t.Fatalf("records: %v", corpus.Records)
	}
	want := RecordExtensions{main: {"knowledge": extendedKnowledge, "media": extendedMedia}}
	if !reflect.DeepEqual(corpus.RecordExtensions, want) {
		t.Fatalf("extensions: %#v", corpus.RecordExtensions)
	}
	data, err := json.Marshal(corpus)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		RecordExtensions map[string]map[string]string `json:"recordExtensions"`
		Workspace        Workspace                    `json:"workspace"`
	}
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatal(err)
	}
	if got.RecordExtensions[main]["knowledge"] != extendedKnowledge || len(got.Workspace.Products) != 2 {
		t.Fatalf("serialised workspace: %s", data)
	}
	if got.Workspace.Products[1].Records[0] != "tasks/create/quick-add" || len(got.Workspace.Products[1].Records) != 1 {
		t.Fatalf("an extension is not a record of the product: %+v", got.Workspace.Products[1])
	}
}

func TestReviewCatalogueReadsAFieldFromItsExtension(t *testing.T) {
	reg := extensionProject(t)
	corpus, err := readReviewCorpus(reg)
	if err != nil {
		t.Fatal(err)
	}
	catalogue := &reviewCatalogue{map[string]reviewObject{}, map[string]reviewObject{}, map[string]reviewRecord{}, map[string]facet.GlossaryTerm{}}
	if err := catalogue.add(corpus, "", reg.Root); err != nil {
		t.Fatal(err)
	}
	if len(catalogue.records) != 1 {
		t.Fatalf("an extension is not a record: %v", catalogue.records)
	}
	record := catalogue.records["tasks/create/quick-add"]
	if _, ok := record.Data["knowledge"].(map[string]any); !ok {
		t.Fatalf("knowledge from the extension is missing: %v", record.Data)
	}
	if media := record.scenarios()[0]["media"]; media != "quick-add.mp4" {
		t.Fatalf("scenario media merged by id: %v", record.scenarios())
	}
	if !strings.HasSuffix(record.file, filepath.FromSlash("tasks/create/quick-add.yaml")) {
		t.Fatalf("review changes are made to the main record: %s", record.file)
	}
	if !containsReviewText(record.raw, "top of every list") {
		t.Fatal("search must find text from the extension")
	}
}

func TestMergeExtensionDocCopiesOnlyTheConfiguredPaths(t *testing.T) {
	record := map[string]any{"knowledge": "main", "contract": map[string]any{"scenarios": []any{map[string]any{"id": "a", "media": "main.mp4"}, map[string]any{"id": "b"}}}}
	extension := map[string]any{"extends": "x", "schema_version": "0.1", "knowledge": "ext", "media": "m", "authorship": "not configured", "contract": map[string]any{"scenarios": []any{map[string]any{"id": "a", "media": "ext.mp4"}, map[string]any{"id": "b", "media": "b.mp4", "statement": "not configured"}, map[string]any{"id": "missing", "media": "x"}}}}
	mergeExtensionDoc(record, extension, []string{"knowledge", "media", "contract.scenarios.media"})
	if record["knowledge"] != "main" || record["media"] != "m" || record["extends"] != nil || record["authorship"] != nil {
		t.Fatalf("%v", record)
	}
	scenarios := record["contract"].(map[string]any)["scenarios"].([]any)
	if len(scenarios) != 2 || scenarios[0].(map[string]any)["media"] != "main.mp4" || scenarios[1].(map[string]any)["media"] != "b.mp4" || scenarios[1].(map[string]any)["statement"] != nil {
		t.Fatalf("%v", scenarios)
	}
}

// A dotted file Core leaves to Atlas is read under Core's record rules: a link
// out of the repository is refused with an error naming the file, and its
// content never enters the corpus.
func TestBuildRefusesADottedFileLinkedOutOfTheRepository(t *testing.T) {
	reg := extensionProject(t)
	outside := filepath.Join(t.TempDir(), "secret.yaml")
	mustWriteCorpus(t, outside, "secret: outside the repository\n")
	link := filepath.Join(reg.Root, "docs/facets/features/tasks/create/quick-add.notes.yaml")
	if err := os.Symlink(outside, link); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	corpus, err := Build(reg, nil)
	if err == nil {
		t.Fatalf("a dotted file linked out of the repository was read: %+v", corpus.RecordExtensions)
	}
	if !errors.Is(err, facet.ErrRecordFile) || !strings.Contains(err.Error(), "quick-add.notes.yaml") {
		t.Fatalf("the error must name the refused file: %v", err)
	}
}
