package models

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/facet-framework/atlas/plugins/dmn/sidecar/transport"
	"github.com/facet-framework/core/registry"
)

const lintRecordID = "billing/invoice/classify"
const lintModelPath = "decisions/invoice.dmn"
const unlinkedModelPath = "decisions/unlinked.dmn"
const newModelPath = "decisions/new.dmn"
const dmnDefinitions = `<definitions xmlns="https://www.omg.org/spec/DMN/20230324/MODEL/" xmlns:di="https://www.omg.org/spec/DMN/20230324/DMNDI/">`

func TestModelLintUsesGitBasesAndConfiguredDirectory(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is unavailable")
	}
	root := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		command := exec.Command("git", append([]string{"-c", "core.hooksPath=" + filepath.Join(root, "no-hooks"), "-c", "user.name=Model Lint Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false"}, args...)...)
		command.Dir = root
		if out, err := command.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v, %s", args, err, out)
		}
	}
	write := func(name, body string) {
		t.Helper()
		target := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	const shape = `<di:DMNDI><di:DMNDiagram><di:DMNShape dmnElementRef="kept"/></di:DMNDiagram></di:DMNDI>`
	write(lintModelPath, dmnDefinitions+`<decision id="gone" name="Approve invoice"/><decision id="kept"/></definitions>`)
	write(unlinkedModelPath, dmnDefinitions+`<decision id="kept"/>`+shape+`</definitions>`)
	git("init", "-q")
	git("add", ".")
	git("commit", "-qm", "Add original models")
	git("update-ref", "refs/remotes/origin/main", "HEAD")
	git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main")
	write(lintModelPath, dmnDefinitions+`<decision id="gone" name="Approve revised invoice"/><decision id="kept"/>`+shape+`</definitions>`)
	git("add", ".")
	git("commit", "-qm", "Change the decision name and diagram")
	write(lintModelPath, dmnDefinitions+`<decision id="kept"/></definitions>`)
	write(unlinkedModelPath, dmnDefinitions+`<decision id="kept"/></definitions>`)
	write(newModelPath, dmnDefinitions+`<decision id="kept"/></definitions>`)
	write("docs/facets/features/billing/invoice/classify.yaml", `
id: billing/invoice/classify
contract:
  business_rules:
    - model: decisions/invoice.dmn
      element: gone
    - model: decisions/invoice.dmn
      element: kept
    - model: decisions/new.dmn
      element: kept
`)
	lint := func(mode string) []facet.Finding {
		t.Helper()
		write(".facetrc.yaml", "dmn:\n  directory: decisions\n  maintained_by: "+mode+"\n")
		cfg, err := facet.LoadConfig(root)
		if err != nil {
			t.Fatal(err)
		}
		return Lint(t.Context(), root, cfg, "", func(_ context.Context, plugin string, raw json.RawMessage) (facet.SidecarReply, error) {
			if plugin != "dmn" {
				t.Fatalf("unexpected sidecar call for %q", plugin)
			}
			value, err := transport.Dispatch(facet.PluginLintTool, raw)
			if err != nil {
				return facet.SidecarReply{}, err
			}
			result, err := json.Marshal(value)
			return facet.SidecarReply{Result: result}, err
		})
	}
	const missing = "[plugin dmn] DMN-L003: decisions/invoice.dmn#gone: Element does not identify a unique DMN decision (was 'Approve invoice')."
	got := lint("registry")
	if len(got) != 3 || got[0].ID != lintRecordID || got[0].Message != missing ||
		got[1].ID != lintRecordID || !strings.Contains(got[1].Message, "DMN-L005: "+lintModelPath+"#kept: ") ||
		got[2].ID != "(unlinked)" || !strings.Contains(got[2].Message, "DMN-L005: "+unlinkedModelPath+"#kept: ") {
		t.Fatalf("registry findings = %+v", got)
	}
	got = lint("modeler")
	if len(got) != 1 || got[0].Message != missing {
		t.Fatalf("modeler findings = %+v", got)
	}
	git("symbolic-ref", "--delete", "refs/remotes/origin/HEAD")
	if got = lint("modeler"); len(got) != 1 || !strings.Contains(got[0].Message, "(was 'Approve revised invoice')") {
		t.Fatalf("HEAD fallback findings = %+v", got)
	}
}
