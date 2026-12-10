package transport

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/facet-framework/atlas/plugins/shared/modellint"
)

const dmnPath = "rules/invoice.dmn"
const recordID = "billing/invoice/classify"

func dmnLint(t *testing.T, req modellint.Request) []modellint.Finding {
	t.Helper()
	raw, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	value, err := Dispatch("facet.lint", raw)
	if err != nil {
		t.Fatal(err)
	}
	return value.(modellint.Result).Findings
}

func TestDMNLintReferencesAndClaims(t *testing.T) {
	clean := strings.Replace(xml, "<inputEntry><text>true", "<inputEntry><text>-", 1)
	const otherRule = `<rule id="other"><inputEntry><text>true</text></inputEntry><outputEntry><text>false</text></outputEntry></rule></decisionTable>`
	conflict := strings.Replace(clean, "</decisionTable>", otherRule, 1)
	gapAndConflict := strings.Replace(xml, "</decisionTable>", otherRule, 1)
	formula := `<definitions xmlns="https://www.omg.org/spec/DMN/20230324/MODEL/"><decision id="d"><literalExpression><text>true</text></literalExpression></decision><inputData id="data"/></definitions>`
	for _, tc := range []struct {
		name, model, element, completeness, code, reason string
	}{
		{"complete", clean, "d", "claimed", "", ""},
		{"gap", xml, "d", "claimed", "DMN-L004", "gap (DMN-F001)"},
		{"conflict", conflict, "d", "claimed", "DMN-L004", "conflict (DMN-F002)"},
		{"gap and conflict", gapAndConflict, "d", "claimed", "DMN-L004", "gap (DMN-F001) and the analysis found a conflict (DMN-F002)"},
		{"not analyzed", formula, "d", "claimed", "DMN-L004", "decision was not analyzed"},
		{"unclaimed gap", xml, "d", "not-claimed", "", ""},
		{"unclaimed formula", formula, "d", "not-claimed", "", ""},
		{"missing file", "", "d", "", "DMN-L001", "Model file is missing"},
		{"malformed file", "<", "d", "", "DMN-L002", "Model cannot be read"},
		{"missing decision", clean, "absent", "", "DMN-L003", "unique DMN decision"},
		{"non-decision id", formula, "data", "", "DMN-L003", "unique DMN decision"},
		{"ambiguous decision", strings.Replace(formula, "</definitions>", `<decision id="d"/></definitions>`, 1), "d", "", "DMN-L003", "unique DMN decision"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := modellint.Request{
				Files: map[string]string{},
				Records: []modellint.Record{{ID: recordID, Contract: modellint.Contract{
					BusinessRules: []modellint.Reference{{Model: dmnPath, Element: tc.element, Completeness: tc.completeness}},
				}}},
			}
			if tc.model != "" {
				req.Files[dmnPath] = tc.model
			}
			got := dmnLint(t, req)
			if tc.code == "" {
				if len(got) != 0 {
					t.Fatalf("findings = %+v, want none", got)
				}
				return
			}
			if len(got) != 1 || got[0].Category != tc.code || got[0].Severity != "Error" || got[0].FID != recordID ||
				!strings.HasPrefix(got[0].Message, dmnPath+"#"+tc.element+": ") || !strings.Contains(got[0].Message, tc.reason) {
				t.Fatalf("findings = %+v, want %s for %s#%s (%s)", got, tc.code, dmnPath, tc.element, tc.reason)
			}
		})
	}
}

func TestDMNLintRegistryRoundtrip(t *testing.T) {
	const start = `<definitions xmlns="https://www.omg.org/spec/DMN/20230324/MODEL/" xmlns:di="https://www.omg.org/spec/DMN/20230324/DMNDI/" xmlns:v="urn:vendor">`
	const before = start + `<decision id="d" name="Approve invoice"><extensionElements><v:setting b="2" a="1">A &amp; B</v:setting></extensionElements></decision><decision id="removed"/><association id="link"/><di:DMNDI><di:DMNDiagram><di:DMNShape dmnElementRef="d"/><di:DMNShape dmnElementRef="removed"/><di:DMNEdge dmnElementRef="link"/></di:DMNDiagram></di:DMNDI></definitions>`
	const equivalent = start + `<decision id="d"><extensionElements><other:setting xmlns:other="urn:vendor" a="1" b="2"><![CDATA[A & B]]></other:setting></extensionElements></decision><association id="link"/><di:DMNDI><di:DMNDiagram><di:DMNShape dmnElementRef="d"/><di:DMNEdge dmnElementRef="link"/></di:DMNDiagram></di:DMNDI></definitions>`
	const lost = start + `<decision id="d"/><association id="link"/></definitions>`
	req := modellint.Request{
		Files: map[string]string{dmnPath: equivalent}, HeadFiles: map[string][]byte{dmnPath: []byte(before)},
		Records: []modellint.Record{{ID: recordID, Contract: modellint.Contract{
			BusinessRules: []modellint.Reference{{Model: dmnPath, Element: "d"}},
		}}},
		MaintainedBy: "registry",
	}
	if got := dmnLint(t, req); len(got) != 0 {
		t.Fatalf("equivalent extensions and removed element: %+v", got)
	}
	req.Files[dmnPath] = lost
	got := dmnLint(t, req)
	if len(got) != 2 || got[0].Category != "DMN-L005" || got[0].Severity != "Error" || got[0].FID != recordID ||
		!strings.HasPrefix(got[0].Message, dmnPath+"#d: ") || !strings.Contains(got[0].Message, "DMNShape DI was lost, extensionElements changed") ||
		got[1].Category != "DMN-L005" || got[1].Severity != "Error" || got[1].FID != recordID ||
		!strings.HasPrefix(got[1].Message, dmnPath+"#link: ") || !strings.Contains(got[1].Message, "DMNEdge DI was lost") {
		t.Fatalf("metadata findings = %+v", got)
	}
	req.MaintainedBy = "modeler"
	if got := dmnLint(t, req); len(got) != 0 {
		t.Fatalf("modeler mode: %+v", got)
	}
	req.MaintainedBy = "registry"
	req.HeadFiles = nil
	if got := dmnLint(t, req); len(got) != 0 {
		t.Fatalf("no baseline: %+v", got)
	}
}
