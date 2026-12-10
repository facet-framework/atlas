package engine

import (
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func TestCamundaStyleMealDecision(t *testing.T) {
	source, err := os.ReadFile("testdata/camunda-7-meal.dmn")
	if err != nil {
		t.Fatal(err)
	}
	m := parse(t, string(source))
	d, err := Inspect(m).Decision("meal")
	if err != nil || d.Class != ClassAnalyzed || d.Table == nil || d.Table.ID != "meal-table" {
		t.Fatalf("decision = %+v, error = %v", d, err)
	}
	checkCorpusReport(t, m, d)
	cases := []Case{
		{ID: "small brunch", Inputs: map[string]any{"service": "brunch", "orders": 8}},
		{ID: "large brunch", Inputs: map[string]any{"service": "brunch", "orders": 9}},
		{ID: "dinner", Inputs: map[string]any{"service": "dinner", "orders": 8}},
	}
	report, err := Analyze(m, d.ID, cases)
	if err != nil || report.Status != ClassAnalyzed || report.Cells != 6 || len(report.Findings) != 0 {
		t.Fatalf("report = %+v, error = %v", report, err)
	}
	for i, want := range []struct{ rule, meal string }{
		{"small-brunch", "oatmeal"}, {"large-brunch", "frittata"}, {"any-dinner", "curry"},
	} {
		result, err := Evaluate(m, d.ID, cases[i].Inputs)
		if err != nil || !reflect.DeepEqual(result.Rules, []string{want.rule}) ||
			!reflect.DeepEqual(result.Outputs, [][]any{{want.meal}}) {
			t.Fatalf("case %q: evaluation = %+v, error = %v", cases[i].ID, result, err)
		}
	}
}

func TestCamundaIntegerPartitions(t *testing.T) {
	for _, tc := range []struct {
		name, lower, upper, gap string
		cells                   int
	}{
		{"shared boundary", "&lt;= 8", "&gt; 8", "", 3},
		{"adjacent integers", "&lt;= 8", "&gt;= 9", "", 4},
		{"missing integer", "&lt; 5", "&gt; 5", "5", 3},
		{"negative fractional thresholds", "&lt;= -2.5", "&gt;= -2.1", "", 2},
		{"integer between fractional thresholds", "&lt; -2.5", "&gt; -1.5", "-2", 3},
		{"exact large integers", "&lt;= 9223372036854775806", "&gt;= 9223372036854775807", "", 4},
	} {
		for _, typ := range []string{"integer", "long"} {
			t.Run(typ+"/"+tc.name, func(t *testing.T) {
				source := modelXML("UNIQUE", "-", []string{tc.lower, tc.upper}, []string{"1", "2"})
				source = strings.ReplaceAll(source, `typeRef="number"`, `typeRef="`+typ+`"`)
				m := parse(t, source)
				r := run(t, m, nil)
				if r.Status != ClassAnalyzed || r.Cells != tc.cells || len(r.Uncovered) != 2 {
					t.Fatalf("report = %+v, want %d analyzed cells and two candidates", r, tc.cells)
				}
				var gaps []any
				for _, finding := range r.Findings {
					witness, ok := finding.Inputs["amount"].(json.Number)
					if !ok || strings.Contains(witness.String(), ".") {
						t.Fatalf("expected an integer witness, got %+v", finding)
					}
					result, err := Evaluate(m, "discount", finding.Inputs)
					if err != nil || !slices.Equal(result.Rules, finding.Rules) {
						t.Fatalf("invalid witness %+v: evaluation = %+v, error = %v", finding, result, err)
					}
					if finding.Kind == "gap" {
						gaps = append(gaps, witness)
					}
				}
				var wantGaps []any
				if tc.gap != "" {
					wantGaps = []any{json.Number(tc.gap)}
				}
				if !reflect.DeepEqual(gaps, wantGaps) {
					t.Fatalf("gap witnesses = %v, want %v", gaps, wantGaps)
				}
				if _, err := Evaluate(m, "discount", map[string]any{"amount": 8.5}); err == nil {
					t.Fatal("evaluation accepted a fractional input")
				}
				fractionalOutput := strings.Replace(source, "<text>1</text>", "<text>1.5</text>", 1)
				bad := run(t, parse(t, fractionalOutput), nil)
				if bad.Status != ClassNotAnalyzed || len(bad.Diagnostics) != 1 || bad.Diagnostics[0].Code != codeOutput {
					t.Fatalf("expected a fractional output to be rejected: %+v", bad)
				}
			})
		}
	}
}

func TestCamundaDoubleAndDate(t *testing.T) {
	source := modelXML("UNIQUE", "-", []string{"&lt;= 8", "&gt;= 9"}, []string{"1.5", "2.5"})
	double := strings.ReplaceAll(source, `typeRef="number"`, `typeRef="double"`)
	m := parse(t, double)
	r := run(t, m, nil)
	if r.Status != ClassAnalyzed || r.Cells != 5 || len(r.Findings) != 3 ||
		r.Findings[0].Code != codeGap || r.Findings[0].Inputs["amount"] != json.Number("8.5") {
		t.Fatalf("expected a fractional gap: %+v", r)
	}
	result, err := Evaluate(m, "discount", map[string]any{"amount": 7.5})
	if err != nil || !reflect.DeepEqual(result.Outputs, [][]any{{json.Number("1.5")}}) {
		t.Fatalf("evaluation = %+v, error = %v", result, err)
	}
	for _, tc := range []struct{ element, prefix string }{
		{"inputExpression", "<inputExpression "},
		{"output", `<output name="discount" `},
	} {
		t.Run(tc.element, func(t *testing.T) {
			date := strings.Replace(double, tc.prefix+`typeRef="double"`, tc.prefix+`typeRef="date"`, 1)
			r := run(t, parse(t, date), nil)
			if r.Status != ClassNotAnalyzed || r.Cells != 0 || len(r.Diagnostics) != 1 ||
				r.Diagnostics[0].Code != "DMN-E014" || r.Diagnostics[0].Element != tc.element || r.Diagnostics[0].Line < 1 {
				t.Fatalf("expected DMN-E014 for a date column: %+v", r)
			}
		})
	}
}

func TestQualifiedFEELTypeKeepsItsMeaning(t *testing.T) {
	source := modelXML("UNIQUE", "-", []string{`"tea"`}, []string{"1"})
	source = strings.Replace(source, "<definitions ", `<definitions xmlns:feel="https://www.omg.org/spec/DMN/20230324/FEEL/" `, 1)
	source = strings.Replace(source, "<decision ", `<itemDefinition name="string"><typeRef>number</typeRef></itemDefinition><decision `, 1)
	source = strings.Replace(source, `<inputExpression typeRef="number"`, `<inputExpression typeRef="feel:string"`, 1)
	m := parse(t, source)
	result, err := Evaluate(m, "discount", map[string]any{"amount": "tea"})
	if err != nil || !slices.Equal(result.Rules, []string{"r1"}) {
		t.Fatalf("evaluation = %+v, error = %v", result, err)
	}
}

func TestCamundaTypeNamesRespectItemDefinitions(t *testing.T) {
	for _, typ := range []string{"integer", "long", "double", "string", "boolean", "date"} {
		t.Run(typ, func(t *testing.T) {
			source := modelXML("UNIQUE", "-", []string{"-"}, []string{"1.5"})
			source = strings.ReplaceAll(source, `typeRef="number"`, `typeRef="`+typ+`"`)
			definition := `<itemDefinition name="` + typ + `"><typeRef>number</typeRef><allowedValues><text>[1..2]</text></allowedValues></itemDefinition>`
			source = strings.Replace(source, "<decision ", definition+"<decision ", 1)
			m := parse(t, source)
			result, err := Evaluate(m, "discount", map[string]any{"amount": 1.5})
			if err != nil || !reflect.DeepEqual(result.Outputs, [][]any{{json.Number("1.5")}}) {
				t.Fatalf("evaluation = %+v, error = %v", result, err)
			}
			if _, err := Evaluate(m, "discount", map[string]any{"amount": 0}); err == nil {
				t.Fatal("evaluation ignored the item definition's domain")
			}
			duplicate := run(t, parse(t, strings.Replace(source, definition, definition+definition, 1)), nil)
			if duplicate.Status != ClassNotAnalyzed || len(duplicate.Diagnostics) != 1 || duplicate.Diagnostics[0].Code != codeType {
				t.Fatalf("expected duplicate item definitions to be rejected: %+v", duplicate)
			}
		})
	}
}
