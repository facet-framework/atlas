package main

import (
	"encoding/json"

	"github.com/facet-framework/atlas/plugins/bpmn/sidecar/diagram"
	"github.com/facet-framework/atlas/plugins/shared/modellint"
)

const (
	missingModel  = "BPMN-L001"
	invalidModel  = "BPMN-L002"
	invalidTarget = "BPMN-L003"
	laneTarget    = "BPMN-L004"
	metadataLoss  = "BPMN-L005"
)

// @facet: customization/documents/bpmn-plugin
// @facet-role: related

func lint(raw json.RawMessage) (modellint.Result, error) {
	var req modellint.Request
	if err := json.Unmarshal(raw, &req); err != nil {
		return modellint.Result{}, err
	}
	return modellint.Lint(req, modellint.Rules{
		References: func(c modellint.Contract) []modellint.Reference { return c.Processes },
		Inspect:    diagram.LintIndex,
		Target: func(e modellint.Element) modellint.Check {
			if e.Kind == "lane" && !e.Duplicate {
				return modellint.Check{Code: laneTarget, Reason: "A BPMN lane is not a process reference target"}
			}
			if e.Duplicate || !diagram.IsProcessTarget(e.Kind) {
				return modellint.Check{Code: invalidTarget, Reason: "Element does not identify a unique BPMN process, participant, subprocess or flow node"}
			}
			return modellint.Check{}
		},
		Missing: missingModel, Invalid: invalidModel, Roundtrip: metadataLoss,
	}, nil), nil
}
