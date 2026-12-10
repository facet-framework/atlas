package transport

import (
	"encoding/json"
	"strings"

	"github.com/facet-framework/atlas/plugins/dmn/sidecar/engine"
	"github.com/facet-framework/atlas/plugins/shared/modellint"
)

const (
	missingModel  = "DMN-L001"
	invalidModel  = "DMN-L002"
	invalidTarget = "DMN-L003"
	claimRejected = "DMN-L004"
	metadataLoss  = "DMN-L005"
)

// @facet: customization/documents/dmn-analysis
// @facet-role: related

func lint(raw json.RawMessage) (modellint.Result, error) {
	var req modellint.Request
	if err := decode(raw, &req); err != nil {
		return modellint.Result{}, err
	}
	return modellint.Lint(req, modellint.Rules{
		References: func(c modellint.Contract) []modellint.Reference { return c.BusinessRules },
		Inspect:    engine.LintIndex,
		Target: func(e modellint.Element) modellint.Check {
			if e.Kind != "decision" || !e.TopLevel || e.Duplicate {
				return modellint.Check{Code: invalidTarget, Reason: "Element does not identify a unique DMN decision"}
			}
			return modellint.Check{}
		},
		Missing: missingModel, Invalid: invalidModel, Roundtrip: metadataLoss,
	}, checkClaim), nil
}

func checkClaim(source string, ref modellint.Reference) modellint.Check {
	model, err := engine.Parse(source)
	if err != nil {
		return modellint.Check{Code: claimRejected, Reason: "Completeness cannot be claimed because decision analysis failed (" + err.Error() + ")"}
	}
	report, err := engine.Analyze(model, ref.Element, nil)
	if err != nil {
		return modellint.Check{Code: claimRejected, Reason: "Completeness cannot be claimed because decision analysis failed (" + err.Error() + ")"}
	}
	var reasons []string
	if report.Status != engine.ClassAnalyzed {
		reasons = append(reasons, "the decision was not analyzed")
	}
	if report.HasGap {
		reasons = append(reasons, "the analysis found a gap (DMN-F001)")
	}
	if report.HasConflict {
		reasons = append(reasons, "the analysis found a conflict (DMN-F002)")
	}
	if len(reasons) > 0 {
		return modellint.Check{Code: claimRejected, Reason: "Completeness cannot be claimed because " + strings.Join(reasons, " and ")}
	}
	return modellint.Check{}
}
