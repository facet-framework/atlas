package navigation

import (
	"bufio"
	"bytes"
	"encoding/json"
	"strings"
	"testing"
)

func TestExchangeOnlyAcceptsOneListedDestination(t *testing.T) {
	protocol := strings.Join([]string{
		`{"id":1,"result":{}}`,
		`{"id":7,"result":{"config":{"mcp_servers":{}}}}`,
		`{"id":2,"result":{"model":"codex-a","thread":{"id":"atlas"}}}`,
		`{"id":8,"result":{"data":[],"nextCursor":null}}`,
		`{"id":3,"result":{"turn":{"id":"turn"}}}`,
		`{"id":4,"method":"item/tool/call","params":{"threadId":"atlas","tool":"atlas_route","arguments":{"action":"open","id":"https://example.org"}}}`,
		`{"id":5,"method":"item/tool/call","params":{"threadId":"atlas","tool":"atlas_route","arguments":{"action":"open","id":"product"}}}`,
		`{"id":6,"method":"item/tool/call","params":{"threadId":"atlas","tool":"atlas_route","arguments":{"action":"open","id":"records"}}}`,
		`{"method":"item/completed","params":{"threadId":"atlas","item":{"type":"agentMessage","text":"Product overview."}}}`,
		`{"method":"turn/completed","params":{"threadId":"atlas","turn":{"status":"completed"}}}`,
	}, "\n")
	var sent bytes.Buffer
	got, err := exchange(json.NewEncoder(&sent), bufio.NewScanner(strings.NewReader(protocol)), "codex-a", t.TempDir(),
		"Show me the features", "/", "Overview", []Destination{{ID: "product", Label: "Product"}, {ID: "records", Label: "Records"}})
	if err != nil || got != (Result{Text: "Product overview.", Destination: "product"}) {
		t.Fatalf("exchange = %+v, %v", got, err)
	}
	for i, want := range map[int]bool{4: false, 5: true, 6: false} {
		var reply struct {
			ID     int
			Result struct{ Success bool }
		}
		lines := strings.Split(sent.String(), "\n")
		found := false
		for _, line := range lines {
			if json.Unmarshal([]byte(line), &reply) == nil && reply.ID == i {
				found = true
				if reply.Result.Success != want {
					t.Errorf("reply %d success = %v, want %v", i, reply.Result.Success, want)
				}
				break
			}
		}
		if !found {
			t.Errorf("missing reply %d", i)
		}
	}
}

func TestExchangeBeforeTurnDisablesInheritedMCPAndRejectsAnAdvertisedTool(t *testing.T) {
	protocol := strings.Join([]string{
		`{"id":1,"result":{}}`,
		`{"id":7,"result":{"config":{"mcp_servers":{"extra":{"enabled":true}}}}}`,
		`{"id":2,"result":{"model":"codex-a","thread":{"id":"atlas"}}}`,
		`{"id":8,"result":{"data":[{"name":"extra","tools":{"unexpected":{}}}],"nextCursor":null}}`,
	}, "\n")
	var sent bytes.Buffer
	_, err := exchange(json.NewEncoder(&sent), bufio.NewScanner(strings.NewReader(protocol)), "codex-a", t.TempDir(), "Hello", "", "", nil)
	if err == nil || !strings.Contains(err.Error(), "additional MCP capabilities") {
		t.Fatalf("exchange error = %v", err)
	}
	output := sent.String()
	if !strings.Contains(output, `"mcp_servers":{"extra":{"enabled":false}}`) ||
		!strings.Contains(output, `"method":"mcpServerStatus/list"`) || strings.Contains(output, `"method":"turn/start"`) {
		t.Fatalf("expected disable and preflight without a turn:\n%s", output)
	}
}

func TestExchangeStartsTheThreadWithTheChosenModelAndRefusesAnother(t *testing.T) {
	protocol := strings.Join([]string{
		`{"id":1,"result":{}}`,
		`{"id":7,"result":{"config":{"mcp_servers":{}}}}`,
		`{"id":2,"result":{"model":"codex-b","thread":{"id":"atlas"}}}`,
	}, "\n")
	var sent bytes.Buffer
	_, err := exchange(json.NewEncoder(&sent), bufio.NewScanner(strings.NewReader(protocol)), "codex-c", t.TempDir(), "Hello", "", "", nil)
	if err == nil || !strings.Contains(err.Error(), "with codex-c") {
		t.Fatalf("exchange error = %v, want a refusal of the substituted model", err)
	}
	if !strings.Contains(sent.String(), `"model":"codex-c"`) {
		t.Fatalf("thread/start did not ask for the chosen model:\n%s", sent.String())
	}
}
