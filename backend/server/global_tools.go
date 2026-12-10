// @facet: workspace/hosting/workspace-catalogue
// @facet-role: related

package server

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	facet "github.com/facet-framework/core/registry"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const workspaceToolsPath = "/internal/workspace-tools"
const localRecordTool = "mcp__atlas__query_records"
const workspaceToolNames = "mcp__atlas__list_workspaces,mcp__atlas__switch_workspace,mcp__atlas__query_workspace"

type workspaceList struct {
	Workspaces []globalWorkspace `json:"workspaces"`
}

type workspaceTarget struct {
	Workspace string `json:"workspace,omitempty" jsonschema:"Workspace ID from list_workspaces; omit to use the current workspace"`
}

type workspaceQuery struct {
	Workspace string `json:"workspace,omitempty" jsonschema:"Workspace ID from list_workspaces; omit to use the current workspace"`
	Query     string `json:"query" jsonschema:"Record ID or search words"`
}

type workspaceToolResult struct {
	Workspace string   `json:"workspace"`
	Matches   []string `json:"matches,omitempty"`
}

func (g *globalServer) serveWorkspaceTools(w http.ResponseWriter, r *http.Request) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	handler, found := g.tools.Load(token)
	if !ok || !found || r.Header.Get("Origin") != "" {
		http.Error(w, "a live Atlas conversation is required", http.StatusForbidden)
		return
	}
	handler.(http.Handler).ServeHTTP(w, r)
}

func (g *globalServer) hasMultipleWorkspaces() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	count := 0
	for _, row := range g.catalogue.Workspaces {
		if row.Problem == "" && !row.LimitExceeded {
			count++
		}
		if count == 2 {
			return true
		}
	}
	return false
}

type recordQuery struct {
	Query string `json:"query" jsonschema:"Record ID or search words"`
}

func (g *globalServer) workspaceToolConfig(r *http.Request, active string, multiple bool) (string, func() string, func(), error) {
	addr, ok := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr)
	if !ok || !addr.IP.IsLoopback() {
		return "", nil, nil, errors.New("workspace tools require the local Atlas listener")
	}
	token, err := randomCapability()
	if err != nil {
		return "", nil, nil, err
	}
	server := mcp.NewServer(&mcp.Implementation{Name: "atlas-workspaces", Version: "1"}, nil)
	var mu sync.Mutex
	var next string
	resolve := func(id string) string {
		mu.Lock()
		defer mu.Unlock()
		if id != "" {
			return id
		}
		if next != "" {
			return next
		}
		return active
	}
	if multiple {
		mcp.AddTool(server, &mcp.Tool{Name: "list_workspaces", Description: "List the discovered Atlas workspaces and their IDs."}, func(_ context.Context, _ *mcp.CallToolRequest, _ struct{}) (*mcp.CallToolResult, workspaceList, error) {
			g.mu.Lock()
			defer g.mu.Unlock()
			rows := append([]globalWorkspace{}, g.catalogue.Workspaces...)
			for i := range rows {
				rows[i].Root = ""
			}
			return nil, workspaceList{Workspaces: rows}, nil
		})
		mcp.AddTool(server, &mcp.Tool{Name: "switch_workspace", Description: "Open a workspace in this Atlas tab. Call only when the user explicitly asks to switch."}, func(_ context.Context, _ *mcp.CallToolRequest, in workspaceTarget) (*mcp.CallToolResult, workspaceToolResult, error) {
			id := resolve(in.Workspace)
			g.mu.Lock()
			_, err := g.reader(id)
			g.mu.Unlock()
			if err != nil {
				return nil, workspaceToolResult{}, err
			}
			mu.Lock()
			next = id
			mu.Unlock()
			return nil, workspaceToolResult{Workspace: id}, nil
		})
		mcp.AddTool(server, &mcp.Tool{Name: "query_workspace", Description: "Search the FACET records of a specific workspace. This does not change the open workspace."}, func(ctx context.Context, _ *mcp.CallToolRequest, in workspaceQuery) (*mcp.CallToolResult, workspaceToolResult, error) {
			out, err := g.queryWorkspace(ctx, resolve(in.Workspace), in.Query)
			return nil, out, err
		})
	} else {
		mcp.AddTool(server, &mcp.Tool{Name: "query_records", Description: "Search the FACET records of the current project."}, func(ctx context.Context, _ *mcp.CallToolRequest, in recordQuery) (*mcp.CallToolResult, struct {
			Matches []string `json:"matches"`
		}, error) { result, err := g.queryWorkspace(ctx, active, in.Query); return nil, struct {
			Matches []string `json:"matches"`
		}{Matches: result.Matches}, err })
	}
	handler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	config, err := json.Marshal(map[string]any{"mcpServers": map[string]any{"atlas": map[string]any{
		"type": "http", "url": "http://" + addr.String() + workspaceToolsPath,
		"headers": map[string]string{"Authorization": "Bearer " + token},
	}}})
	if err != nil {
		return "", nil, nil, err
	}
	g.tools.Store(token, handler)
	return string(config), func() string { mu.Lock(); defer mu.Unlock(); return next }, func() { g.tools.Delete(token) }, nil
}

func (g *globalServer) queryWorkspace(ctx context.Context, id, question string) (workspaceToolResult, error) {
	out := workspaceToolResult{Workspace: id}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	terms := strings.Fields(strings.ToLower(question))
	if len(terms) == 0 || len(terms) > 16 || len(question) > 512 {
		return out, errors.New("enter an ID or up to 16 search words")
	}
	if !g.acquireScan(ctx) {
		return out, ctx.Err()
	}
	defer g.releaseScan()
	g.mu.Lock()
	reader, err := g.reader(id)
	g.mu.Unlock()
	if err != nil {
		return out, err
	}
	budget, err := g.loadBudget(id, reader.Registry, ctx)
	if err != nil {
		return out, err
	}
	regs := []facet.Registry{reader.Registry}
	if len(reader.Products) > 0 {
		regs = nil
		for _, member := range reader.Products {
			regs = append(regs, member.Registry)
		}
	}
	for _, reg := range regs {
		records, err := budget(reg).LoadFeatures()
		if err != nil {
			return out, err
		}
		for _, record := range records {
			summary := record.Intent()
			if len(summary) > 2048 {
				summary = strings.ToValidUTF8(summary[:2048], "")
			}
			text := strings.ToLower(record.ID + " " + summary)
			found := true
			for _, term := range terms {
				if !strings.Contains(text, term) {
					found = false
					break
				}
			}
			if found {
				out.Matches = append(out.Matches, record.ID+" — "+summary)
				if len(out.Matches) == 12 {
					return out, nil
				}
			}
		}
	}
	return out, nil
}
