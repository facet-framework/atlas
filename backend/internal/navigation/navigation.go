// Package navigation runs one Luna turn against the reader's Atlas destinations.
package navigation

import (
	"bufio"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/facet-framework/atlas/backend/internal/aimodels"
)

// Model is the configured navigation model's ID.
var Model = aimodels.Navigation().ID

const Tool = "atlas_route"
const MaxDestinations = 100

//go:embed instructions.txt
var instructions string

const ToolDescription = "Record whether the reader wants to open a matching destination or stay on the current page."

type Destination struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description"`
}

// WorkspaceInstructions applies only when the reader offers another workspace.
func WorkspaceInstructions(destinations []Destination) string {
	for _, d := range destinations {
		if strings.HasPrefix(d.ID, "workspace:") {
			return "For a named workspace and page, select the catalogue destination that names both. This opens the page in that workspace in one action. For Produktseite, look for the named workspace's Product destination.\n"
		}
	}
	return ""
}

// Catalogue lists the destination metadata for a navigation turn.
func Catalogue(destinations []Destination) string {
	var catalogue strings.Builder
	for _, d := range destinations {
		fmt.Fprintf(&catalogue, "%s | %s | %s\n", d.ID, field(d.Label), field(d.Description))
	}
	return "Catalogue (ID | label | description):\n" + catalogue.String()
}

type Result struct {
	Text        string
	Destination string
}

type object = map[string]any

type message struct {
	ID     *int                      `json:"id"`
	Method string                    `json:"method"`
	Params json.RawMessage           `json:"params"`
	Result json.RawMessage           `json:"result"`
	Error  *struct{ Message string } `json:"error"`
}

// Ask uses an ephemeral turn in a fresh directory. The supplied screen and
// destination catalogue are the only project data this turn needs.
// @facet: assistance/conversations/atlas-navigation
// @facet-role: primary
func Ask(ctx context.Context, bin, question, page, screen string, destinations []Destination) (Result, error) {
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	dir, err := os.MkdirTemp("", "atlas-navigation-")
	if err != nil {
		return Result{}, err
	}
	defer os.Remove(dir)
	cmd := exec.CommandContext(ctx, bin, "app-server", "--disable", "hooks", "--disable", "plugins", "--disable", "shell_tool", "--disable", "apps", "--disable", "remote_plugin", "-c", `web_search="disabled"`)
	cmd.Dir = dir
	cmd.WaitDelay = time.Second
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return Result{}, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return Result{}, err
	}
	if err = cmd.Start(); err != nil {
		return Result{}, err
	}
	defer func() {
		cancel()
		_ = cmd.Wait()
	}()
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 8192), 1<<20)
	result, err := exchange(json.NewEncoder(stdin), scanner, dir, question, page, screen, destinations)
	if ctx.Err() != nil {
		return Result{}, ctx.Err()
	}
	return result, err
}

func exchange(out *json.Encoder, in *bufio.Scanner, dir, question, page, screen string, destinations []Destination) (Result, error) {
	request := func(id int, method string, params object) error {
		return out.Encode(object{"id": id, "method": method, "params": params})
	}
	err := request(1, "initialize", object{
		"clientInfo":   object{"name": "atlas-navigation", "version": "0.1.0"},
		"capabilities": object{"experimentalApi": true},
	})
	if err != nil {
		return Result{}, err
	}

	allowed := make(map[string]string, len(destinations))
	var catalogue strings.Builder
	for _, d := range destinations {
		allowed[d.ID] = d.Label
		fmt.Fprintf(&catalogue, "%s | %s | %s\n", d.ID, field(d.Label), field(d.Description))
	}
	var result Result
	var threadID string
	disabledServers := object{}
	var decided bool
	for in.Scan() {
		var m message
		if err := json.Unmarshal(in.Bytes(), &m); err != nil {
			return Result{}, err
		}
		if m.Error != nil {
			return Result{}, fmt.Errorf("Codex: %s", m.Error.Message)
		}
		switch {
		case m.Method == "" && m.ID != nil && *m.ID == 1:
			if err = out.Encode(object{"method": "initialized"}); err != nil {
				return Result{}, err
			}
			err = request(7, "config/read", object{"cwd": dir})
		case m.Method == "" && m.ID != nil && *m.ID == 7:
			var response struct {
				Config *struct {
					MCPServers map[string]json.RawMessage `json:"mcp_servers"`
				}
			}
			if err := json.Unmarshal(m.Result, &response); err != nil || response.Config == nil {
				return Result{}, errors.New("Codex did not report its effective tool configuration")
			}
			for name := range response.Config.MCPServers {
				disabledServers[name] = object{"enabled": false}
			}
			err = request(2, "thread/start", object{
				"model": Model, "allowProviderModelFallback": false, "ephemeral": true,
				"cwd": dir, "sandbox": "read-only", "approvalPolicy": "never", "environments": []any{},
				"developerInstructions": strings.TrimSpace(instructions),
				"config":                object{"mcp_servers": disabledServers},
				"dynamicTools": []object{{
					"type": "function", "name": Tool, "description": ToolDescription, "deferLoading": false,
					"inputSchema": object{"type": "object", "properties": object{"id": object{
						"type": "string", "description": "Exact listed ID when action is open. Empty string when action is stay.",
					}, "action": object{"type": "string", "enum": []string{"open", "stay"}}}, "required": []string{"action", "id"}, "additionalProperties": false},
				}},
			})
		case m.Method == "" && m.ID != nil && *m.ID == 2:
			var start struct {
				Model  string
				Thread struct{ ID string }
			}
			if err := json.Unmarshal(m.Result, &start); err != nil {
				return Result{}, err
			}
			if start.Model != Model || start.Thread.ID == "" {
				return Result{}, errors.New("Codex did not start an Atlas navigation turn with " + Model)
			}
			threadID = start.Thread.ID
			err = request(8, "mcpServerStatus/list", object{"threadId": threadID})
		case m.Method == "" && m.ID != nil && *m.ID == 8:
			var inventory struct {
				Data []struct {
					Name              string
					Tools             map[string]json.RawMessage
					Resources         []json.RawMessage
					ResourceTemplates []json.RawMessage
				}
				NextCursor *string
			}
			if err := json.Unmarshal(m.Result, &inventory); err != nil || inventory.Data == nil || inventory.NextCursor != nil {
				return Result{}, errors.New("Codex did not report a complete MCP tool inventory")
			}
			for _, server := range inventory.Data {
				if disabledServers[server.Name] == nil || len(server.Tools)+len(server.Resources)+len(server.ResourceTemplates) > 0 {
					return Result{}, errors.New("Atlas navigation stopped because Codex exposed additional MCP capabilities")
				}
			}
			if page == "" {
				page = "(not supplied)"
			}
			readerContext, _ := json.Marshal(object{"page": page, "screen": screen})
			prompt := fmt.Sprintf("User question: %s\n\nCurrent page data: %s\n\nCatalogue (ID | label | description):\n%s", question, readerContext, WorkspaceInstructions(destinations)+catalogue.String())
			err = request(3, "turn/start", object{"threadId": threadID, "effort": "low",
				"input": []object{{"type": "text", "text": prompt, "text_elements": []any{}}}})
		case m.Method == "item/tool/call" && m.ID != nil:
			var call struct {
				ThreadID  string
				Tool      string
				Arguments map[string]json.RawMessage
			}
			var action, id string
			valid := json.Unmarshal(m.Params, &call) == nil && call.ThreadID == threadID &&
				call.Tool == Tool && !decided && len(call.Arguments) == 2 &&
				json.Unmarshal(call.Arguments["action"], &action) == nil &&
				json.Unmarshal(call.Arguments["id"], &id) == nil
			reply := "Destination unavailable or one decision is already recorded."
			switch {
			case valid && action == "open" && allowed[id] != "":
				decided = true
				result.Destination = id
				reply = "Navigation accepted."
			case valid && action == "stay" && id == "":
				decided = true
				reply = "The reader stays on this page."
			default:
				valid = false
			}
			err = out.Encode(object{"id": *m.ID, "result": object{"success": valid,
				"contentItems": []object{{"type": "inputText", "text": reply}}}})
		case m.Method == "item/completed":
			var completed struct {
				ThreadID string
				Item     struct{ Type, Text string }
			}
			if err := json.Unmarshal(m.Params, &completed); err != nil {
				return Result{}, err
			}
			if completed.ThreadID == threadID && completed.Item.Type == "agentMessage" {
				result.Text = completed.Item.Text
			}
		case m.Method == "turn/completed":
			var complete struct {
				ThreadID string
				Turn     struct {
					Status string
					Error  *struct{ Message string }
				}
			}
			if err := json.Unmarshal(m.Params, &complete); err != nil {
				return Result{}, err
			}
			if complete.ThreadID != threadID {
				continue
			}
			if complete.Turn.Status != "completed" {
				if complete.Turn.Error != nil {
					return Result{}, errors.New(complete.Turn.Error.Message)
				}
				return Result{}, errors.New("Codex did not complete the navigation turn")
			}
			if !decided {
				return Result{}, errors.New("Codex returned no Atlas navigation decision")
			}
			if strings.TrimSpace(result.Text) == "" {
				return Result{}, errors.New("Codex returned an empty navigation answer")
			}
			return result, nil
		case m.ID != nil && m.Method != "":
			err = out.Encode(object{"id": *m.ID, "error": object{"code": -32601, "message": "Atlas does not support this request"}})
		}
		if err != nil {
			return Result{}, err
		}
	}
	if err := in.Err(); err != nil {
		return Result{}, err
	}
	return Result{}, errors.New("Codex stopped before answering Atlas")
}

func field(s string) string {
	return strings.Join(strings.Fields(strings.ReplaceAll(s, "|", " ")), " ")
}
