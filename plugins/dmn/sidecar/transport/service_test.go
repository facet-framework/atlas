package transport

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"strings"
	"testing"

	"github.com/facet-framework/atlas/plugins/dmn/sidecar/engine"
)

const xml = `<definitions xmlns="https://www.omg.org/spec/DMN/20230324/MODEL/"><decision id="d"><decisionTable><input><inputExpression typeRef="boolean"><text>yes</text></inputExpression><inputValues><text>-</text></inputValues></input><output name="result"/><rule id="r"><inputEntry><text>true</text></inputEntry><outputEntry><text>true</text></outputEntry></rule></decisionTable></decision></definitions>`

func TestDecisionTools(t *testing.T) {
	args, _ := json.Marshal(map[string]any{"xml": xml, "decision": "d", "inputs": map[string]any{"yes": true}})
	for _, tool := range []string{"dmn.inspect", "dmn.analyze", "dmn.evaluate"} {
		if _, e := Dispatch(tool, args); e != nil {
			t.Fatal(tool, e)
		}
	}
}

func TestFramingRecoveryAndLimits(t *testing.T) {
	good := `{"tool":"dmn.inspect","args":{"xml":` + fmt.Sprintf("%q", xml) + `}}`
	bad := `{"tool":"unknown"}`
	frame := func(s string) string { return fmt.Sprintf("Content-Length: %d\r\n\r\n%s", len(s), s) }
	var out bytes.Buffer
	e := Serve(strings.NewReader(frame(bad)+frame(good)), &out)
	if e != io.EOF || !strings.Contains(out.String(), "unknown tool") || !strings.Contains(out.String(), "sha256") {
		t.Fatal(out.String(), e)
	}
	for _, s := range []string{"Content-Length: 999999999\r\n\r\n", "Content-Length: 1\r\nContent-Length: 1\r\n\r\nx", strings.Repeat("x", 10000)} {
		if e := Serve(strings.NewReader(s), io.Discard); e == nil {
			t.Fatal("invalid frame accepted")
		}
	}
}

func TestDecisionDiagnosticsJSON(t *testing.T) {
	source := strings.Replace(xml, "</definitions>", `
<decision id="expression">
  <description>Business note</description>
  <literalExpression><text>1 + 2</text></literalExpression>
</decision>
</definitions>`, 1)
	args, err := json.Marshal(Args{XML: source, Decision: "expression"})
	if err != nil {
		t.Fatal(err)
	}
	decodeTool := func(tool string, out any) {
		t.Helper()
		result, err := Dispatch(tool, args)
		if err != nil {
			t.Fatal(err)
		}
		data, err := json.Marshal(result)
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(data, out); err != nil {
			t.Fatal(err)
		}
	}
	var inspected struct {
		SHA256    string
		Decisions []struct {
			ID          string
			Class       string
			Table       json.RawMessage
			Unsupported []string
			Diagnostics []engine.Diagnostic
			Expression  *engine.Expression
		}
		Notes []engine.Note
	}
	decodeTool("dmn.inspect", &inspected)
	if len(inspected.Decisions) != 2 || len(inspected.Decisions[0].Table) == 0 ||
		inspected.Decisions[0].ID != "d" || inspected.Decisions[0].Class != "analyzed" ||
		inspected.Decisions[0].Unsupported == nil {
		t.Fatal(inspected)
	}
	if len(inspected.Notes) != 1 || inspected.Notes[0].Owner != "expression" || inspected.Notes[0].Text != "Business note" {
		t.Fatal(inspected.Notes)
	}
	d := inspected.Decisions[1]
	want := []engine.Diagnostic{{
		Code: "DMN-E002", Decision: "expression", Element: "literalExpression", Line: 4,
		Message: "Only decision tables are analyzed. This decision uses literalExpression.",
	}}
	if d.Class != "not-analyzed" || d.Expression == nil || d.Expression.Text != "1 + 2" ||
		!slices.Equal(d.Diagnostics, want) || !slices.Equal(d.Unsupported, []string{want[0].Message}) {
		t.Fatal(d)
	}
	var report engine.Report
	decodeTool("dmn.analyze", &report)
	if report.Status != "not-analyzed" || report.SHA256 == "" || report.SHA256 != inspected.SHA256 ||
		report.Cells != 0 || report.Findings == nil || report.Cases == nil ||
		!slices.Equal(report.Diagnostics, want) || !slices.Equal(report.Reasons, d.Unsupported) {
		t.Fatal(report)
	}
}

func TestSVGUsesTheAtlasDecisionTable(t *testing.T) {
	source := strings.Replace(xml, `id="d"`, `id="d" name="Eligibility &amp; price"`, 1)
	source = strings.Replace(source, "<decisionTable>", `<decisionTable hitPolicy="PRIORITY">`, 1)
	source = strings.Replace(source, "<text>true</text></outputEntry>", "<text>&lt;script&gt; &amp; value</text></outputEntry>", 1)
	call := func(tool, decision string, out any) error {
		t.Helper()
		args, err := json.Marshal(Args{XML: source, Decision: decision})
		if err != nil {
			t.Fatal(err)
		}
		result, err := Dispatch(tool, args)
		if err != nil {
			return err
		}
		data, err := json.Marshal(result)
		if err != nil {
			t.Fatal(err)
		}
		return json.Unmarshal(data, out)
	}

	var inspected engine.Model
	if err := call("dmn.inspect", "d", &inspected); err != nil {
		t.Fatal(err)
	}
	decision := inspected.Decisions[0]
	if decision.Class != engine.ClassNotAnalyzed {
		t.Fatalf("fixture should prove an unanalyzable table can be drawn: %+v", decision)
	}
	var drawing struct{ ID, SVG string }
	if err := call("dmn.svg", "d", &drawing); err != nil {
		t.Fatal(err)
	}
	fromAtlasModel, err := engine.RenderSVG(decision)
	if err != nil || drawing.ID != decision.ID || drawing.SVG != fromAtlasModel {
		t.Fatalf("SVG differs from the inspected decision: %+v, %v", drawing, err)
	}
	var second struct{ ID, SVG string }
	if err := call("dmn.svg", "d", &second); err != nil || second != drawing {
		t.Fatal("repeated SVG requests returned different bytes")
	}
	for _, text := range []string{
		"Eligibility &amp; price", "PRIORITY", "yes (-)", ">result<", ">r<", ">true<",
		"&lt;script&gt; &amp; value", `fill="#fff"`, `font-family="monospace"`,
	} {
		if !strings.Contains(drawing.SVG, text) {
			t.Errorf("SVG is missing %q: %s", text, drawing.SVG)
		}
	}
	for _, forbidden := range []string{"<script", "<foreignObject", "@font-face", "href="} {
		if strings.Contains(drawing.SVG, forbidden) {
			t.Errorf("SVG contains %q", forbidden)
		}
	}
	if err := call("dmn.svg", "missing", &drawing); err == nil || !strings.Contains(err.Error(), "does not exist") {
		t.Errorf("missing decision error = %v", err)
	}
}
