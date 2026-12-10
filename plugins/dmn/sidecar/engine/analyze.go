package engine

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

const MaxCells = 50000
const MaxFindings = 500
const Version = "0.1.0-rc.2"

type Case struct {
	ID     string         `json:"id"`
	Inputs map[string]any `json:"inputs"`
}
type Finding struct {
	Code    string         `json:"code"`
	Line    int            `json:"line"`
	Kind    string         `json:"kind"`
	Inputs  map[string]any `json:"inputs,omitempty"`
	Rules   []string       `json:"rules,omitempty"`
	Message string         `json:"message"`
}
type CaseResult struct {
	ID    string   `json:"id"`
	Rules []string `json:"rules"`
	Error string   `json:"error,omitempty"`
}
type Report struct {
	SHA256       string       `json:"sha256"`
	Engine       string       `json:"engine"`
	Decision     string       `json:"decision"`
	Status       string       `json:"status"`
	Reasons      []string     `json:"reasons"`
	Diagnostics  []Diagnostic `json:"diagnostics"`
	Cells        int          `json:"cells"`
	Findings     []Finding    `json:"findings"`
	FindingCount int          `json:"finding_count"`
	Truncated    bool         `json:"truncated"`
	HasGap       bool         `json:"-"`
	HasConflict  bool         `json:"-"`
	Cases        []CaseResult `json:"cases"`
	Uncovered    []string     `json:"uncovered_rules"`
}

func (c compiled) hits(vs []value) []int {
	hits := []int{}
	for i, r := range c.rules {
		ok := true
		for j, p := range r {
			if !p.match(vs[j]) {
				ok = false
				break
			}
		}
		if ok {
			hits = append(hits, i)
		}
	}
	return hits
}
func (c compiled) selected(hits []int) []int {
	if c.table.Policy == "FIRST" && len(hits) > 1 {
		return hits[:1]
	}
	return hits
}
func (c compiled) ids(hits []int) []string {
	out := []string{}
	for _, i := range hits {
		out = append(out, c.table.Rules[i].ID)
	}
	return out
}
func (c compiled) inputs(vs []value) map[string]any {
	out := map[string]any{}
	for i, v := range vs {
		out[c.inputNames[i]] = v.raw
	}
	return out
}
func (c compiled) values(inputs map[string]any) ([]value, error) {
	used := make(map[string]bool, len(inputs))
	var vs []value
	for i, name := range c.inputNames {
		raw, ok := inputs[name]
		if ok {
			used[name] = true
		}
		if root, path, qualified := strings.Cut(name, "."); qualified {
			if nested, found := nestedInput(inputs, root, path); found {
				used[root] = true
				if !ok {
					raw, ok = nested, true
				}
			}
		}
		if !ok {
			return nil, fmt.Errorf("missing input %s", name)
		}
		b, e := json.Marshal(raw)
		if e != nil {
			return nil, e
		}
		v, e := literal(string(b))
		if e != nil {
			return nil, e
		}
		if !c.domains[i].match(v) {
			return nil, fmt.Errorf("input %s is outside its domain", name)
		}
		vs = append(vs, v)
	}
	if len(used) != len(inputs) {
		return nil, fmt.Errorf("provide exactly the declared inputs")
	}
	return vs, nil
}
func (c compiled) conflict(h []int) bool {
	if len(h) < 2 {
		return false
	}
	if c.table.Policy == "UNIQUE" {
		return true
	}
	if c.table.Policy != "ANY" {
		return false
	}
	a, _ := json.Marshal(c.outputs[h[0]])
	for _, i := range h[1:] {
		b, _ := json.Marshal(c.outputs[i])
		if string(a) != string(b) {
			return true
		}
	}
	return false
}

// @facet: customization/documents/dmn-analysis
// @facet-role: primary

func Analyze(m Model, id string, cases []Case) (Report, error) {
	r := Report{SHA256: m.Hash, Engine: Version, Decision: id, Status: ClassNotAnalyzed, Reasons: []string{}, Diagnostics: []Diagnostic{}, Findings: []Finding{}, Cases: []CaseResult{}, Uncovered: []string{}}
	d, err := m.Decision(id)
	if invalid, ok := err.(decisionIDError); ok {
		r.Diagnostics = invalid.diagnostics
		r.Reasons = messages(r.Diagnostics)
		return r, nil
	}
	if err != nil {
		return r, err
	}
	c, diagnostics := prepare(m, d)
	r.Diagnostics = diagnostics
	r.Reasons = messages(diagnostics)
	if len(diagnostics) != 0 {
		return r, nil
	}
	r.Status = ClassAnalyzed
	reachable := make([]bool, len(c.rules))
	matched := make([]bool, len(c.rules))
	covered := make([]bool, len(c.rules))
	witnesses := make([]map[string]any, len(c.rules))
	add := func(f Finding) {
		r.FindingCount++
		if len(r.Findings) < MaxFindings {
			r.Findings = append(r.Findings, f)
		} else {
			r.Truncated = true
		}
	}
	var walk func([]value, int)
	walk = func(vs []value, n int) {
		if n < len(c.cells) {
			for _, v := range c.cells[n] {
				walk(append(vs, v), n+1)
			}
			return
		}
		r.Cells++
		h := c.hits(vs)
		if len(h) == 0 && len(c.defaults) == 0 {
			r.HasGap = true
			add(Finding{Code: codeGap, Line: d.diagnostic(codeGap, c.table.location, "").Line, Kind: "gap", Inputs: c.inputs(vs), Message: "No rule matches this input cell; expected output requires a business decision."})
		}
		if c.conflict(h) {
			r.HasConflict = true
			add(Finding{Code: codeConflict, Line: d.diagnostic(codeConflict, c.table.location, "").Line, Kind: "conflict", Inputs: c.inputs(vs), Rules: c.ids(h), Message: "Matches violate the hit policy."})
		}
		for _, i := range h {
			matched[i] = true
		}
		for _, i := range c.selected(h) {
			reachable[i] = true
			if witnesses[i] == nil {
				witnesses[i] = c.inputs(vs)
			}
		}
	}
	walk(nil, 0)
	for i, rul := range c.table.Rules {
		if !reachable[i] {
			kind, code := "unreachable", codeUnreachable
			if matched[i] {
				kind, code = "shadowed", codeShadowed
			}
			add(Finding{Code: code, Line: d.diagnostic(code, rul.location, "").Line, Kind: kind, Rules: []string{rul.ID}, Message: "This rule cannot contribute an output in the declared domain."})
		}
	}
	if len(cases) > 10000 {
		return r, fmt.Errorf("at most 10000 cases")
	}
	for _, cs := range cases {
		cr := CaseResult{ID: cs.ID, Rules: []string{}}
		vs, e := c.values(cs.Inputs)
		if e != nil {
			cr.Error = e.Error()
		} else {
			h := c.hits(vs)
			cr.Rules = c.ids(c.selected(h))
			if c.conflict(h) {
				cr.Error = "hit policy conflict"
			} else {
				for _, i := range c.selected(h) {
					covered[i] = true
				}
			}
		}
		r.Cases = append(r.Cases, cr)
	}
	for i, rule := range c.table.Rules {
		if reachable[i] && !covered[i] {
			r.Uncovered = append(r.Uncovered, rule.ID)
			add(Finding{Code: codeUncovered, Line: d.diagnostic(codeUncovered, rule.location, "").Line, Kind: "uncovered", Rules: []string{rule.ID}, Inputs: witnesses[i], Message: "No supplied scenario covers this reachable rule; candidate only, not a test proof."})
		}
	}
	return r, nil
}

type Evaluation struct {
	SHA256   string   `json:"sha256"`
	Decision string   `json:"decision"`
	Rules    []string `json:"rules"`
	Outputs  [][]any  `json:"outputs"`
}

func Evaluate(m Model, id string, inputs map[string]any) (Evaluation, error) {
	out := Evaluation{SHA256: m.Hash, Decision: id, Rules: []string{}, Outputs: [][]any{}}
	d, e := m.Decision(id)
	if e != nil {
		return out, e
	}
	c, diagnostics := compile(m, d)
	if len(diagnostics) != 0 {
		return out, errors.New(strings.Join(messages(diagnostics), "; "))
	}
	vs, e := c.values(inputs)
	if e != nil {
		return out, e
	}
	h := c.hits(vs)
	if c.conflict(h) {
		return out, fmt.Errorf("hit policy conflict: %v", c.ids(h))
	}
	h = c.selected(h)
	out.Rules = c.ids(h)
	if len(h) == 0 && len(c.defaults) != 0 {
		out.Outputs = append(out.Outputs, c.defaults)
	}
	if c.table.Policy == "ANY" && len(h) > 1 {
		h = h[:1]
	}
	for _, i := range h {
		out.Outputs = append(out.Outputs, c.outputs[i])
	}
	return out, nil
}
