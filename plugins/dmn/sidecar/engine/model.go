// Package engine analyzes a deliberately bounded DMN decision-table subset.
package engine

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"fmt"
	"strings"
)

type Model struct {
	Hash      string     `json:"sha256"`
	Decisions []Decision `json:"decisions"`
	Notes     []Note     `json:"notes"`

	types map[string]*element
}

type Note struct {
	Kind  string `json:"kind"`
	ID    string `json:"id,omitempty"`
	Owner string `json:"owner,omitempty"`
	Line  int    `json:"line"`
	Text  string `json:"text"`
}

const (
	ClassShown       = "shown"
	ClassAnalyzed    = "analyzed"
	ClassNotAnalyzed = "not-analyzed"
)

type Decision struct {
	ID          string       `json:"id"`
	Name        string       `json:"name"`
	Table       *Table       `json:"table,omitempty"`
	Unsupported []string     `json:"unsupported"`
	Diagnostics []Diagnostic `json:"diagnostics"`
	Expression  *Expression  `json:"expression,omitempty"`
	Class       string       `json:"class,omitempty"`

	location sourceLocation
}

type Expression struct {
	Kind string `json:"kind"`
	Text string `json:"text"`
}

type Table struct {
	ID          string   `json:"id"`
	Policy      string   `json:"hit_policy"`
	Aggregation string   `json:"-"`
	Inputs      []Input  `json:"inputs"`
	Outputs     []Output `json:"outputs"`
	Rules       []Rule   `json:"rules"`

	location sourceLocation
}

type Input struct {
	Label      string          `json:"label"`
	Expression InputExpression `json:"expression"`
	Values     Text            `json:"values"`
}

type InputExpression struct {
	Text string `json:"text"`
	Type string `json:"type"`

	location sourceLocation
	typeName xml.Name
}

func readExpression(node *element, fallback sourceLocation) InputExpression {
	if node == nil {
		return InputExpression{location: fallback}
	}
	text := readText(node, fallback)
	return InputExpression{Text: text.Text, Type: node.attr("typeRef"), location: text.location, typeName: node.typeName}
}

type Output struct {
	Name    string `json:"name"`
	Type    string `json:"type"`
	Default *Text  `json:"default,omitempty"`

	location sourceLocation
	typeName xml.Name
	values   *Text
}

type Text struct {
	Text string `json:"text"`

	location sourceLocation
}

type Rule struct {
	ID      string `json:"id"`
	Inputs  []Text `json:"inputs"`
	Outputs []Text `json:"outputs"`

	location sourceLocation
}

// @facet: customization/documents/dmn-analysis
// @facet-role: primary

// Parse reads DMN definitions and records structural problems per decision.
func Parse(data string) (Model, error) {
	root, notes, err := readDefinitions(data)
	if err != nil {
		return Model{}, err
	}
	sum := sha256.Sum256([]byte(data))
	m := Model{
		Hash: hex.EncodeToString(sum[:]), Decisions: []Decision{}, Notes: notes,
		types: make(map[string]*element),
	}
	ids := map[string]int{}
	for _, node := range root.children {
		switch node.name {
		case "decision":
			ids[node.attr("id")]++
		case "itemDefinition":
			if name := node.attr("name"); name != "" {
				if _, exists := m.types[name]; exists {
					m.types[name] = nil
				} else {
					m.types[name] = node
				}
			}
		}
	}
	for _, node := range root.children {
		if node.name != "decision" {
			continue
		}
		d := readDecision(node, ids)
		// Definitions supply defaults for every expression in the model.
		if d.Table != nil && len(d.Diagnostics) == 0 {
			checkLanguage(&d, root, d.Table.location)
		}
		d.Unsupported = messages(d.Diagnostics)
		m.Decisions = append(m.Decisions, d)
	}
	return m, nil
}

// Inspect classifies every decision without evaluating cases or enumerating findings.
func Inspect(m Model) Model {
	m.Decisions = append(make([]Decision, 0, len(m.Decisions)), m.Decisions...)
	for i := range m.Decisions {
		d := &m.Decisions[i]
		_, d.Diagnostics = prepare(m, *d)
		d.Unsupported = messages(d.Diagnostics)
		switch {
		case len(d.Diagnostics) == 0:
			d.Class = ClassAnalyzed
		case d.Table == nil && d.Expression == nil && len(d.Diagnostics) == 1 && d.Diagnostics[0].Code == codeNoLogic:
			d.Class = ClassShown
		default:
			d.Class = ClassNotAnalyzed
		}
	}
	return m
}

func (m Model) Decision(id string) (Decision, error) {
	var invalid decisionIDError
	for _, d := range m.Decisions {
		if d.ID != id {
			continue
		}
		if len(d.Diagnostics) == 0 || d.Diagnostics[0].Code != codeDecisionID {
			return d, nil
		}
		invalid.diagnostics = append(invalid.diagnostics, d.Diagnostics[0])
	}
	if len(invalid.diagnostics) != 0 {
		return Decision{}, invalid
	}
	return Decision{}, fmt.Errorf("decision %q does not exist", id)
}

type decisionIDError struct {
	diagnostics []Diagnostic
}

func (e decisionIDError) Error() string {
	return e.diagnostics[0].Message
}

func readDecision(node *element, ids map[string]int) Decision {
	d := Decision{
		ID: node.attr("id"), Name: node.attr("name"), location: node.location(),
		Diagnostics: []Diagnostic{},
	}
	if d.ID == "" || ids[d.ID] != 1 {
		d.reject(codeDecisionID, d.location, "The decision needs a unique, nonempty ID.")
	}
	var logic *element
	var unknown *element
	for _, child := range node.children {
		switch {
		case noteElement(child.name):
			continue
		case child.name == "decisionTable" || expressionElement(child.name):
			if logic == nil {
				logic = child
			} else {
				d.reject(codeLogicCount, child.location(), "The decision declares more than one logic element.")
			}
			if child.name == "decisionTable" && d.Table == nil {
				d.Table = readTable(child)
			}
		default:
			if _, allowed := tableChildren["decision"][child.name]; !allowed && unknown == nil {
				unknown = child
			}
		}
	}
	if d.Table != nil {
		checkLanguage(&d, node, node.location())
		validateChildren(&d, node)
		return d
	}
	if logic == nil {
		logic = unknown
	}
	if logic == nil {
		d.reject(codeNoLogic, d.location, "The decision has no logic to analyze.")
	} else {
		d.Expression = &Expression{Kind: logic.name, Text: logic.expressionText()}
		d.reject(codeNonTable, logic.location(), "Only decision tables are analyzed. This decision uses "+logic.name+".")
	}
	return d
}

func readTable(node *element) *Table {
	t := &Table{
		ID: node.attr("id"), Policy: node.attr("hitPolicy"), Aggregation: node.attr("aggregation"),
		Inputs: []Input{}, Outputs: []Output{}, Rules: []Rule{}, location: node.location(),
	}
	if t.Policy == "" {
		t.Policy = "UNIQUE"
	}
	for _, child := range node.children {
		switch child.name {
		case "input":
			exp := child.child("inputExpression")
			in := Input{Label: child.attr("label"), Expression: readExpression(exp, child.location())}
			in.Values = readText(child.child("inputValues"), child.location())
			t.Inputs = append(t.Inputs, in)
		case "output":
			o := Output{Name: child.attr("name"), Type: child.attr("typeRef"), typeName: child.typeName, location: child.location()}
			if v := child.child("defaultOutputEntry"); v != nil {
				text := readText(v, o.location)
				o.Default = &text
			}
			if v := child.child("outputValues"); v != nil {
				text := readText(v, o.location)
				o.values = &text
			}
			t.Outputs = append(t.Outputs, o)
		case "rule":
			r := Rule{ID: child.attr("id"), Inputs: []Text{}, Outputs: []Text{}, location: child.location()}
			for _, entry := range child.children {
				switch entry.name {
				case "inputEntry":
					r.Inputs = append(r.Inputs, readText(entry, r.location))
				case "outputEntry":
					r.Outputs = append(r.Outputs, readText(entry, r.location))
				}
			}
			t.Rules = append(t.Rules, r)
		}
	}
	return t
}

func readText(node *element, fallback sourceLocation) Text {
	if node == nil {
		return Text{location: fallback}
	}
	text := ""
	if child := node.child("text"); child != nil {
		text = child.content.String()
	}
	return Text{Text: text, location: node.location()}
}

func checkLanguage(d *Decision, node *element, at sourceLocation) {
	for _, attribute := range []string{"expressionLanguage", "typeLanguage"} {
		if language := node.attr(attribute); language != "" && !feelNamespace(language) {
			d.reject(codeLanguage, at, fmt.Sprintf("The %s %q is unsupported; table analysis requires FEEL.", attribute, language))
		}
	}
}

func validateChildren(d *Decision, parent *element) {
	counts := map[string]int{}
	for _, child := range parent.children {
		if noteElement(child.name) || parent.name == "decision" && (expressionElement(child.name) || child.name == "decisionTable" && counts[child.name] > 0) {
			continue
		}
		repeated, allowed := tableChildren[parent.name][child.name]
		if !allowed {
			d.reject(codeElement, child.location(), fmt.Sprintf("The DMN element %q is unsupported inside %s.", child.name, parent.name))
			continue
		}
		counts[child.name]++
		if !repeated && counts[child.name] > 1 {
			d.reject(codeElement, child.location(), fmt.Sprintf("Only one %s is supported inside %s.", child.name, parent.name))
			continue
		}
		if strings.TrimSpace(child.content.String()) != "" && child.name != "text" && child.name != "annotationEntry" {
			d.reject(codeElement, child.location(), fmt.Sprintf("Unexpected text inside %s.", child.name))
		}
		checkLanguage(d, child, child.location())
		validateChildren(d, child)
	}
}

func expressionElement(name string) bool {
	switch name {
	case "literalExpression", "invocation", "context", "list", "relation", "functionDefinition",
		"conditional", "filter", "for", "every", "some":
		return true
	}
	return false
}

// Each entry specifies whether a supported child can occur more than once.
var tableChildren = map[string]map[string]bool{
	"decision": {
		"decisionTable": false, "variable": false, "informationRequirement": true, "knowledgeRequirement": true,
		"authorityRequirement": true, "supportedObjective": true, "impactedPerformanceIndicator": true,
		"decisionMaker": true, "decisionOwner": true, "usingProcess": true, "usingTask": true,
	},
	"informationRequirement": {"requiredInput": false, "requiredDecision": false},
	"knowledgeRequirement":   {"requiredKnowledge": false},
	"authorityRequirement":   {"requiredAuthority": false, "requiredInput": false, "requiredDecision": false},
	"decisionTable":          {"input": true, "output": true, "rule": true, "annotation": true},
	"input":                  {"inputExpression": false, "inputValues": false},
	"output":                 {"outputValues": false, "defaultOutputEntry": false},
	"rule":                   {"inputEntry": true, "outputEntry": true, "annotationEntry": true},
	"inputExpression":        {"text": false},
	"inputValues":            {"text": false},
	"outputValues":           {"text": false},
	"defaultOutputEntry":     {"text": false},
	"inputEntry":             {"text": false},
	"outputEntry":            {"text": false},
	"annotationEntry":        {"text": false},
}
