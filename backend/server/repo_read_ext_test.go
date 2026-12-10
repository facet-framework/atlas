// Fixtures here carry example BPMN content; the file demonstrates the route
// rather than implementing anything.
// @facet-ignore-file
package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/facet-framework/core/registry"
)

func TestTheBundledBpmnPluginReadsItsDiagramsAndNothingElse(t *testing.T) {
	reg := registryProject(t)
	dir := filepath.Join(reg.Root, "docs", "bpmn")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	const xml = `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" name="Café €"/>`
	const windows1252 = "<?xml version=\"1.0\" encoding=\"windows-1252\"?>\n" +
		"<definitions xmlns=\"http://www.omg.org/spec/BPMN/20100524/MODEL\" name=\"Caf\xe9 \x80\"/>"
	for name, body := range map[string]string{"order.bpmn": xml, "legacy.bpmn": windows1252, "notes.md": "# no", "secret.env": "SECRET=1"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	srv := &Server{Registry: reg, PluginsDir: t.TempDir()}

	call := func(body string) map[string]json.RawMessage {
		t.Helper()
		req := loopbackRequest(http.MethodPost, PluginCallPath, strings.NewReader(body))
		authorizePluginRequest(t, srv, "bpmn", req)
		rec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(rec, req)
		var out map[string]json.RawMessage
		if err := json.NewDecoder(rec.Body).Decode(&out); err != nil {
			t.Fatalf("the response is not JSON (%d): %v", rec.Code, err)
		}
		return out
	}

	var list struct {
		Files []repoReadEntry `json:"files"`
	}
	out := call(`{"plugin":"bpmn","tool":"repo.list","args":{"dir":"docs/bpmn"}}`)
	if err := json.Unmarshal(out["result"], &list); err != nil {
		t.Fatalf("repo.list: error=%s denied=%s", out["error"], out["denied"])
	}
	if len(list.Files) != 2 || list.Files[0].Path != "legacy.bpmn" || list.Files[1].Path != "order.bpmn" || list.Files[1].Slug != "order" {
		t.Fatalf("repo.list = %+v, want only legacy.bpmn and order.bpmn", list.Files)
	}

	var utf8Read map[string]string
	out = call(`{"plugin":"bpmn","tool":"repo.read","args":{"dir":"docs/bpmn","path":"order.bpmn"}}`)
	if err := json.Unmarshal(out["result"], &utf8Read); err != nil ||
		len(utf8Read) != 2 || utf8Read["path"] != "order.bpmn" || utf8Read["body"] != xml {
		t.Fatalf("repo.read order.bpmn = %s (%s)", out["result"], out["error"])
	}

	// Decode body_base64 as bytes, exercising the same JSON response a plugin receives.
	var legacyRead struct {
		Path       string `json:"path"`
		Body       string `json:"body"`
		BodyBase64 []byte `json:"body_base64"`
		Encoding   string `json:"encoding"`
	}
	out = call(`{"plugin":"bpmn","tool":"repo.read","args":{"dir":"docs/bpmn","path":"legacy.bpmn"}}`)
	if err := json.Unmarshal(out["result"], &legacyRead); err != nil ||
		legacyRead.Path != "legacy.bpmn" || legacyRead.Encoding != "base64" ||
		string(legacyRead.BodyBase64) != windows1252 || legacyRead.Body != strings.NewReplacer("\xe9", "�", "\x80", "�").Replace(windows1252) {
		t.Fatalf("repo.read legacy.bpmn = %s (%s)", out["result"], out["error"])
	}

	// Beside it, in the same declared directory, neither the markdown nor
	// the secret is handed out.
	for _, path := range []string{"notes.md", "secret.env"} {
		out = call(`{"plugin":"bpmn","tool":"repo.read","args":{"dir":"docs/bpmn","path":"` + path + `"}}`)
		if _, ok := out["result"]; ok {
			t.Errorf("%s was read for the bpmn plugin: %s", path, out["result"])
		}
	}
}

func TestConfiguredBPMNDirectory(t *testing.T) {
	reg := registryProject(t)
	if err := os.WriteFile(filepath.Join(reg.Root, facet.ConfigName), []byte("bpmn:\n  directory: diagrams\n"), 0644); err != nil {
		t.Fatal(err)
	}
	os.MkdirAll(filepath.Join(reg.Root, "diagrams"), 0755)
	os.WriteFile(filepath.Join(reg.Root, "diagrams", "order.bpmn"), []byte("<definitions/>"), 0644)
	os.WriteFile(filepath.Join(reg.Root, "diagrams", "notes.md"), []byte("private"), 0644)
	srv := &Server{Registry: reg, PluginsDir: t.TempDir()}
	got, err := srv.hostRepoList("bpmn", json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(got)
	var list struct {
		Dir   string          `json:"dir"`
		Files []repoReadEntry `json:"files"`
	}
	json.Unmarshal(raw, &list)
	if list.Dir != "diagrams" || len(list.Files) != 1 || list.Files[0].Path != "order.bpmn" {
		t.Fatalf("configured list: %s", raw)
	}
	if _, err := srv.hostRepoRead("bpmn", json.RawMessage(`{"path":"order.bpmn"}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := srv.hostRepoRead("bpmn", json.RawMessage(`{"path":"notes.md"}`)); err == nil {
		t.Fatal("read Markdown outside extension grant")
	}
	if _, err := srv.hostRepoList("bpmn", json.RawMessage(`{"dir":"docs/bpmn"}`)); err == nil {
		t.Fatal("accepted old directory")
	}
}

func TestDMNReadDirectory(t *testing.T) {
	manifest, err := os.ReadFile("../../plugins/dmn/plugin.json")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, config, dir, model string
	}{
		{"default", "", "rules", "default.dmn"},
		{"configured", "dmn:\n  directory: models/decisions\n", "models/decisions", "custom.dmn"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			reg := registryProject(t)
			srv := &Server{Registry: reg, PluginsDir: t.TempDir()}
			write := func(root, path string, content []byte) {
				t.Helper()
				path = filepath.Join(root, path)
				if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, content, 0644); err != nil {
					t.Fatal(err)
				}
			}
			write(srv.PluginsDir, "dmn/plugin.json", manifest)
			if tc.config != "" {
				write(reg.Root, facet.ConfigName, []byte(tc.config))
			}
			const xml = "<definitions/>"
			write(reg.Root, "rules/default.dmn", []byte(xml))
			write(reg.Root, "models/decisions/custom.dmn", []byte(xml))
			write(reg.Root, tc.dir+"/notes.md", []byte("private"))

			got, err := srv.hostRepoList("dmn", json.RawMessage(`{}`))
			if err != nil {
				t.Fatal(err)
			}
			list := got.(map[string]any)
			files := list["files"].([]repoReadEntry)
			if list["dir"] != tc.dir || len(files) != 1 || files[0].Path != tc.model {
				t.Fatalf("list in %s = %+v", tc.dir, list)
			}
			args, err := json.Marshal(map[string]string{"dir": tc.dir, "path": tc.model})
			if err != nil {
				t.Fatal(err)
			}
			got, err = srv.hostRepoRead("dmn", args)
			if err != nil || got.(map[string]any)["body"] != xml {
				t.Fatalf("read %s = %v, %v", tc.model, got, err)
			}
			if _, err := srv.hostRepoRead("dmn", json.RawMessage(`{"path":"notes.md"}`)); err == nil {
				t.Fatal("read Markdown outside extension grant")
			}
			if tc.config != "" {
				if _, err := srv.hostRepoList("dmn", json.RawMessage(`{"dir":"rules"}`)); err == nil {
					t.Fatal("accepted old directory")
				}
			}
		})
	}
}

func TestModelPluginsListWhereTheirModelsAreMaintained(t *testing.T) {
	for _, tc := range []struct {
		name, plugin, config, dir string
		want                      *maintenanceInfo
	}{
		{"undeclared bpmn", "bpmn", "", "docs/bpmn", nil},
		{"undeclared dmn", "dmn", "", "rules", nil},
		{"declared bpmn defaults to the modeler", "bpmn", "bpmn:\n  tool: Camunda Modeler\n", "docs/bpmn",
			&maintenanceInfo{MaintainedBy: "modeler", Tool: "Camunda Modeler"}},
		{"bpmn with a link", "bpmn", "bpmn:\n  directory: diagrams\n  maintained_by: modeler\n  tool: Camunda Modeler\n  url: https://example.com/modeler\n", "diagrams",
			&maintenanceInfo{MaintainedBy: "modeler", Tool: "Camunda Modeler", URL: "https://example.com/modeler"}},
		{"dmn kept with the records", "dmn", "dmn:\n  maintained_by: registry\n", "rules",
			&maintenanceInfo{MaintainedBy: "registry"}},
		{"another kind's section is not answered", "dmn", "bpmn:\n  maintained_by: registry\n", "rules", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			reg := registryProject(t)
			if tc.config != "" {
				if err := os.WriteFile(filepath.Join(reg.Root, facet.ConfigName), []byte(tc.config), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.MkdirAll(filepath.Join(reg.Root, tc.dir), 0o755); err != nil {
				t.Fatal(err)
			}
			srv := &Server{Registry: reg, PluginsDir: t.TempDir()}
			if tc.plugin == "dmn" {
				manifest, err := os.ReadFile("../../plugins/dmn/plugin.json")
				if err != nil {
					t.Fatal(err)
				}
				if err := os.MkdirAll(filepath.Join(srv.PluginsDir, "dmn"), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(filepath.Join(srv.PluginsDir, "dmn", "plugin.json"), manifest, 0o644); err != nil {
					t.Fatal(err)
				}
			}
			got, err := srv.hostRepoList(tc.plugin, json.RawMessage(`{}`))
			if err != nil {
				t.Fatal(err)
			}
			raw, _ := json.Marshal(got)
			var list struct {
				Dir         string           `json:"dir"`
				Maintenance *maintenanceInfo `json:"maintenance"`
			}
			if err := json.Unmarshal(raw, &list); err != nil {
				t.Fatal(err)
			}
			if list.Dir != tc.dir {
				t.Fatalf("dir = %q, want %q", list.Dir, tc.dir)
			}
			if (list.Maintenance == nil) != (tc.want == nil) || list.Maintenance != nil && *list.Maintenance != *tc.want {
				t.Fatalf("maintenance = %s, want %+v", raw, tc.want)
			}
			if tc.want == nil && strings.Contains(string(raw), "maintenance") {
				t.Fatalf("an undeclared section answered %s", raw)
			}
		})
	}
}

func TestOtherPluginsListNoMaintenance(t *testing.T) {
	srv := repoReadServer(t, map[string]string{"0001-title.md": sampleAdrBody})
	if err := os.WriteFile(filepath.Join(srv.Registry.Root, facet.ConfigName), []byte("bpmn:\n  maintained_by: registry\ndmn:\n  maintained_by: registry\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := srv.hostRepoList("adr", json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := got.(map[string]any)["maintenance"]; ok {
		t.Fatalf("the adr listing carries maintenance: %+v", got)
	}
}

func TestTheProcessesReaderReadsTheDecisionModelsAndNothingElse(t *testing.T) {
	for _, tc := range []struct{ name, config, dmnDir string }{
		{"default", "", "rules"},
		{"configured", "dmn:\n  directory: models/decisions\n", "models/decisions"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			reg := registryProject(t)
			write := func(path, body string) {
				t.Helper()
				path = filepath.Join(reg.Root, path)
				if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			if tc.config != "" {
				write(facet.ConfigName, tc.config)
			}
			write("docs/bpmn/order.bpmn", "<definitions/>")
			write(tc.dmnDir+"/invoice.dmn", "<definitions/>")
			write(tc.dmnDir+"/notes.md", "private")
			srv := &Server{Registry: reg, PluginsDir: t.TempDir()}

			got, err := srv.hostRepoList("bpmn", json.RawMessage(`{"kind":"dmn"}`))
			if err != nil {
				t.Fatal(err)
			}
			list := got.(map[string]any)
			files := list["files"].([]repoReadEntry)
			if list["dir"] != tc.dmnDir || len(files) != 1 || files[0].Path != "invoice.dmn" {
				t.Fatalf("decision models = %+v", list)
			}
			if _, ok := list["maintenance"]; ok {
				t.Fatalf("the decision listing answered the process maintenance: %+v", list)
			}
			read, err := srv.hostRepoRead("bpmn", json.RawMessage(`{"kind":"dmn","path":"invoice.dmn"}`))
			if err != nil || read.(map[string]any)["body"] != "<definitions/>" {
				t.Fatalf("read invoice.dmn = %v, %v", read, err)
			}
			if _, err := srv.hostRepoRead("bpmn", json.RawMessage(`{"kind":"dmn","path":"notes.md"}`)); err == nil {
				t.Fatal("read Markdown beside the decision models")
			}
			own, err := srv.hostRepoList("bpmn", json.RawMessage(`{}`))
			if err != nil {
				t.Fatal(err)
			}
			if files := own.(map[string]any)["files"].([]repoReadEntry); len(files) != 1 || files[0].Path != "order.bpmn" {
				t.Fatalf("the process listing = %+v", files)
			}
		})
	}
}

func TestAModelKindIsNoGrant(t *testing.T) {
	srv := repoReadServer(t, map[string]string{"0001-title.md": sampleAdrBody})
	if err := os.MkdirAll(filepath.Join(srv.Registry.Root, "rules"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := srv.hostRepoList("adr", json.RawMessage(`{"kind":"dmn"}`)); err == nil {
		t.Fatal("the adr plugin listed the decision models")
	}
	if _, err := srv.hostRepoList("bpmn", json.RawMessage(`{"kind":"adr"}`)); err == nil {
		t.Fatal("an unknown model kind was resolved")
	}
}

func TestSharedModelDirectoryKeepsTheProcessListingClean(t *testing.T) {
	reg := registryProject(t)
	if err := os.WriteFile(filepath.Join(reg.Root, facet.ConfigName), []byte("bpmn:\n  directory: models\ndmn:\n  directory: models\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(reg.Root, "models")
	os.MkdirAll(dir, 0o755)
	os.WriteFile(filepath.Join(dir, "order.bpmn"), []byte("<definitions/>"), 0o644)
	os.WriteFile(filepath.Join(dir, "invoice.dmn"), []byte("<definitions/>"), 0o644)
	srv := &Server{Registry: reg, PluginsDir: t.TempDir()}
	got, err := srv.hostRepoList("bpmn", json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if files := got.(map[string]any)["files"].([]repoReadEntry); len(files) != 1 || files[0].Path != "order.bpmn" {
		t.Fatalf("the process listing = %+v", files)
	}
}
