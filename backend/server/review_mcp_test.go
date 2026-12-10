package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/facet-framework/atlas/backend/internal/review"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const reviewRecordPath = "docs/facets/features/tasks/create/quick-add.yaml"

const reviewRecordYAML = `schema_version: '0.1'
id: tasks/create/quick-add
lifecycle: active
intent:
  summary: Add a task.
contract:
  scenarios:
    - id: from-list
      source: code-review
      statement: |
        Given a Consignee
        When they add <task>
        Then the task is listed
      examples:
        - name: standard
          columns: [task]
          rows: [[Deliver]]
    - id: plain
      statement: Given a list When a task is added Then it is listed
    - id: defect
      statement: Given a duplicate When it is added Then both are listed
      deviation:
        reason: Duplicates should merge.
    - id: confirmed
      source: owner
      statement: Given an empty title When it is added Then it is refused
`

func TestAtlasMCPAndReaderShareTheReviewStateFile(t *testing.T) {
	t.Setenv("XDG_STATE_HOME", t.TempDir())
	reg := project(t, map[string]string{
		reviewRecordPath:            reviewRecordYAML,
		"docs/facets/glossary.yaml": flatGlossary,
		"docs/facets/taxonomy.yaml": "domains:\n  tasks:\n    title: Tasks\n    capabilities:\n      create:\n        title: Create\n",
	})
	store, err := review.Open(reg.Root)
	if err != nil {
		t.Fatal(err)
	}
	access := ReviewAccess{strings.Repeat("r", 32), strings.Repeat("w", 32)}
	atlas := &Server{Registry: reg, ReviewAccess: access, ReviewStore: store}
	site := httptest.NewServer(atlas.Handler())
	defer site.Close()
	mcpSite := httptest.NewServer(atlas.ReviewMCPHandler())
	defer mcpSite.Close()
	for _, check := range []struct {
		method, url, origin, token string
		want                       int
	}{
		{http.MethodPost, mcpSite.URL + ReviewMCPPath, "", "", http.StatusUnauthorized},
		{http.MethodPost, mcpSite.URL + ReviewMCPPath, "https://foreign.example", access.WriteToken, http.StatusForbidden},
		{http.MethodGet, mcpSite.URL + ReviewAPIPath, "", access.WriteToken, http.StatusNotFound},
		{http.MethodPost, site.URL + ReviewMCPPath, "", access.WriteToken, http.StatusNotFound},
		{http.MethodPost, site.URL + ReviewSourcePath, "https://foreign.example", "", http.StatusForbidden},
		{http.MethodGet, site.URL + ReviewAPIPath, "https://foreign.example", "", http.StatusForbidden},
	} {
		req, err := http.NewRequest(check.method, check.url, strings.NewReader(`{"id":"tasks/create/quick-add","scenario":"plain","to":"owner"}`))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Origin", check.origin)
		req.Header.Set("Authorization", "Bearer "+check.token)
		resp, err := site.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != check.want {
			t.Fatalf("%s %s returned %d, want %d", check.method, check.url, resp.StatusCode, check.want)
		}
	}

	ctx := context.Background()
	client := mcp.NewClient(&mcp.Implementation{Name: "review-test", Version: "1"}, nil)
	connect := func(token string) *mcp.ClientSession {
		t.Helper()
		session, err := client.Connect(ctx, &mcp.StreamableClientTransport{
			Endpoint:   mcpSite.URL + ReviewMCPPath,
			HTTPClient: &http.Client{Transport: reviewTestTransport{token}},
		}, nil)
		if err != nil {
			t.Fatal(err)
		}
		return session
	}
	writer := connect(access.WriteToken)
	defer writer.Close()
	list, err := writer.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, tool := range list.Tools {
		names = append(names, tool.Name)
		if tool.Name == "atlas_review" && !strings.Contains(tool.Description, "MCP may not set owner") {
			t.Fatalf("atlas_review does not say that owner is refused: %s", tool.Description)
		}
	}
	slices.Sort(names)
	if !slices.Equal(names, []string{"atlas_get_record", "atlas_get_scenarios", "atlas_list", "atlas_review", "atlas_search_records"}) {
		t.Fatalf("unexpected tools: %v", names)
	}
	call := func(session *mcp.ClientSession, name string, args any) (string, bool) {
		t.Helper()
		result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: args})
		if err != nil {
			t.Fatal(err)
		}
		if result.IsError {
			text, _ := json.Marshal(result.Content)
			return string(text), false
		}
		data, err := json.Marshal(result.StructuredContent)
		if err != nil {
			t.Fatal(err)
		}
		return string(data), true
	}
	ok := func(session *mcp.ClientSession, name string, args any, expected ...string) string {
		t.Helper()
		out, success := call(session, name, args)
		if !success {
			t.Fatalf("%s %v failed: %s", name, args, out)
		}
		for _, value := range expected {
			if !strings.Contains(out, value) {
				t.Fatalf("%s does not contain %s", out, value)
			}
		}
		return out
	}
	refused := func(session *mcp.ClientSession, args reviewInput, reason string) {
		t.Helper()
		out, success := call(session, "atlas_review", args)
		if success || !strings.Contains(out, reason) {
			t.Fatalf("atlas_review %+v was not refused with %q: %s", args, reason, out)
		}
	}
	request := func(method, path, body, etag string) (int, string, http.Header) {
		t.Helper()
		req, err := http.NewRequest(method, site.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Origin", site.URL)
		if etag != "" {
			req.Header.Set("If-None-Match", etag)
		}
		resp, err := site.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		data, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		return resp.StatusCode, string(data), resp.Header
	}
	expect := func(method, path, body string, status int, expected ...string) string {
		t.Helper()
		got, data, _ := request(method, path, body, "")
		if got != status {
			t.Fatalf("%s %s %s returned %d, want %d: %s", method, path, body, got, status, data)
		}
		for _, value := range expected {
			if !strings.Contains(data, value) {
				t.Fatalf("%s %s: %s does not contain %s", method, path, data, value)
			}
		}
		return data
	}

	const id = "tasks/create/quick-add"
	ok(writer, "atlas_list", map[string]string{"kind": "capabilities"}, "tasks/create")
	ok(writer, "atlas_list", map[string]string{"kind": "glossary"}, "Consignee")
	ok(writer, "atlas_search_records", map[string]string{"query": "add a task", "domain": "tasks"}, id)
	ok(writer, "atlas_get_record", map[string]string{"id": id}, reviewRecordPath)
	ok(writer, "atlas_get_scenarios", map[string]string{"id": id}, "Deliver", "Consignee", `"parameters":["task"]`, `"source":"code-review"`)

	reader := connect(access.ReadToken)
	defer reader.Close()
	ok(reader, "atlas_review", reviewInput{Action: "list"}, `"entries":[]`)
	refused(reader, reviewInput{Action: "set_source", ID: id, Scenario: "plain", To: "code-review"}, "write access required")
	refused(reader, reviewInput{Action: "clear"}, "write access required")

	// MCP stages code-review and none, never owner.
	refused(writer, reviewInput{Action: "set_source", ID: id, Scenario: "plain", To: "owner"}, "owner confirmation happens in the Atlas reader only")
	// The reader confirms the very scenario MCP was refused on; MCP then
	// cannot change that entry.
	expect(http.MethodPost, ReviewSourcePath, `{"id":"`+id+`","scenario":"plain","to":"owner"}`, http.StatusOK,
		`"scenario":"plain"`, `"to":"owner"`, `"staged_by":"reader"`)
	refused(writer, reviewInput{Action: "set_source", ID: id, Scenario: "plain", To: "code-review"}, "only the reader can change it")
	expect(http.MethodDelete, ReviewSourcePath, `{"id":"`+id+`","scenario":"plain"}`, http.StatusOK, `"entries":[]`)
	refused(writer, reviewInput{Action: "set_source", ID: id, Scenario: "confirmed", To: "code-review"}, "confirmed by its owner")
	refused(writer, reviewInput{Action: "set_source", ID: id, Scenario: "missing", To: "code-review"}, "no scenario")
	ok(writer, "atlas_review", reviewInput{Action: "set_source", ID: id, Scenario: "plain", To: "code-review"},
		`"scenario":"plain"`, `"to":"code-review"`, `"staged_by":"mcp"`, `"path":"`+reviewRecordPath+`"`)
	ok(writer, "atlas_review", reviewInput{Action: "set_source", ID: id, Scenario: "from-list", To: "none"},
		`"scenario":"from-list"`, `"from":"code-review"`, `"to":"none"`)
	// Setting a scenario back to what its record declares drops the entry.
	out := ok(writer, "atlas_review", reviewInput{Action: "set_source", ID: id, Scenario: "from-list", To: "code-review"})
	if strings.Contains(out, `"scenario":"from-list"`) {
		t.Fatalf("restoring the declared source left an entry: %s", out)
	}

	status, body, header := request(http.MethodGet, ReviewAPIPath, "", "")
	if status != http.StatusOK || !strings.Contains(body, `"staged_by":"mcp"`) || !strings.Contains(body, `"state_file":"`+jsonPath(store.Path())+`"`) {
		t.Fatalf("the reader does not see the MCP change: %d %s", status, body)
	}
	if status, _, _ := request(http.MethodGet, ReviewAPIPath, "", header.Get("ETag")); status != http.StatusNotModified {
		t.Fatalf("an unchanged state returned %d, want 304", status)
	}

	// The reader confirms owner, but never beside a deviation.
	expect(http.MethodPost, ReviewSourcePath, `{"id":"`+id+`","scenario":"defect","to":"owner"}`, http.StatusConflict, "deviation")
	expect(http.MethodPost, ReviewSourcePath, `{"id":"`+id+`","scenario":"defect","to":"maybe"}`, http.StatusBadRequest, "owner, code-review or none")
	expect(http.MethodPost, ReviewSourcePath, `{"id":"tasks/create/nothing","scenario":"defect","to":"owner"}`, http.StatusNotFound)
	expect(http.MethodPost, ReviewSourcePath, `{"id":"`+id+`","scenario":"from-list","to":"owner"}`, http.StatusOK,
		`"scenario":"from-list"`, `"from":"code-review"`, `"to":"owner"`, `"staged_by":"reader"`)
	if status, _, _ := request(http.MethodGet, ReviewAPIPath, "", header.Get("ETag")); status != http.StatusOK {
		t.Fatalf("a changed state returned %d, want 200", status)
	}

	// MCP leaves what the reader staged alone, and clears only its own.
	refused(writer, reviewInput{Action: "set_source", ID: id, Scenario: "from-list", To: "none"}, "only the reader can change it")
	refused(writer, reviewInput{Action: "clear", ID: id, Scenario: "from-list"}, "only the reader can drop it")
	out = ok(writer, "atlas_review", reviewInput{Action: "clear"}, `"scenario":"from-list"`)
	if strings.Contains(out, `"scenario":"plain"`) {
		t.Fatalf("clear kept an MCP entry: %s", out)
	}
	ok(writer, "atlas_review", reviewInput{Action: "set_source", ID: id, Scenario: "plain", To: "code-review"}, `"scenario":"plain"`)
	out = ok(writer, "atlas_review", reviewInput{Action: "clear", ID: id, Scenario: "plain"})
	if strings.Contains(out, `"scenario":"plain"`) {
		t.Fatalf("clear for one target kept it: %s", out)
	}

	// The review session: a scope that names records, replaced on restart,
	// and ended without losing staged changes.
	expect(http.MethodPost, ReviewSessionPath, `{"scope":"billing"}`, http.StatusNotFound)
	expect(http.MethodPost, ReviewSessionPath, `{"scope":"Tasks!"}`, http.StatusBadRequest)
	expect(http.MethodPost, ReviewSessionPath, `{"scope":"tasks"}`, http.StatusOK, `"active":true`, `"scope":"tasks"`, `"started_at":"`)
	expect(http.MethodPost, ReviewSessionPath, `{"scope":"tasks/create"}`, http.StatusOK, `"scope":"tasks/create"`)
	expect(http.MethodDelete, ReviewSessionPath, "", http.StatusOK, `"session":{"active":false,"scope":""}`, `"scenario":"from-list"`)

	// The state is a private file that survives a restart.
	info, err := os.Stat(store.Path())
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("state file mode %v (%v), want 0600", info, err)
	}
	if dir, err := os.Stat(filepath.Dir(store.Path())); err != nil || dir.Mode().Perm() != 0o700 {
		t.Fatalf("state directory mode %v (%v), want 0700", dir, err)
	}
	restarted, err := review.Open(reg.Root)
	if err != nil {
		t.Fatal(err)
	}
	state, err := restarted.Load()
	if err != nil || len(state.Entries) != 1 || state.Entries[0].To != review.SourceOwner {
		t.Fatalf("restarted store reads %+v (%v)", state, err)
	}

	// Editing the record makes the entry stale.
	recordFile := filepath.Join(reg.Root, reviewRecordPath)
	if err := os.WriteFile(recordFile, []byte(reviewRecordYAML+"# edited\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	expect(http.MethodGet, ReviewAPIPath, "", http.StatusOK, `"stale":true`)
	if err := os.WriteFile(recordFile, []byte(reviewRecordYAML), 0o644); err != nil {
		t.Fatal(err)
	}
	expect(http.MethodGet, ReviewAPIPath, "", http.StatusOK, `"stale":false`)
	expect(http.MethodDelete, ReviewSourcePath, `{"id":"`+id+`","scenario":"from-list"}`, http.StatusOK, `"entries":[]`)

	actual, err := os.ReadFile(recordFile)
	if err != nil || string(actual) != reviewRecordYAML {
		t.Fatalf("the reader wrote into the record: %v", err)
	}
}

func TestReviewRoutesAnswerNotFoundWithoutAStore(t *testing.T) {
	reg := project(t, map[string]string{reviewRecordPath: reviewRecordYAML})
	site := httptest.NewServer((&Server{Registry: reg}).Handler())
	defer site.Close()
	req, err := http.NewRequest(http.MethodPost, site.URL+ReviewSourcePath, bytes.NewReader([]byte(`{}`)))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Origin", site.URL)
	resp, err := site.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("review write without a store returned %d", resp.StatusCode)
	}
}

func jsonPath(path string) string {
	data, _ := json.Marshal(path)
	return strings.Trim(string(data), `"`)
}

type reviewTestTransport struct{ token string }

func (t reviewTestTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	req = req.Clone(req.Context())
	req.Header.Set("Authorization", "Bearer "+t.token)
	return http.DefaultTransport.RoundTrip(req)
}
