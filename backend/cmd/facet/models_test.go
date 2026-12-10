package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/facet-framework/core/cli"
)

const renderOutput = "docs/models/rendered"
const modelRenderConfig = `dmn:
  directory: logic
  maintained_by: registry
bpmn:
  directory: flows
  maintained_by: registry
`
const renderBPMN = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI">
  <process id="p"/>
  <bpmndi:BPMNDiagram id="process"><bpmndi:BPMNPlane bpmnElement="p"/></bpmndi:BPMNDiagram>
  <bpmndi:BPMNDiagram id="detail"><bpmndi:BPMNPlane bpmnElement="p"/></bpmndi:BPMNDiagram>
</definitions>`

func renderDMN(ids ...string) string {
	var xml strings.Builder
	xml.WriteString(`<definitions xmlns="https://www.omg.org/spec/DMN/20230324/MODEL/">`)
	for _, id := range ids {
		fmt.Fprintf(&xml, `<decision id="%s" name="Pricing"><decisionTable>
  <input><inputExpression typeRef="number"><text>amount</text></inputExpression></input>
  <output name="price"/><rule id="rule"><inputEntry><text>-</text></inputEntry><outputEntry><text>5</text></outputEntry></rule>
</decisionTable></decision>`, id)
	}
	xml.WriteString("</definitions>")
	return xml.String()
}

func putModelFile(t *testing.T, root, name, content string) {
	t.Helper()
	file := filepath.Join(root, name)
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func removeModelFile(t *testing.T, root, name string) {
	t.Helper()
	if err := os.Remove(filepath.Join(root, name)); err != nil {
		t.Fatal(err)
	}
}

func modelFile(t *testing.T, root, name string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, name))
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func readExportTree(t *testing.T, root string) map[string]string {
	t.Helper()
	files := make(map[string]string)
	err := fs.WalkDir(os.DirFS(root), ".", func(name string, file fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !file.IsDir() {
			files[name] = string(modelFile(t, root, name))
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func runModels(t *testing.T, root string, args ...string) (int, string) {
	t.Helper()
	cmd := newRootCmd()
	var diagnostics bytes.Buffer
	cmd.SetErr(&diagnostics)
	cmd.SetArgs(append([]string{"--root", root, "models", "render"}, args...))
	code := cli.Run(cmd)
	return code, diagnostics.String()
}

func TestModelsRenderMirrorsSourcesDeterministically(t *testing.T) {
	project := t.TempDir()
	putModelFile(t, project, ".facetrc.yaml", modelRenderConfig)
	dmn := renderDMN("first", "second")
	putModelFile(t, project, "logic/nested/pricing.dmn", dmn)
	putModelFile(t, project, "flows/order.bpmn", renderBPMN)
	output := filepath.Join(project, renderOutput)
	if code, output := runModels(t, project); code != 0 || output != "" {
		t.Fatalf("render exited %d: %s", code, output)
	}

	first := readExportTree(t, output)
	wantPaths := []string{"flows/order/detail.svg", "flows/order/process.svg", "logic/nested/pricing/first.svg", "logic/nested/pricing/second.svg", "manifest.json"}
	if got := slices.Sorted(maps.Keys(first)); !slices.Equal(got, wantPaths) {
		t.Fatalf("output files = %v, want %v", got, wantPaths)
	}
	var index struct {
		Renderers map[string]string
		Outputs   map[string]struct {
			Source string
			Hash   string `json:"source_sha256"`
		}
	}
	if err := json.Unmarshal([]byte(first["manifest.json"]), &index); err != nil {
		t.Fatal(err)
	}
	if index.Renderers["dmn"] == "" || index.Renderers["bpmn"] == "" || len(index.Outputs) != 4 {
		t.Fatalf("incomplete manifest: %+v", index)
	}
	for _, name := range wantPaths[:4] {
		source, xml := "logic/nested/pricing.dmn", dmn
		if strings.HasPrefix(name, "flows/") {
			source, xml = "flows/order.bpmn", renderBPMN
		}
		wantHash := fmt.Sprintf("%x", sha256.Sum256([]byte(xml)))
		if got := index.Outputs[name]; got.Source != source || got.Hash != wantHash {
			t.Errorf("%s: entry = %+v, want %s %s", name, got, source, wantHash)
		}
		removeModelFile(t, output, name)
	}
	removeModelFile(t, output, "manifest.json")
	if code, output := runModels(t, project); code != 0 || output != "" {
		t.Fatalf("second render exited %d: %s", code, output)
	}
	if second := readExportTree(t, output); !maps.Equal(first, second) {
		t.Fatal("second render changed output bytes")
	}
	if code, output := runModels(t, project, "--check"); code != 0 || output != "" {
		t.Fatalf("check exited %d: %s", code, output)
	}
}

func TestModelsCheckReportsEachDifferenceAndRepairsIt(t *testing.T) {
	project := t.TempDir()
	output := filepath.Join(t.TempDir(), "exports")
	putModelFile(t, project, ".facetrc.yaml", modelRenderConfig)
	putModelFile(t, project, "logic/pricing.dmn", renderDMN("first", "second", "removed"))
	putModelFile(t, project, "flows/order.bpmn", renderBPMN)
	if code, diagnostics := runModels(t, project, "--out", output); code != 0 {
		t.Fatalf("render exited %d: %s", code, diagnostics)
	}
	putModelFile(t, output, "unrelated.svg", "keep this file")
	putModelFile(t, project, "logic/pricing.dmn", strings.ReplaceAll(renderDMN("first", "second"), "<text>5", "<text>6"))
	removeModelFile(t, project, "flows/order.bpmn")
	removeModelFile(t, output, "logic/pricing/second.svg")

	before := readExportTree(t, output)
	code, report := runModels(t, project, "--check", "--out", output)
	if code != 1 {
		t.Fatalf("check exited %d: %s", code, report)
	}
	for _, want := range []string{
		"logic/pricing/first.svg: stale",
		"logic/pricing/second.svg: missing",
		"logic/pricing/removed.svg: orphaned (element removed)",
		"flows/order/detail.svg: orphaned (source removed",
		"flows/order/process.svg: orphaned (source removed",
		"manifest.json: stale",
	} {
		fix := "Run facet models render --root '" + project + "' --out '" + output + "'"
		found := slices.ContainsFunc(strings.Split(report, "\n"), func(line string) bool {
			return strings.Contains(line, want) && strings.Contains(line, fix)
		})
		if !found {
			t.Errorf("missing %q and fix command in report:\n%s", want, report)
		}
	}
	if !maps.Equal(readExportTree(t, output), before) {
		t.Fatal("check modified the output tree")
	}
	if code, report := runModels(t, project, "--out", output); code != 0 {
		t.Fatalf("repair exited %d: %s", code, report)
	}
	if code, report := runModels(t, project, "--check", "--out", output); code != 0 {
		t.Fatalf("repaired check exited %d: %s", code, report)
	}
	files := readExportTree(t, output)
	if len(files) != 4 || files["unrelated.svg"] != "keep this file" {
		t.Fatalf("repair left the wrong files: %v", slices.Sorted(maps.Keys(files)))
	}
}

func TestModelsCheckLeavesMissingOutputDirectoryAlone(t *testing.T) {
	project := t.TempDir()
	putModelFile(t, project, ".facetrc.yaml", modelRenderConfig)
	putModelFile(t, project, "logic/pricing.dmn", renderDMN("first"))
	code, report := runModels(t, project, "--check")
	if code != 1 || !strings.Contains(report, "first.svg: missing") || !strings.Contains(report, "manifest.json: missing") {
		t.Fatalf("check exited %d: %s", code, report)
	}
	if _, err := os.Stat(filepath.Join(project, renderOutput)); !os.IsNotExist(err) {
		t.Fatalf("check created the missing output directory: %v", err)
	}
}

func TestModelsRenderRespectsModelerOwnership(t *testing.T) {
	for _, cfg := range []string{"", "dmn:\n  maintained_by: modeler\n"} {
		project := t.TempDir()
		if cfg != "" {
			putModelFile(t, project, ".facetrc.yaml", cfg)
		}
		putModelFile(t, project, "rules/pricing.dmn", renderDMN("first"))
		external := filepath.Join(t.TempDir(), "export")
		for _, flags := range [][]string{nil, {"--out", filepath.Join(project, "export")}, {"--check"}} {
			cmd := newRootCmd()
			cmd.SetArgs(append([]string{"--root", project, "models", "render"}, flags...))
			if err := cmd.Execute(); err == nil || err.Error() != "rules/pricing.dmn is maintained by a modeler, so its SVGs require --out outside the repository" {
				t.Fatalf("expected modeler refusal for %v, got %v", flags, err)
			}
		}
		for _, name := range []string{renderOutput, "export"} {
			if _, err := os.Stat(filepath.Join(project, name)); !os.IsNotExist(err) {
				t.Fatalf("modeler refusal created %q: %v", name, err)
			}
		}
		if code, report := runModels(t, project, "--out", external); code != 0 || report != "" {
			t.Fatalf("external render exited %d: %s", code, report)
		}
		modelFile(t, external, "rules/pricing/first.svg")
	}
}

func TestModelsRenderSkipsModelerDirectoriesInAMixedProject(t *testing.T) {
	project := t.TempDir()
	putModelFile(t, project, ".facetrc.yaml", "dmn:\n  directory: logic\n  maintained_by: registry\nbpmn:\n  directory: flows\n  maintained_by: modeler\n")
	putModelFile(t, project, "logic/pricing.dmn", renderDMN("first"))
	putModelFile(t, project, "flows/order.bpmn", renderBPMN)
	putModelFile(t, project, "flows/refund.bpmn", renderBPMN)
	const note = "skipped 2 model(s) in flows: maintained by a modeler; render them with --out outside the repository\n"
	if code, report := runModels(t, project); code != 0 || report != note {
		t.Fatalf("mixed render exited %d: %q", code, report)
	}
	modelFile(t, project, renderOutput+"/logic/pricing/first.svg")
	if _, err := os.Stat(filepath.Join(project, renderOutput, "flows")); !os.IsNotExist(err) {
		t.Fatalf("mixed render wrote SVGs for modeler models: %v", err)
	}
	if code, report := runModels(t, project, "--check"); code != 0 || report != note {
		t.Fatalf("check after mixed render exited %d: %q", code, report)
	}
}

func TestModelsRenderContinuesAfterModelError(t *testing.T) {
	project := t.TempDir()
	putModelFile(t, project, ".facetrc.yaml", modelRenderConfig)
	putModelFile(t, project, "logic/bad.dmn", renderDMN("existing"))
	if code, report := runModels(t, project); code != 0 {
		t.Fatalf("initial render exited %d: %s", code, report)
	}
	putModelFile(t, project, "logic/bad.dmn", "<unknown/>")
	putModelFile(t, project, "logic/good.dmn", renderDMN("first"))
	for i, flags := range [][]string{nil, {"--check"}} {
		code, report := runModels(t, project, flags...)
		if code != 1 || !strings.Contains(report, "logic/bad.dmn: Expected DMN") {
			t.Fatalf("run %d exited %d: %s", i, code, report)
		}
	}
	output := filepath.Join(project, renderOutput)
	modelFile(t, output, "logic/good/first.svg")
	modelFile(t, output, "logic/bad/existing.svg")
}

func TestModelsCheckOneHundredModels(t *testing.T) {
	project := t.TempDir()
	putModelFile(t, project, ".facetrc.yaml", modelRenderConfig)
	for i := range 50 {
		putModelFile(t, project, fmt.Sprintf("logic/model-%03d.dmn", i), renderDMN("decision"))
		putModelFile(t, project, fmt.Sprintf("flows/model-%03d.bpmn", i), renderBPMN)
	}
	if code, report := runModels(t, project); code != 0 {
		t.Fatalf("render exited %d: %s", code, report)
	}
	start := time.Now()
	code, report := runModels(t, project, "--check")
	elapsed := time.Since(start)
	t.Logf("checked 100 models and 150 SVGs in %s", elapsed)
	if code != 0 || elapsed >= 3*time.Second {
		t.Fatalf("check exited %d in %s: %s", code, elapsed, report)
	}
}

func TestModelsRenderRejectsIndirectInRepositoryOutput(t *testing.T) {
	repo := t.TempDir()
	putModelFile(t, repo, ".git", "gitdir: metadata")
	project := filepath.Join(repo, "project")
	putModelFile(t, project, "rules/pricing.dmn", renderDMN("first"))
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(repo, link); err != nil {
		t.Skipf("directory symlinks are unavailable: %v", err)
	}
	for _, output := range []string{filepath.Join(repo, "export"), filepath.Join(link, "export")} {
		cmd := newRootCmd()
		cmd.SetArgs([]string{"--root", project, "models", "render", "--out", output})
		if err := cmd.Execute(); err == nil || !strings.Contains(err.Error(), "require --out outside the repository") {
			t.Errorf("expected modeler refusal for %s, got %v", output, err)
		}
	}
}

func TestModelsCheckReportsTheLastRemovedTable(t *testing.T) {
	project := t.TempDir()
	putModelFile(t, project, ".facetrc.yaml", modelRenderConfig)
	putModelFile(t, project, "logic/pricing.dmn", renderDMN("first"))
	if code, report := runModels(t, project); code != 0 {
		t.Fatalf("render exited %d: %s", code, report)
	}
	putModelFile(t, project, "logic/pricing.dmn", `<definitions xmlns="https://www.omg.org/spec/DMN/20230324/MODEL/"><decision id="first"><literalExpression><text>5</text></literalExpression></decision></definitions>`)
	if code, report := runModels(t, project, "--check"); code != 1 || !strings.Contains(report, "first.svg: orphaned (element removed)") {
		t.Fatalf("check exited %d: %s", code, report)
	}
}

func TestModelsCheckNamesInRepositoryOutputsRelativeToTheRoot(t *testing.T) {
	project := t.TempDir()
	putModelFile(t, project, ".facetrc.yaml", modelRenderConfig)
	putModelFile(t, project, "logic/pricing.dmn", renderDMN("first"))
	if code, diagnostics := runModels(t, project); code != 0 {
		t.Fatalf("render exited %d: %s", code, diagnostics)
	}
	putModelFile(t, project, "logic/pricing.dmn", strings.ReplaceAll(renderDMN("first"), "<text>5", "<text>6"))
	code, report := runModels(t, project, "--check")
	if code != 1 {
		t.Fatalf("check exited %d: %s", code, report)
	}
	if !strings.Contains(report, "\ndocs/models/rendered/logic/pricing/first.svg: stale.") &&
		!strings.HasPrefix(report, "docs/models/rendered/logic/pricing/first.svg: stale.") {
		t.Errorf("report does not name the output relative to the repository root:\n%s", report)
	}
	for _, line := range strings.Split(strings.TrimSpace(report), "\n") {
		if named, _, _ := strings.Cut(line, ":"); strings.HasPrefix(named, project) {
			t.Errorf("report names an output by its absolute path: %s", line)
		}
	}
}
