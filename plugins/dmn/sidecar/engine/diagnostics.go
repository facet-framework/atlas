package engine

// Stable diagnostic and finding codes emitted by the DMN sidecar.
const (
	codeNoLogic     = "DMN-E001" // The decision declares no logic.
	codeNonTable    = "DMN-E002" // The decision uses a non-table expression.
	codeElement     = "DMN-E003" // An unsupported or misplaced DMN element occurs in the decision.
	codePolicy      = "DMN-E004" // The hit policy is outside the supported set.
	codeAggregation = "DMN-E005" // The table declares an unsupported aggregation.
	codeLanguage    = "DMN-E006" // The decision uses a language other than FEEL.
	codeDecisionID  = "DMN-E007" // The decision ID is missing or ambiguous.
	codeLogicCount  = "DMN-E008" // The decision declares more than one logic element.
	codeTableShape  = "DMN-E009" // The table exceeds the supported input or rule count.
	codeOutputName  = "DMN-E010" // Output names are ambiguous.
	codeRuleID      = "DMN-E011" // The rule ID is missing or ambiguous within its table.
	codeArity       = "DMN-E012" // A rule has a different number of entries than the table has columns.
	codeInputName   = "DMN-E013" // An input expression is not a distinct FEEL name.
	codeType        = "DMN-E014" // An input or output type cannot be resolved to a supported scalar.
	codeUnary       = "DMN-E015" // A rule input entry uses an unsupported unary test.
	codeOutput      = "DMN-E016" // A rule or default output is not a supported literal for its column.
	codeDomain      = "DMN-E017" // An input or output domain cannot be interpreted.
	codeBudget      = "DMN-E018" // The analysis exceeds a partition or work limit.
	codeNoRules     = "DMN-E019" // The table has no rules.
	codeNoInputs    = "DMN-E020" // The table has no inputs.
	codeEmptyInput  = "DMN-E021" // An input expression is missing or empty.
	codeNoOutputs   = "DMN-E022" // The table has no outputs.
	codeGap         = "DMN-F001" // No rule or default supplies an output for an input cell.
	codeConflict    = "DMN-F002" // Matching rules violate the hit policy.
	codeUnreachable = "DMN-F003" // A rule matches no cell in the input domain.
	codeShadowed    = "DMN-F004" // An earlier rule always takes precedence over this rule.
	codeUncovered   = "DMN-F005" // The supplied scenarios do not cover a reachable rule.
)

type Diagnostic struct {
	Code     string `json:"code"`
	Decision string `json:"decision"`
	Element  string `json:"element"`
	Line     int    `json:"line"`
	Message  string `json:"message"`
}

type sourceLocation struct {
	element string
	line    int
}

func (d Decision) diagnostic(code string, at sourceLocation, message string) Diagnostic {
	if at.line == 0 {
		at = d.location
	}
	if at.line == 0 {
		at = sourceLocation{element: "decision", line: 1}
	}
	return Diagnostic{Code: code, Decision: d.ID, Element: at.element, Line: at.line, Message: message}
}

func (d *Decision) reject(code string, at sourceLocation, message string) {
	d.Diagnostics = append(d.Diagnostics, d.diagnostic(code, at, message))
}

func messages(diagnostics []Diagnostic) []string {
	out := make([]string, 0, len(diagnostics))
	for _, diagnostic := range diagnostics {
		out = append(out, diagnostic.Message)
	}
	return out
}
