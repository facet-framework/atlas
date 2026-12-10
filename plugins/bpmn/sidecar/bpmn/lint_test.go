package main

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/facet-framework/atlas/plugins/shared/modellint"
)

const bpmnPath = "docs/bpmn/order.bpmn"
const recordID = "billing/invoice/classify"
const bpmnStart = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:di="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:v="urn:vendor">`
const process = bpmnStart + `<process id="p"><laneSet><lane id="lane" name="Reviewers"/></laneSet><subProcess id="sub"><startEvent id="start"/><businessRuleTask id="task"/></subProcess><sequenceFlow id="flow" sourceRef="start" targetRef="task"/></process><collaboration><participant id="pool" processRef="p"/></collaboration></definitions>`

func bpmnLint(t *testing.T, req modellint.Request) []modellint.Finding {
	t.Helper()
	raw, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	answer := dispatch(call{Tool: "facet.lint", Args: raw})
	if answer.Error != "" {
		t.Fatal(answer.Error)
	}
	var result modellint.Result
	if err := json.Unmarshal(answer.Result, &result); err != nil || result.Findings == nil {
		t.Fatalf("lint reply = %s, error = %v", answer.Result, err)
	}
	return result.Findings
}

func TestBPMNLintProcessTargets(t *testing.T) {
	for _, tc := range []struct{ name, model, element, code, reason string }{
		{"process", process, "p", "", ""},
		{"participant", process, "pool", "", ""},
		{"subprocess", process, "sub", "", ""},
		{"event", process, "start", "", ""},
		{"task", process, "task", "", ""},
		{"lane", process, "lane", "BPMN-L004", "lane is not a process reference target"},
		{"sequence flow", process, "flow", "BPMN-L003", "unique BPMN process"},
		{"missing target", process, "absent", "BPMN-L003", "unique BPMN process"},
		{"missing model", "", "p", "BPMN-L001", "Model file is missing"},
		{"invalid model", "<model/>", "p", "BPMN-L002", "Model cannot be read"},
		{"legacy encoding", `<?xml version="1.0" encoding="windows-1252"?>` + strings.Replace(process, "Reviewers", "Reviewers \x96 approval", 1), "task", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := modellint.Request{
				Files: map[string]string{},
				Records: []modellint.Record{{ID: recordID, Contract: modellint.Contract{
					Processes: []modellint.Reference{{Model: bpmnPath, Element: tc.element}},
				}}},
			}
			if tc.name == "legacy encoding" {
				req.FileBytes = map[string][]byte{bpmnPath: []byte(tc.model)}
			} else if tc.model != "" {
				req.Files[bpmnPath] = tc.model
			}
			got := bpmnLint(t, req)
			if tc.code == "" {
				if len(got) != 0 {
					t.Fatalf("findings = %+v, want none", got)
				}
				return
			}
			if len(got) != 1 || got[0].Category != tc.code || got[0].Severity != "Error" || got[0].FID != recordID ||
				!strings.HasPrefix(got[0].Message, bpmnPath+"#"+tc.element+": ") || !strings.Contains(got[0].Message, tc.reason) {
				t.Fatalf("findings = %+v, want %s for %s#%s (%s)", got, tc.code, bpmnPath, tc.element, tc.reason)
			}
		})
	}
}

func TestBPMNLintRegistryRoundtrip(t *testing.T) {
	const before = bpmnStart + `<process id="p"><task id="task"><extensionElements><v:setting>A&amp;B</v:setting></extensionElements></task><task id="removed"/><sequenceFlow id="flow"/></process><di:BPMNDiagram><di:BPMNPlane><di:BPMNShape bpmnElement="task"/><di:BPMNShape bpmnElement="removed"/><di:BPMNEdge bpmnElement="flow"/></di:BPMNPlane></di:BPMNDiagram></definitions>`
	const after = bpmnStart + `<process id="p"><task id="task"><extensionElements><v:setting>B</v:setting></extensionElements></task><sequenceFlow id="flow"/></process><di:BPMNDiagram><di:BPMNPlane><di:BPMNShape bpmnElement="task"/></di:BPMNPlane></di:BPMNDiagram></definitions>`
	req := modellint.Request{
		Files: map[string]string{bpmnPath: after}, HeadFiles: map[string][]byte{bpmnPath: []byte(before)},
		Records: []modellint.Record{{ID: recordID, Contract: modellint.Contract{
			Processes: []modellint.Reference{{Model: bpmnPath, Element: "p"}},
		}}},
		MaintainedBy: "registry",
	}
	got := bpmnLint(t, req)
	if len(got) != 2 {
		t.Fatalf("metadata findings = %+v", got)
	}
	for i, want := range []struct{ element, reason string }{{"flow", "BPMNEdge DI was lost"}, {"task", "extensionElements changed"}} {
		f := got[i]
		if f.Category != "BPMN-L005" || f.Severity != "Error" || f.FID != recordID ||
			!strings.HasPrefix(f.Message, bpmnPath+"#"+want.element+": ") || !strings.Contains(f.Message, want.reason) {
			t.Fatalf("finding = %+v, want %+v", f, want)
		}
	}
	req.MaintainedBy = "modeler"
	if got := bpmnLint(t, req); len(got) != 0 {
		t.Fatalf("modeler mode: %+v", got)
	}
}
