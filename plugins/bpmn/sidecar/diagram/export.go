package diagram

import (
	"errors"
	"fmt"
	"strings"
)

// SVGVersion identifies the standalone rendering format in the export manifest.
const SVGVersion = "1"

type SVG struct {
	ID  string `json:"id"`
	SVG string `json:"svg"`
}

// @facet: customization/documents/model-rendering
// @facet-role: related

// RenderDocumentSVG draws all the diagram planes in one model. It returns any
// successful diagrams alongside errors for planes that could not be drawn.
func RenderDocumentSVG(doc Document) ([]SVG, error) {
	if len(doc.Diagrams) == 0 {
		return nil, errors.New("the model has no BPMN diagram interchange (BPMNDI)")
	}
	ids := make(map[string]int, len(doc.Diagrams))
	for _, d := range doc.Diagrams {
		ids[strings.ToLower(d.ID)]++
	}
	rendered := make([]SVG, 0, len(doc.Diagrams))
	var failures []error
	for i, d := range doc.Diagrams {
		if d.ID == "" {
			// BPMNDI allows anonymous diagrams. Reserve every explicit ID
			// before assigning filenames based on diagram order.
			base := fmt.Sprintf("diagram-%d", i+1)
			d.ID = base
			for suffix := 2; ids[d.ID] > 0; suffix++ {
				d.ID = fmt.Sprintf("%s-%d", base, suffix)
			}
			ids[d.ID]++
		} else if ids[strings.ToLower(d.ID)] > 1 {
			failures = append(failures, fmt.Errorf("diagram %q needs a unique ID", d.ID))
			continue
		}
		svg, err := RenderSVG(d, "bpmn")
		if err != nil {
			failures = append(failures, fmt.Errorf("diagram %q: %w", d.ID, err))
			continue
		}
		rendered = append(rendered, SVG{ID: d.ID, SVG: svg})
	}
	return rendered, errors.Join(failures...)
}
