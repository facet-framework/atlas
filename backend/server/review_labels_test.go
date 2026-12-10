package server

import "testing"

// A record found by the words of its declared label is listed with that
// label beside its id; a record without one is listed without a label.
func TestSearchRecordsFindsAndNamesADeclaredLabel(t *testing.T) {
	labelled := "id: tasks/create/quick-add\nlabel: \u00d6ppna posten\nintent:\n  summary: Add a task.\n"
	plain := "id: tasks/archive/bulk-archive\nintent:\n  summary: Archive tasks.\n"
	catalogue := &reviewCatalogue{records: map[string]reviewRecord{
		"tasks/create/quick-add": {
			Path: "docs/facets/features/tasks/create/quick-add.yaml",
			Data: reviewObject{"id": "tasks/create/quick-add", "label": " \u00d6ppna posten ", "intent": map[string]any{"summary": "Add a task."}},
			raw:  labelled,
		},
		"tasks/archive/bulk-archive": {
			Path: "docs/facets/features/tasks/archive/bulk-archive.yaml",
			Data: reviewObject{"id": "tasks/archive/bulk-archive", "intent": map[string]any{"summary": "Archive tasks."}},
			raw:  plain,
		},
	}}

	found, err := searchReviewRecords(catalogue, reviewQuery{Query: "\u00f6ppna posten"})
	if err != nil {
		t.Fatal(err)
	}
	if found.Total != 1 || found.Items[0].ID != "tasks/create/quick-add" || found.Items[0].Label != "\u00d6ppna posten" {
		t.Fatalf("label search = %+v", found)
	}

	all, err := searchReviewRecords(catalogue, reviewQuery{})
	if err != nil {
		t.Fatal(err)
	}
	for _, hit := range all.Items {
		if hit.ID == "tasks/archive/bulk-archive" && hit.Label != "" {
			t.Fatalf("a record without a label is listed with %q", hit.Label)
		}
	}
}
