// Package transport adapts the pure engine to Atlas sidecar tools.
// @facet: customization/documents/dmn-analysis
// @facet-role: related
package transport

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/facet-framework/atlas/plugins/dmn/sidecar/engine"
)

type Args struct {
	XML      string         `json:"xml"`
	Decision string         `json:"decision"`
	Inputs   map[string]any `json:"inputs"`
	Cases    []engine.Case  `json:"cases"`
}

func decode(raw json.RawMessage, out any) error {
	d := json.NewDecoder(strings.NewReader(string(raw)))
	d.UseNumber()
	return d.Decode(out)
}

// @facet: customization/documents/model-rendering
// @facet-role: related
func Dispatch(tool string, raw json.RawMessage) (any, error) {
	if tool == "facet.lint" {
		return lint(raw)
	}
	if tool != "dmn.inspect" && tool != "dmn.analyze" && tool != "dmn.evaluate" && tool != "dmn.svg" {
		return nil, fmt.Errorf("unknown tool %q", tool)
	}
	var a Args
	if e := decode(raw, &a); e != nil {
		return nil, e
	}
	m, e := engine.Parse(a.XML)
	if e != nil {
		return nil, e
	}
	switch tool {
	case "dmn.inspect":
		return engine.Inspect(m), nil
	case "dmn.svg":
		d, err := m.Decision(a.Decision)
		if err != nil {
			return nil, err
		}
		svg, err := engine.RenderSVG(d)
		if err != nil {
			return nil, err
		}
		return struct {
			ID  string `json:"id"`
			SVG string `json:"svg"`
		}{d.ID, svg}, nil
	case "dmn.analyze":
		return engine.Analyze(m, a.Decision, a.Cases)
	default:
		return engine.Evaluate(m, a.Decision, a.Inputs)
	}
}
