package server

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/facet-framework/atlas/backend/internal/review"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const ReviewMCPPath = "/mcp"

type reviewItems[T any] struct {
	Items []T `json:"items"`
}

type reviewEntry struct {
	ID      string `json:"id"`
	Details any    `json:"details"`
}

type reviewQuery struct {
	Query      string `json:"query,omitempty" jsonschema:"Case-insensitive text to search"`
	Domain     string `json:"domain,omitempty" jsonschema:"Optional domain ID"`
	Capability string `json:"capability,omitempty" jsonschema:"Optional domain/capability ID"`
	Offset     int    `json:"offset,omitempty" jsonschema:"Skip this many matches"`
	Limit      int    `json:"limit,omitempty" jsonschema:"Maximum matches (default 50, maximum 200)"`
}

type reviewRecordID struct {
	ID string `json:"id" jsonschema:"Exact record ID"`
}

type reviewInput struct {
	Action   string `json:"action" jsonschema:"list, set_source, or clear"`
	ID       string `json:"id,omitempty" jsonschema:"Record ID of the scenario"`
	Scenario string `json:"scenario,omitempty" jsonschema:"Scenario ID within the record"`
	To       string `json:"to,omitempty" jsonschema:"For set_source: code-review, or none to remove the field. owner is refused."`
}

// reviewMCPAction runs one atlas_review call against the same state file the
// reader writes.
func (s *Server) reviewMCPAction(in reviewInput) (review.View, error) {
	if s.ReviewStore == nil {
		return review.View{}, errReviewDisabled
	}
	switch in.Action {
	case "list":
		return s.ReviewStore.View()
	case "set_source":
		return s.stageReview(reviewSourceRequest{ID: in.ID, Scenario: in.Scenario, To: in.To}, review.ByMCP)
	case "clear":
		if in.ID == "" && in.Scenario == "" {
			return s.ReviewStore.ClearBy(review.ByMCP)
		}
		if in.ID == "" || in.Scenario == "" {
			return review.View{}, fmt.Errorf("clear takes both id and scenario, or neither")
		}
		return s.ReviewStore.Unstage(in.ID, in.Scenario, review.ByMCP)
	}
	return review.View{}, fmt.Errorf("unknown review action %q", in.Action)
}

type reviewTaxonomyInput struct {
	Kind   string `json:"kind" jsonschema:"domains, capabilities, or glossary"`
	Domain string `json:"domain,omitempty" jsonschema:"Filter capabilities by domain ID; omit to list all"`
}

// @facet: workspace/hosting/registry-review
// @facet-role: primary
func (s *Server) reviewMCP(canEdit bool) *mcp.Server {
	server := mcp.NewServer(&mcp.Implementation{Name: "facet-atlas", Version: "1.0.0"}, nil)
	addCatalogueTool(server, s, "atlas_list", "List domains, capabilities, or glossary entries.", func(c *reviewCatalogue, in reviewTaxonomyInput) (reviewItems[reviewEntry], error) {
		out := reviewItems[reviewEntry]{Items: []reviewEntry{}}
		items := c.domains
		switch in.Kind {
		case "capabilities":
			items = c.capabilities
		case "glossary":
			for _, id := range slices.Sorted(maps.Keys(c.glossary)) {
				out.Items = append(out.Items, reviewEntry{id, c.glossary[id]})
			}
			return out, nil
		case "domains":
		default:
			return out, fmt.Errorf("unknown list kind %q", in.Kind)
		}
		for _, id := range slices.Sorted(maps.Keys(items)) {
			if in.Kind == "capabilities" && in.Domain != "" && !strings.HasPrefix(id, in.Domain+"/") {
				continue
			}
			out.Items = append(out.Items, reviewEntry{id, items[id]})
		}
		return out, nil
	})
	addCatalogueTool(server, s, "atlas_search_records", "Search record IDs and contents with optional taxonomy filters.", searchReviewRecords)
	addCatalogueTool(server, s, "atlas_get_record", "Read a complete record and its repository path.", func(c *reviewCatalogue, in reviewRecordID) (reviewRecord, error) {
		r, ok := c.records[in.ID]
		if !ok {
			return reviewRecord{}, fmt.Errorf("unknown record %q", in.ID)
		}
		return r, nil
	})
	addCatalogueTool(server, s, "atlas_get_scenarios", "Read all scenarios in a record, including outline parameters, examples and matched glossary definitions.", func(c *reviewCatalogue, in reviewRecordID) (reviewItems[reviewObject], error) {
		r, ok := c.records[in.ID]
		if !ok {
			return reviewItems[reviewObject]{}, fmt.Errorf("unknown record %q", in.ID)
		}
		return reviewItems[reviewObject]{r.scenarioDetails()}, nil
	})
	description := "List the scenario source changes staged for this project, and the reader's review session. " +
		"Staged changes live in Atlas's working directory outside the repository until 'facet review apply' commits them to a branch."
	if canEdit {
		description += " set_source stages a scenario's source as code-review (derived from static code inspection) or none (remove the field). " +
			"MCP may not set owner: owner confirmation happens in the Atlas reader only, and MCP cannot change a scenario the owner confirmed or an entry the reader staged. " +
			"clear drops the change for one scenario, or every change MCP staged when no id is given."
	}
	mcp.AddTool(server, &mcp.Tool{Name: "atlas_review", Description: description, Annotations: &mcp.ToolAnnotations{ReadOnlyHint: !canEdit}},
		func(_ context.Context, _ *mcp.CallToolRequest, in reviewInput) (*mcp.CallToolResult, review.View, error) {
			if !canEdit && in.Action != "list" {
				return nil, review.View{}, fmt.Errorf("review write access required")
			}
			view, err := s.reviewMCPAction(in)
			return nil, view, err
		})
	return server
}

func addCatalogueTool[I, O any](server *mcp.Server, s *Server, name, description string, read func(*reviewCatalogue, I) (O, error)) {
	mcp.AddTool(server, &mcp.Tool{Name: name, Description: description, Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true}},
		func(_ context.Context, _ *mcp.CallToolRequest, in I) (*mcp.CallToolResult, O, error) {
			catalogue, err := s.reviewCatalogue()
			if err != nil {
				var zero O
				return nil, zero, err
			}
			out, err := read(catalogue, in)
			return nil, out, err
		})
}

type reviewRecordHit struct {
	ID string `json:"id"`
	// Label is the record's declared display name; the id stays its address.
	Label     string `json:"label,omitempty"`
	Path      string `json:"path"`
	Summary   string `json:"summary"`
	Lifecycle string `json:"lifecycle"`
}

type reviewSearchResult struct {
	Items []reviewRecordHit `json:"items"`
	Total int               `json:"total"`
}

func searchReviewRecords(c *reviewCatalogue, in reviewQuery) (reviewSearchResult, error) {
	out := reviewSearchResult{Items: []reviewRecordHit{}}
	if in.Offset < 0 || in.Limit < 0 || in.Limit > 200 {
		return out, fmt.Errorf("offset must be nonnegative and limit must be between 0 and 200")
	}
	if in.Limit == 0 {
		in.Limit = 50
	}
	for _, id := range slices.Sorted(maps.Keys(c.records)) {
		r := c.records[id]
		if in.Domain != "" && !strings.HasPrefix(id, in.Domain+"/") ||
			in.Capability != "" && !strings.HasPrefix(id, in.Capability+"/") ||
			!containsReviewText(id+"\n"+r.raw, in.Query) {
			continue
		}
		out.Total++
		if out.Total <= in.Offset || len(out.Items) == in.Limit {
			continue
		}
		intent, _ := r.Data["intent"].(map[string]any)
		summary, _ := intent["summary"].(string)
		lifecycle, _ := r.Data["lifecycle"].(string)
		label, _ := r.Data["label"].(string)
		out.Items = append(out.Items, reviewRecordHit{ID: id, Label: strings.TrimSpace(label), Path: r.Path, Summary: summary, Lifecycle: lifecycle})
	}
	return out, nil
}
