package server

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"net"
	"net/http"
	"net/url"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	facet "github.com/facet-framework/core/registry"
)

func globalProject(t *testing.T, root, id, note string) {
	t.Helper()
	mustWriteCorpus(t, filepath.Join(root, facet.ConfigName), "records: docs/facets\n")
	mustWriteCorpus(t, filepath.Join(root, "docs/facets/features", id+".yaml"), "schema_version: '0.1'\nid: "+id+"\nlifecycle: planned\nintent:\n  summary: "+note+"\n")
	mustWriteCorpus(t, filepath.Join(root, "src/main.go"), "package example\n// "+note+"\n// @facet: "+id+"\n")
}

func globalRequest(handler http.Handler, method, uri, origin, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	r := httptest.NewRequest(method, "http://127.0.0.1"+uri, strings.NewReader(body))
	r.Header.Set("Origin", origin)
	handler.ServeHTTP(w, r)
	return w
}

func requireScopedCore(t *testing.T) {
	t.Helper()
	if _, ok := any(new(facet.Config)).(scopedCoreConfig); !ok {
		t.Skip("requires Core with scoped workspace reads")
	}
}

func TestGlobalDiscoveryReadsConfigurationOnly(t *testing.T) {
	root := t.TempDir()
	parent := filepath.Join(root, "atlas")
	child := filepath.Join(parent, "browser")
	mustWriteCorpus(t, filepath.Join(parent, facet.ConfigName), "workspace:\n  browser: {path: browser}\n")
	// The records path would fail selection. Discovery may still see the configuration.
	mustWriteCorpus(t, filepath.Join(child, facet.ConfigName), "records: /outside/registry\n")
	mustWriteCorpus(t, filepath.Join(root, "other", facet.ConfigName), "records: missing\n")
	mustWriteCorpus(t, filepath.Join(root, "ignored", "config.yaml"), "workspace: {}\n")
	if err := os.Symlink(child, filepath.Join(root, "alias")); err != nil {
		t.Logf("symlink fixture unavailable: %v", err)
	}
	cat, configs, err := discoverGlobal(t.Context(), globalSettings{Patterns: []string{filepath.Join(root, "*"), child}})
	if err != nil || len(configs) != 3 || len(cat.Workspaces) != 2 || cat.Workspaces[0].Name != "atlas" {
		t.Fatalf("discovery = %+v, %d configs, %v", cat, len(configs), err)
	}
	if len(cat.Problems) != 0 {
		t.Fatalf("unexpected problems: %v", cat.Problems)
	}
}

func TestGlobalWorkspaceSwitchScopesCorpusAndSource(t *testing.T) {
	requireScopedCore(t)
	root := t.TempDir()
	parent := filepath.Join(root, "atlas")
	child := filepath.Join(parent, "browser")
	other := filepath.Join(root, "plugins")
	const common = "workspace/hosting/browser-extension"
	globalProject(t, parent, "workspace/hosting/workspace-catalogue", "ATLAS")
	globalProject(t, child, common, "BROWSER")
	globalProject(t, other, common, "PLUGINS")
	mustWriteCorpus(t, filepath.Join(parent, facet.ConfigName), "workspace:\n  atlas: {path: .}\n  browser: {path: browser}\n")
	settings := filepath.Join(root, "config", "atlas.json")
	if err := saveGlobalSettings(settings, globalSettings{Patterns: []string{filepath.Join(root, "*"), child}, Default: workspaceID(parent)}); err != nil {
		t.Fatal(err)
	}
	var readers []*Server
	handler, closeGlobal, err := NewGlobal(t.Context(), settings, func(reg facet.Registry) *Server {
		reader := &Server{Registry: reg, Companion: &Companion{Root: reg.Root}}
		readers = append(readers, reader)
		return reader
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeGlobal)
	const origin = "http://127.0.0.1"
	if got := globalRequest(handler, "GET", globalPath, origin, ""); got.Code != 200 || strings.Contains(got.Body.String(), "BROWSER") || len(readers) != 0 {
		t.Fatalf("catalogue eagerly read a workspace: %d %s", got.Code, got.Body)
	}
	for _, tc := range []struct{ root, source, first, second, excluded string }{
		{parent, "browser/src/main.go", "ATLAS", "BROWSER", "PLUGINS"},
		{other, "src/main.go", "PLUGINS", "PLUGINS", "ATLAS"},
		{parent, "browser/src/main.go", "ATLAS", "BROWSER", "PLUGINS"},
	} {
		query := "workspace=" + workspaceID(tc.root)
		corpus := globalRequest(handler, "GET", StreamPath+"?"+query, origin, "")
		if got := corpus.Body.String(); corpus.Code != 200 || !strings.Contains(got, "event: ready") || !strings.Contains(got, tc.first) || !strings.Contains(got, tc.second) || strings.Contains(got, tc.excluded) {
			t.Fatalf("corpus for %s: %d %s", tc.root, corpus.Code, got)
		}
		source := globalRequest(handler, "GET", SourcePath+"?"+query+"&path="+tc.source, origin, "")
		if got := source.Body.String(); source.Code != 200 || !strings.Contains(got, tc.second) || strings.Contains(got, tc.excluded) {
			t.Fatalf("source for %s: %d %s", tc.root, source.Code, got)
		}
	}
	if len(readers) != 2 || readers[0].Companion.Root != parent || readers[1].Companion.Root != other {
		t.Fatalf("incorrect Companion roots: %v", readers)
	}
	if index := readers[0].Companion.recordIndex(); !strings.Contains(index, "BROWSER") || strings.Contains(index, "PLUGINS") {
		t.Fatalf("incorrect Companion index: %s", index)
	}
	for _, uri := range []string{StreamPath, SourcePath + "?workspace=unchecked&path=src/main.go"} {
		if got := globalRequest(handler, "GET", uri, origin, ""); got.Code < 400 {
			t.Fatalf("unselected request %s: %d", uri, got.Code)
		}
	}
}

func TestGlobalSettingsRejectCrossOriginAndEscapingPaths(t *testing.T) {
	requireScopedCore(t)
	root := t.TempDir()
	settings := filepath.Join(root, "config", "atlas.json")
	project := filepath.Join(root, "project")
	mustWriteCorpus(t, filepath.Join(project, facet.ConfigName), "records: ../outside\n")
	handler, closeGlobal, err := NewGlobal(context.Background(), settings, func(reg facet.Registry) *Server {
		t.Fatal("unsafe registry reached the reader")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeGlobal)
	body, err := json.Marshal(globalSettings{Patterns: []string{project}})
	if err != nil {
		t.Fatal(err)
	}
	if got := globalRequest(handler, http.MethodPost, globalPath, "http://other.example", string(body)); got.Code != http.StatusForbidden {
		t.Fatalf("cross-origin settings write: %d", got.Code)
	}
	if got := globalRequest(handler, http.MethodPost, globalPath, "http://127.0.0.1", string(body)); got.Code != http.StatusOK {
		t.Fatalf("settings write: %d %s", got.Code, got.Body)
	}
	got := globalRequest(handler, http.MethodGet, StreamPath+"?workspace="+workspaceID(project), "http://127.0.0.1", "")
	// Core refuses the path while loading the configuration; Atlas's own
	// check reports it when a configuration reaches it some other way. Either
	// way the stream fails and names the path before any corpus is built.
	if body := got.Body.String(); !strings.Contains(body, "event: failed") || !strings.Contains(body, `../outside`) {
		t.Fatalf("unsafe path was not reported: %d %s", got.Code, got.Body)
	}
}

func TestGlobalValidationReportsEachPatternWithoutSaving(t *testing.T) {
	root := t.TempDir()
	project := filepath.Join(root, "atlas")
	empty := filepath.Join(root, "empty")
	mustWriteCorpus(t, filepath.Join(project, facet.ConfigName), "records: docs/facets\n")
	mustWriteCorpus(t, filepath.Join(empty, "other.yaml"), "unrelated: true\n")
	settings := filepath.Join(root, "config", "atlas.json")
	handler, closeGlobal, err := NewGlobal(t.Context(), settings, func(reg facet.Registry) *Server {
		t.Fatal("validation opened a registry")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeGlobal)
	glob := filepath.Join(root, "*")
	const invalid = "relative/*"
	body, err := json.Marshal(globalSettings{Patterns: []string{glob, project, empty, invalid}})
	if err != nil {
		t.Fatal(err)
	}
	got := globalRequest(handler, http.MethodPost, globalPath+"/validate", "http://127.0.0.1", string(body))
	var catalogue globalCatalogue
	if got.Code != http.StatusOK || json.Unmarshal(got.Body.Bytes(), &catalogue) != nil {
		t.Fatalf("validation response: %d %s", got.Code, got.Body)
	}
	results := catalogue.PatternsChecked
	if results[glob].Matches != 1 || results[project].Matches != 1 || results[empty].Matches != 0 || results[invalid].Problem == "" {
		t.Fatalf("unexpected pattern results: %+v", results)
	}
	if _, err := os.Stat(settings); !os.IsNotExist(err) {
		t.Fatalf("validation touched settings: %v", err)
	}
}

func TestGlobalRejectsIncompatibleCorePin(t *testing.T) {
	requireScopedCore(t)
	root := t.TempDir()
	project := filepath.Join(root, "atlas")
	config := filepath.Join(project, facet.ConfigName)
	mustWriteCorpus(t, config, "requires: {core: '99.0.0'}\n")
	settings := filepath.Join(root, "settings.json")
	if err := saveGlobalSettings(settings, globalSettings{Patterns: []string{project}}); err != nil {
		t.Fatal(err)
	}
	handler, closeGlobal, err := NewGlobal(t.Context(), settings, func(reg facet.Registry) *Server {
		t.Fatal("incompatible registry reached the reader")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeGlobal)
	got := globalRequest(handler, "GET", StreamPath+"?workspace="+workspaceID(project), "http://127.0.0.1", "")
	if !strings.Contains(got.Body.String(), "requires FACET Core 99.0.0") {
		t.Fatalf("missing compatibility failure: %s", got.Body)
	}
}

func TestGlobalDefaultSaveKeepsOpenReaders(t *testing.T) {
	requireScopedCore(t)
	root := t.TempDir()
	one := filepath.Join(root, "one")
	two := filepath.Join(root, "two")
	globalProject(t, one, "workspace/hosting/browser-extension", "ONE")
	globalProject(t, two, "workspace/hosting/browser-extension", "TWO")
	settings := filepath.Join(root, "settings.json")
	saved := globalSettings{Patterns: []string{one, two}, Default: workspaceID(one)}
	if err := saveGlobalSettings(settings, saved); err != nil {
		t.Fatal(err)
	}
	created := 0
	handler, closeGlobal, err := NewGlobal(t.Context(), settings, func(reg facet.Registry) *Server {
		created++
		return &Server{Registry: reg}
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeGlobal)
	const origin = "http://127.0.0.1"
	open := func() {
		t.Helper()
		for _, path := range saved.Patterns {
			got := globalRequest(handler, "GET", StreamPath+"?workspace="+workspaceID(path), origin, "")
			if !strings.Contains(got.Body.String(), "event: ready") {
				t.Fatalf("workspace did not open: %s", got.Body)
			}
		}
	}
	open()
	saved.Default = workspaceID(two)
	raw, err := json.Marshal(saved)
	if err != nil {
		t.Fatal(err)
	}
	if got := globalRequest(handler, "POST", globalPath, origin, string(raw)); got.Code != 200 {
		t.Fatalf("save failed: %s", got.Body)
	}
	open()
	if created != 2 {
		t.Fatalf("created %d workspace readers, want 2", created)
	}
}

func TestGlobalCorpusIgnoresExcludedFiles(t *testing.T) {
	requireScopedCore(t)
	root := t.TempDir()
	project := filepath.Join(root, "project")
	globalProject(t, project, "workspace/hosting/browser-extension", "PROJECT")
	mustWriteCorpus(t, filepath.Join(project, ".facetignore"), ".venv/\n")
	outside := filepath.Join(root, "outside.txt")
	mustWriteCorpus(t, outside, "outside project")
	link := filepath.Join(project, ".venv", "python")
	if err := os.MkdirAll(filepath.Dir(link), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, link); err != nil {
		t.Skipf("symlink fixture unavailable: %v", err)
	}
	identity, raw, err := discoverDirectory(project)
	if err != nil {
		t.Fatal(err)
	}
	scope, err := os.OpenRoot(project)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = scope.Close() })
	cfg, err := loadGlobalRegistry(scope, discoveredConfig{root: project, identity: identity, digest: sha256.Sum256(raw)})
	if err != nil {
		t.Fatal(err)
	}
	reg, err := cfg.Select("")
	if err != nil {
		t.Fatal(err)
	}
	corpus, err := Build(reg, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range corpus.Scan.UnanchoredFiles {
		if strings.Contains(file.Path, ".venv") {
			t.Fatalf("ignored directory leaked into corpus: %+v", file)
		}
	}
}

func TestGlobalReaderKeepsItsApprovedDirectoryAfterReplacement(t *testing.T) {
	requireScopedCore(t)
	parent := t.TempDir()
	project := filepath.Join(parent, "project")
	globalProject(t, project, "workspace/hosting/browser-extension", "APPROVED")
	settings := filepath.Join(parent, "settings.json")
	if err := saveGlobalSettings(settings, globalSettings{Patterns: []string{project}}); err != nil {
		t.Fatal(err)
	}
	handler, closeGlobal, err := NewGlobal(t.Context(), settings, func(reg facet.Registry) *Server {
		return &Server{Registry: reg}
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeGlobal)
	uri := StreamPath + "?workspace=" + workspaceID(project)
	const origin = "http://127.0.0.1"
	if got := globalRequest(handler, "GET", uri, origin, ""); !strings.Contains(got.Body.String(), "APPROVED") {
		t.Fatalf("initial corpus: %s", got.Body)
	}
	if err := os.Rename(project, filepath.Join(parent, "approved")); err != nil {
		t.Skipf("directory rename unavailable while open: %v", err)
	}
	globalProject(t, project, "workspace/hosting/browser-extension", "REPLACEMENT")
	if got := globalRequest(handler, "GET", uri, origin, ""); !strings.Contains(got.Body.String(), "APPROVED") || strings.Contains(got.Body.String(), "REPLACEMENT") {
		t.Fatalf("corpus switched directories: %s", got.Body)
	}
}

func TestGlobalReaderWithOlderCoreFailsClosed(t *testing.T) {
	if _, ok := any(new(facet.Config)).(scopedCoreConfig); ok {
		t.Skip("scoped Core build")
	}
	project := filepath.Join(t.TempDir(), "project")
	globalProject(t, project, "workspace/hosting/browser-extension", "WORKSPACE_DATA")
	identity, raw, err := discoverDirectory(project)
	if err != nil {
		t.Fatal(err)
	}
	root, err := os.OpenRoot(project)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = root.Close() })
	if _, err := loadGlobalRegistry(root, discoveredConfig{root: project, identity: identity, digest: sha256.Sum256(raw)}); err == nil {
		t.Fatal("older Core supplied a global workspace reader")
	}
}

func TestGlobalBudgetReportsOverflowAndReleasesRemovedPatterns(t *testing.T) {
	requireScopedCore(t)
	dir := t.TempDir()
	one, two := filepath.Join(dir, "one"), filepath.Join(dir, "two")
	globalProject(t, one, "workspace/hosting/browser-extension", "First")
	globalProject(t, two, "workspace/hosting/browser-extension", "Second")
	for _, root := range []string{one, two} {
		mustWriteCorpus(t, filepath.Join(root, "large.txt"), strings.Repeat("x", 600<<10))
	}
	handler, closeGlobal, err := NewGlobal(t.Context(), filepath.Join(dir, "settings.json"), func(reg facet.Registry) *Server {
		return &Server{Registry: reg}
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeGlobal)
	const origin = "http://127.0.0.1"
	update := func(path string, patterns ...string) globalCatalogue {
		t.Helper()
		body, _ := json.Marshal(globalSettings{Patterns: patterns, LimitMiB: 1})
		got := globalRequest(handler, http.MethodPost, path, origin, string(body))
		var cat globalCatalogue
		if got.Code != 200 || json.Unmarshal(got.Body.Bytes(), &cat) != nil {
			t.Fatalf("%d: %s", got.Code, got.Body)
		}
		return cat
	}
	cat := update(globalPath, one, two)
	if cat.TotalBytes <= 1<<20 || cat.PatternsChecked[one].Bytes == 0 || !cat.Workspaces[1].LimitExceeded {
		t.Fatalf("expected two measured projects with overflow: %+v", cat)
	}
	uri := StreamPath + "?workspace=" + workspaceID(two)
	if got := globalRequest(handler, http.MethodGet, uri, origin, ""); !strings.Contains(got.Body.String(), workspaceLimitMessage) {
		t.Fatalf("expected the load limit error, got %s", got.Body)
	}
	cat = update(globalPath+"/validate", two)
	if cat.TotalBytes >= 1<<20 || cat.Workspaces[0].LimitExceeded {
		t.Fatalf("draft still over limit: %+v", cat)
	}
	update(globalPath, two)
	mustWriteCorpus(t, filepath.Join(two, "large.txt"), strings.Repeat("x", 2<<20))
	if got := globalRequest(handler, http.MethodGet, uri, origin, ""); !strings.Contains(got.Body.String(), workspaceLimitMessage) {
		t.Fatalf("expected read-time limit for changed input, got %s", got.Body)
	}
}

func TestGlobalWorkspaceToolsUseTurnCapabilityAndExplicitWorkspace(t *testing.T) {
	requireScopedCore(t)
	dir := t.TempDir()
	one, two := filepath.Join(dir, "one"), filepath.Join(dir, "two")
	globalProject(t, one, "workspace/hosting/browser-extension", "First only")
	globalProject(t, two, "workspace/hosting/browser-extension", "Second only")
	cat, configs, err := discoverGlobal(t.Context(), globalSettings{Patterns: []string{one, two}})
	if err != nil {
		t.Fatal(err)
	}
	g := &globalServer{catalogue: cat, configs: configs, readers: map[string]*Server{}, scans: make(chan struct{}, 1),
		newReader: func(reg facet.Registry) *Server { return &Server{Registry: reg} }}
	t.Cleanup(g.close)
	host := httptest.NewServer(http.HandlerFunc(g.serveWorkspaceTools))
	t.Cleanup(host.Close)
	parsed, err := url.Parse(host.URL)
	if err != nil {
		t.Fatal(err)
	}
	addr, err := net.ResolveTCPAddr("tcp", parsed.Host)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "/api/companion", nil)
	req = req.WithContext(context.WithValue(req.Context(), http.LocalAddrContextKey, addr))
	config, target, revoke, err := g.workspaceToolConfig(req, workspaceID(one), true)
	if err != nil {
		t.Fatal(err)
	}
	defer revoke()
	var cfg struct {
		MCPServers map[string]struct {
			URL     string
			Headers map[string]string
		}
	}
	if err := json.Unmarshal([]byte(config), &cfg); err != nil {
		t.Fatal(err)
	}
	atlas := cfg.MCPServers["atlas"]
	client := mcp.NewClient(&mcp.Implementation{Name: "atlas-test", Version: "1"}, nil)
	session, err := client.Connect(t.Context(), &mcp.StreamableClientTransport{Endpoint: atlas.URL, HTTPClient: &http.Client{Transport: workspaceTestTransport(atlas.Headers)}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	tools, err := session.ListTools(t.Context(), nil)
	if err != nil || len(tools.Tools) != 3 {
		t.Fatalf("tools: %v, %v", tools, err)
	}
	call := func(name string, args map[string]any) string {
		t.Helper()
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
		if err != nil || result.IsError {
			t.Fatalf("%s: %+v, %v", name, result, err)
		}
		body, _ := json.Marshal(result)
		return string(body)
	}
	if listed := call("list_workspaces", nil); !strings.Contains(listed, workspaceID(two)) {
		t.Fatal(listed)
	}
	result := call("query_workspace", map[string]any{"workspace": workspaceID(two), "query": "only"})
	if !strings.Contains(result, "Second only") || strings.Contains(result, "First only") || target() != "" {
		t.Fatal(result)
	}
	call("switch_workspace", map[string]any{"workspace": workspaceID(two)})
	if target() != workspaceID(two) {
		t.Fatal("switch was not recorded for this turn")
	}
	revoke()
	dead := httptest.NewRequest(http.MethodPost, atlas.URL, nil)
	dead.Header.Set("Authorization", atlas.Headers["Authorization"])
	denied := httptest.NewRecorder()
	g.serveWorkspaceTools(denied, dead)
	if denied.Code != http.StatusForbidden {
		t.Fatalf("revoked capability: %d", denied.Code)
	}
	g.mu.Lock()
	g.catalogue.Workspaces = g.catalogue.Workspaces[:1]
	g.mu.Unlock()
	if g.hasMultipleWorkspaces() {
		t.Fatal("one eligible workspace reported as multiple")
	}
	config, _, revokeSingle, err := g.workspaceToolConfig(req, workspaceID(one), false)
	if err != nil {
		t.Fatal(err)
	}
	defer revokeSingle()
	if err := json.Unmarshal([]byte(config), &cfg); err != nil {
		t.Fatal(err)
	}
	local := cfg.MCPServers["atlas"]
	single, err := client.Connect(t.Context(), &mcp.StreamableClientTransport{Endpoint: local.URL, HTTPClient: &http.Client{Transport: workspaceTestTransport(local.Headers)}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer single.Close()
	localTools, err := single.ListTools(t.Context(), nil)
	if err != nil || len(localTools.Tools) != 1 || localTools.Tools[0].Name != "query_records" {
		t.Fatalf("single-workspace tools: %v, %v", localTools, err)
	}
}

type workspaceTestTransport map[string]string

func (headers workspaceTestTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	req = req.Clone(req.Context())
	for name, value := range headers {
		req.Header.Set(name, value)
	}
	return http.DefaultTransport.RoundTrip(req)
}
