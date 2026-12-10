package engine

import (
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
	"testing"
)

const modelNS15 = "https://www.omg.org/spec/DMN/20230324/MODEL/"

func TestSupportedModelNamespacesAndDiagramMetadata(t *testing.T) {
	for _, ns := range []string{
		"http://www.omg.org/spec/DMN/20180521/MODEL/",
		"https://www.omg.org/spec/DMN/20191111/MODEL/",
		"https://www.omg.org/spec/DMN/20211108/MODEL/",
		modelNS15,
	} {
		t.Run(ns, func(t *testing.T) {
			source := modelXML("UNIQUE", "[0..1]", []string{"-"}, []string{"1"})
			source = strings.Replace(source, modelNS15+`"`, ns+`"
                xmlns:di13="https://www.omg.org/spec/DMN/20191111/DMNDI/"
                xmlns:di14="https://www.omg.org/spec/DMN/20211108/DMNDI/"
                xmlns:di15="https://www.omg.org/spec/DMN/20230324/DMNDI/"
                xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/"
                xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/"`, 1)
			source = strings.Replace(source, "<decisionTable", `<di13:DMNDI><dc:Bounds/></di13:DMNDI>
                <di14:DMNDecisionServiceDividerLine><di:waypoint/></di14:DMNDecisionServiceDividerLine>
                <di15:DMNDI><di:waypoint/></di15:DMNDI><decisionTable`, 1)
			m := parse(t, source)
			d := Inspect(m).Decisions[0]
			if d.Class != ClassAnalyzed || d.Table.ID != "table" || len(d.Diagnostics) != 0 {
				t.Fatal(d)
			}
			checkCorpusReport(t, m, d)
		})
	}
}

func TestDecisionIsolationAndSourceLines(t *testing.T) {
	base := modelXML("UNIQUE", "-", []string{"&lt; 0"}, []string{"1"})
	source := strings.Replace(base, "</definitions>", `
<decision id="literal">
  <literalExpression><text>2 + 2</text></literalExpression>
</decision>
<decision id="invocation">
  <invocation><literalExpression><text>calculate</text></literalExpression><binding><literalExpression><text>42</text></literalExpression></binding></invocation>
</decision>
<decision id="broken">
  <decisionTable>
    <bogus/>
    <anotherUnknown/>
  </decisionTable>
</decision>
<businessKnowledgeModel><unsupportedAtModelLevel/></businessKnowledgeModel>
<decision id="blank"/>
</definitions>`, 1)
	m := parse(t, strings.ReplaceAll(source, "\n", "\r\n"))
	decisions := Inspect(m).Decisions
	if len(decisions) != 5 || decisions[0].Class != ClassAnalyzed || decisions[4].Class != ClassShown {
		t.Fatal(decisions)
	}
	want := []struct {
		index      int
		expression *Expression
		details    []Diagnostic
	}{
		{1, &Expression{Kind: "literalExpression", Text: "2 + 2"}, []Diagnostic{
			{Code: codeNonTable, Decision: "literal", Element: "literalExpression", Line: 3},
		}},
		{2, &Expression{Kind: "invocation", Text: "calculate\n42"}, []Diagnostic{
			{Code: codeNonTable, Decision: "invocation", Element: "invocation", Line: 6},
		}},
		{3, nil, []Diagnostic{
			{Code: codeElement, Decision: "broken", Element: "bogus", Line: 10},
			{Code: codeElement, Decision: "broken", Element: "anotherUnknown", Line: 11},
		}},
	}
	for _, tc := range want {
		d := decisions[tc.index]
		checkCorpusReport(t, m, d)
		if d.Class != ClassNotAnalyzed || !reflect.DeepEqual(d.Expression, tc.expression) || len(d.Diagnostics) != len(tc.details) {
			t.Fatalf("decision %+v, expression %+v", d, d.Expression)
		}
		for i, got := range d.Diagnostics {
			got.Message = ""
			if got != tc.details[i] {
				t.Errorf("diagnostic %+v, want %+v", got, tc.details[i])
			}
		}
	}
	report := run(t, m, nil)
	for _, f := range report.Findings {
		if f.Code == codeGap && f.Line == 1 {
			return
		}
	}
	t.Fatalf("missing located gap: %+v", report.Findings)
}

func TestForeignAndDocumentationSubtreesCannotSupplyLogic(t *testing.T) {
	source := modelXML("UNIQUE", "[0..1]", []string{"-"}, []string{"1"})
	source = strings.Replace(source, "xmlns=", `xmlns:x="urn:foreign" xmlns=`, 1)
	source = strings.Replace(source, `id="discount"`, `x:id="foreign" x:expressionLanguage="javascript" id="discount"`, 1)
	source = strings.Replace(source, `<decisionTable`, `
<description>Business note</description>
<question><decisionTable/></question><allowedAnswers>Yes</allowedAnswers>
<extensionElements><decisionTable/></extensionElements>
<association><sourceRef/><targetRef/><decisionTable/></association>
<informationRequirement><requiredInput href="#some-input"/></informationRequirement>
<informationRequirement><requiredDecision href="#other"/></informationRequirement>
<knowledgeRequirement><requiredKnowledge href="#bkm"/></knowledgeRequirement>
<x:decisionTable><decisionTable/></x:decisionTable>
<decisionTable`, 1)
	source = strings.Replace(source, "<text>amount</text>", `<x:text>wrong</x:text><text>amount</text>`, 1)
	source = strings.Replace(source, "</definitions>", `<textAnnotation id="a"><text>Review this</text></textAnnotation><x:decision id="foreign"/></definitions>`, 1)
	m := parse(t, source)
	d := Inspect(m).Decisions[0]
	if len(m.Decisions) != 1 || d.ID != "discount" || d.Class != ClassAnalyzed ||
		len(d.Table.Inputs) != 1 || d.Table.Inputs[0].Expression.Text != "amount" {
		t.Fatalf("unexpected inspect result: %+v", d)
	}
	wantNotes := []Note{
		{Kind: "description", Owner: "discount", Line: 2, Text: "Business note"},
		{Kind: "textAnnotation", ID: "a", Owner: "m", Line: 10, Text: "Review this"},
	}
	if !reflect.DeepEqual(m.Notes, wantNotes) {
		t.Fatalf("notes %+v, want %+v", m.Notes, wantNotes)
	}
}

func TestValidDefinitionsWithLocalStructuralErrors(t *testing.T) {
	// Repeated, missing and blank IDs do not hide a neighboring decision.
	source := `<!DOCTYPE definitions SYSTEM "unused.dtd">
<definitions xmlns="` + modelNS15 + `"><decision id="ambiguous"/><decision id="ambiguous"/>
<decision/><decision id="two"><decisionTable/><decisionTable/></decision>`
	for i := 0; i < 130; i++ {
		source += fmt.Sprintf("<decision id=\"draft%d\"/>", i)
	}
	source += strings.Repeat("<extensionElements>", 70) + strings.Repeat("</extensionElements>", 70) + "</definitions>"
	parsed := parse(t, source)
	m := Inspect(parsed)
	if len(m.Decisions) != 134 {
		t.Fatal(len(m.Decisions))
	}
	for i, code := range []string{codeDecisionID, codeDecisionID, codeDecisionID, codeLogicCount} {
		d := m.Decisions[i]
		if d.Class != ClassNotAnalyzed || len(d.Diagnostics) == 0 || d.Diagnostics[0].Code != code {
			t.Fatal(i, d)
		}
	}
	if m.Decisions[133].Class != ClassShown {
		t.Fatal(m.Decisions[133])
	}
	for _, d := range m.Decisions[:3] {
		checkCorpusReport(t, parsed, d)
	}
	report, err := Analyze(parsed, "ambiguous", nil)
	if err != nil || len(report.Diagnostics) != 2 {
		t.Fatal(report, err)
	}
}

func TestSimpleTypesAndDefaults(t *testing.T) {
	source := modelXML("FIRST", "[0..10]", []string{"&lt; 2", "&gt; 6"}, []string{"1", "2"})
	source = strings.Replace(source, "<definitions ", `<definitions xmlns:local="urn:test" xmlns:feel="https://www.omg.org/spec/DMN/20230324/FEEL/" `, 1)
	source = strings.Replace(source, "<decision ", `
<itemDefinition name="Base"><typeRef>feel:number</typeRef><allowedValues><text>[1..5]</text></allowedValues></itemDefinition>
<itemDefinition name="Amount"><typeRef>local:Base</typeRef></itemDefinition>
<itemDefinition name="Result"><typeRef>number</typeRef></itemDefinition>
<itemDefinition name="Unused" isCollection="true"><typeRef>number</typeRef></itemDefinition>
<decision `, 1)
	source = strings.Replace(source, `typeRef="number"><text>amount`, `typeRef="local:Amount"><text>amount`, 1)
	source = strings.Replace(source, `name="discount" typeRef="number"/>`, `name="discount" typeRef="Result">
<defaultOutputEntry><text>0</text></defaultOutputEntry></output>`, 1)
	m := parse(t, source)
	d := Inspect(m).Decisions[0]
	report := run(t, m, []Case{{ID: "hit", Inputs: map[string]any{"amount": 1}}})
	if d.Class != ClassAnalyzed || d.Table.Inputs[0].Expression.Type != "local:Amount" ||
		report.Status != ClassAnalyzed || len(report.Findings) != 1 ||
		report.Findings[0].Code != codeUnreachable || !reflect.DeepEqual(report.Findings[0].Rules, []string{"r2"}) {
		t.Fatalf("decision %+v; report %+v", d, report)
	}
	result, err := Evaluate(m, d.ID, map[string]any{"amount": 5})
	if err != nil || len(result.Rules) != 0 || !reflect.DeepEqual(result.Outputs, [][]any{{json.Number("0")}}) {
		t.Fatal(result, err)
	}
	if _, err := Evaluate(m, d.ID, map[string]any{"amount": 6}); err == nil {
		t.Fatal("accepted a value outside the item definition's domain")
	}
	for _, tc := range []struct {
		from, to, code, element string
	}{
		{`typeRef="local:Amount"`, `typeRef="Unused"`, codeType, "inputExpression"},
		{"<typeRef>local:Base</typeRef>", "<typeRef>Amount</typeRef>", codeType, "inputExpression"},
		{"<text>0</text></defaultOutputEntry>", "<text>unbound</text></defaultOutputEntry>", codeOutput, "defaultOutputEntry"},
	} {
		r := run(t, parse(t, strings.Replace(source, tc.from, tc.to, 1)), nil)
		if r.Status != ClassNotAnalyzed || len(r.Diagnostics) != 1 || r.Diagnostics[0].Code != tc.code ||
			r.Diagnostics[0].Element != tc.element || r.Diagnostics[0].Line < 1 || r.Cells != 0 {
			t.Fatal(r)
		}
	}
}

func TestImplicitStringAndBooleanDomains(t *testing.T) {
	for _, tc := range []struct {
		typ, entry string
		missing    any
	}{
		{"string", "\"\"", "_"},
		{"boolean", "true", false},
	} {
		t.Run(tc.typ, func(t *testing.T) {
			source := modelXML("UNIQUE", "-", []string{tc.entry}, []string{"1"})
			source = strings.Replace(source, `typeRef="number"><text>amount`, `typeRef="`+tc.typ+`"><text>amount`, 1)
			source = strings.Replace(source, "<inputValues><text>-</text></inputValues>", "", 1)
			report := run(t, parse(t, source), nil)
			if report.Status != ClassAnalyzed || report.Cells != 2 || len(report.Findings) != 2 ||
				report.Findings[0].Code != codeGap || report.Findings[0].Inputs["amount"] != tc.missing {
				t.Fatal(report)
			}
		})
	}
}

func TestUnsupportedPoliciesAndAggregation(t *testing.T) {
	for _, policy := range []string{"PRIORITY", "RULE ORDER", "OUTPUT ORDER", "COLLECT"} {
		t.Run(policy, func(t *testing.T) {
			source := modelXML(policy, "-", []string{"-"}, []string{"1"})
			want := codePolicy
			if policy == "COLLECT" {
				source = strings.Replace(source, `hitPolicy="COLLECT"`, `hitPolicy="COLLECT" aggregation="SUM"`, 1)
				want = codeAggregation
			}
			m := parse(t, source)
			d := Inspect(m).Decisions[0]
			if d.Table == nil || d.Table.Policy != policy || d.Class != ClassNotAnalyzed ||
				len(d.Diagnostics) != 1 || d.Diagnostics[0].Code != want {
				t.Fatal(d)
			}
			checkCorpusReport(t, m, d)
		})
	}
}
