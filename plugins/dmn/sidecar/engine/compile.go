package engine

import (
	"encoding/xml"
	"fmt"
	"strings"
)

type compiled struct {
	work       int
	table      *Table
	inputNames []string
	domains    []predicate
	cells      [][]value
	rules      [][]predicate
	outputs    [][]any
	defaults   []any
}

func prepare(m Model, d Decision) (compiled, []Diagnostic) {
	c, diagnostics := compile(m, d)
	if len(diagnostics) != 0 {
		return c, diagnostics
	}
	total := 1
	for _, vs := range c.cells {
		if len(vs) > MaxCells/total {
			return c, []Diagnostic{d.diagnostic(codeBudget, c.table.location, fmt.Sprintf("The input partition exceeds %d cells.", MaxCells))}
		}
		total *= len(vs)
	}
	if c.work > 5000000/total {
		return c, []Diagnostic{d.diagnostic(codeBudget, c.table.location, "Analysis exceeds 5000000 predicate evaluations.")}
	}
	return c, []Diagnostic{}
}

// @facet: customization/documents/dmn-analysis
// @facet-role: related

func compile(m Model, d Decision) (compiled, []Diagnostic) {
	c := compiled{table: d.Table}
	if len(d.Diagnostics) > 0 {
		return c, d.Diagnostics
	}
	reject := func(code string, location sourceLocation, message string) (compiled, []Diagnostic) {
		return c, []Diagnostic{d.diagnostic(code, location, message)}
	}
	t := c.table
	if t == nil {
		return reject(codeNoLogic, d.location, "The decision has no logic to analyze.")
	}
	switch t.Policy {
	case "UNIQUE", "ANY", "FIRST", "COLLECT":
	default:
		return reject(codePolicy, t.location, fmt.Sprintf("The hit policy %q is unsupported.", t.Policy))
	}
	if t.Aggregation != "" {
		return reject(codeAggregation, t.location, "Table aggregation is unsupported.")
	}
	switch {
	case len(t.Inputs) > 12 || len(t.Rules) > 1000:
		return reject(codeTableShape, t.location, "Table analysis supports at most 12 inputs and 1000 rules.")
	case len(t.Inputs) == 0:
		return reject(codeNoInputs, t.location, "The table has no inputs.")
	case len(t.Outputs) == 0:
		return reject(codeNoOutputs, t.location, "The table has no outputs.")
	}
	for _, in := range t.Inputs {
		if strings.TrimSpace(in.Expression.Text) == "" {
			return reject(codeEmptyInput, in.Expression.location, "The input expression is empty.")
		}
	}
	if len(t.Rules) == 0 {
		return reject(codeNoRules, t.location, "The table has no rules yet.")
	}

	inputs := make([]column, 0, len(t.Inputs))
	names := map[string]bool{}
	for _, in := range t.Inputs {
		exp := in.Expression
		name := strings.TrimSpace(exp.Text)
		if !isInputName(name) || names[name] {
			return reject(codeInputName, exp.location, "Input expressions must be distinct FEEL names.")
		}
		names[name] = true
		c.inputNames = append(c.inputNames, name)
		ref := exp.typeName
		if ref.Local == "" {
			ref.Local = exp.Type
		}
		col, problem := m.column(ref, false)
		if problem != nil {
			return reject(problem.code, exp.location, problem.message)
		}
		if in.Values.location.element == "inputValues" {
			domain, err := unary(in.Values.Text, col.typ)
			if err != nil {
				return reject(codeDomain, in.Values.location, fmt.Sprintf("Unsupported input domain: %s.", err))
			}
			col.domain = intersect(col.domain, domain)
		}
		inputs = append(inputs, col)
		c.domains = append(c.domains, col.domain)
	}

	outputs := make([]column, 0, len(t.Outputs))
	names = map[string]bool{}
	for _, o := range t.Outputs {
		if names[o.Name] || len(t.Outputs) > 1 && o.Name == "" {
			return reject(codeOutputName, o.location, "A table with multiple outputs requires distinct nonempty output names.")
		}
		names[o.Name] = true
		ref := o.typeName
		if ref.Local == "" {
			ref.Local = o.Type
		}
		col, problem := m.column(ref, true)
		if problem != nil {
			return reject(problem.code, o.location, problem.message)
		}
		if o.values != nil {
			// With no declared type, output values may still enumerate supported literals.
			domain, err := unary(o.values.Text, col.typ)
			if err != nil {
				return reject(codeDomain, o.values.location, fmt.Sprintf("Unsupported output domain: %s.", err))
			}
			col.domain = intersect(col.domain, domain)
		}
		if o.Default != nil {
			v, err := col.output(o.Default.Text)
			if err != nil {
				return reject(codeOutput, o.Default.location, err.Error())
			}
			c.defaults = append(c.defaults, v)
		}
		outputs = append(outputs, col)
	}
	if len(c.defaults) != 0 && len(c.defaults) != len(outputs) {
		return reject(codeOutput, t.location, "A table with default outputs requires a default in every output column.")
	}

	ids := map[string]bool{}
	for _, r := range t.Rules {
		if r.ID == "" || ids[r.ID] {
			return reject(codeRuleID, r.location, "The rule needs a unique, nonempty ID within its table.")
		}
		ids[r.ID] = true
		if len(r.Inputs) != len(inputs) || len(r.Outputs) != len(outputs) {
			return reject(codeArity, r.location, fmt.Sprintf("Rule %q has a different number of entries than the table has columns.", r.ID))
		}
		row := make([]predicate, 0, len(inputs))
		for i, in := range r.Inputs {
			p, err := unary(in.Text, inputs[i].typ)
			if err != nil {
				return reject(codeUnary, in.location, fmt.Sprintf("Unsupported input entry in rule %q: %s.", r.ID, err))
			}
			row = append(row, p)
			c.work += max(1, len(p.bounds))
		}
		c.rules = append(c.rules, row)
		result := make([]any, 0, len(outputs))
		for i, o := range r.Outputs {
			v, err := outputs[i].output(o.Text)
			if err != nil {
				return reject(codeOutput, o.location, err.Error())
			}
			result = append(result, v)
		}
		c.outputs = append(c.outputs, result)
	}
	for i, col := range inputs {
		bounds := append([]value{}, col.domain.bounds...)
		for _, r := range c.rules {
			bounds = append(bounds, r[i].bounds...)
		}
		vs, err := col.representatives(bounds)
		if err != nil {
			return reject(codeDomain, t.Inputs[i].Values.location, fmt.Sprintf("Cannot partition input %q: %s.", c.inputNames[i], err))
		}
		c.cells = append(c.cells, vs)
	}
	return c, nil
}

type column struct {
	typ     string
	domain  predicate
	integer bool
}

type columnProblem struct {
	code    string
	message string
}

// @facet: customization/documents/dmn-analysis
// @facet-role: related

func (m Model) column(ref xml.Name, output bool) (column, *columnProblem) {
	var constraints []string
	visited := map[string]bool{}
	resolved := ref
	unsupported := func() *columnProblem {
		return &columnProblem{codeType, fmt.Sprintf("The type %q cannot be resolved to a supported scalar.", ref.Local)}
	}
	for {
		typ := resolved.Local
		definition, defined := m.types[typ]
		// Explicit FEEL names and the canonical number type keep their built-in meaning.
		if !defined || typ == "number" || feelNamespace(resolved.Space) {
			break
		}
		if definition == nil || visited[typ] || definition.child("itemComponent") != nil ||
			definition.child("functionItem") != nil || definition.attr("isCollection") == "true" ||
			definition.attr("isCollection") == "1" {
			return column{}, unsupported()
		}
		visited[typ] = true
		for _, name := range []string{"allowedValues", "typeConstraint"} {
			if constraint := definition.child(name); constraint != nil {
				if language := constraint.attr("expressionLanguage"); language != "" && !feelNamespace(language) {
					return column{}, &columnProblem{codeLanguage, fmt.Sprintf("The constraint on type %q requires FEEL.", typ)}
				}
				constraints = append(constraints, readText(constraint, definition.location()).Text)
			}
		}
		base := definition.typeName
		if child := definition.child("typeRef"); base.Local == "" && child != nil {
			base = child.typeName
		}
		if base.Local == "" {
			return column{}, &columnProblem{codeType, fmt.Sprintf("The type %q has no supported base type.", typ)}
		}
		resolved = base
	}
	typ := resolved.Local
	integer := typ == "integer" || typ == "long"
	if integer || typ == "double" {
		typ = "number"
	}
	if !scalarType(typ) && !(output && typ == "") {
		return column{}, unsupported()
	}
	domain, _ := unary("-", typ)
	if integer {
		domain = predicate{match: func(v value) bool { return v.num != nil && v.num.IsInt() }}
	}
	for _, text := range constraints {
		p, err := unary(text, typ)
		if err != nil {
			return column{}, &columnProblem{codeDomain, fmt.Sprintf("Unsupported constraint on type %q: %s.", ref.Local, err)}
		}
		domain = intersect(domain, p)
	}
	return column{typ: typ, domain: domain, integer: integer}, nil
}

func (c column) output(text string) (any, error) {
	v, err := literal(text)
	if err != nil {
		return nil, fmt.Errorf("Unsupported output: %s.", err)
	}
	if !c.domain.match(v) {
		return nil, fmt.Errorf("Output %q is outside the declared type or domain.", strings.TrimSpace(text))
	}
	if v.num != nil {
		v = number(v.num)
	}
	return v.raw, nil
}
