package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// The whole repository ships under the root LICENSE (AGPL-3.0-only). A plugin
// that declares another license or carries its own license file would put a
// second license into the release archive.
func TestEveryBundledPluginIsLicensedLikeTheRepository(t *testing.T) {
	root := filepath.Join("..", "..", "..")
	manifests, err := filepath.Glob(filepath.Join(root, "plugins", "*", "plugin.json"))
	if err != nil {
		t.Fatal(err)
	}
	if len(manifests) == 0 {
		t.Fatal("found no plugin manifests below plugins/")
	}
	for _, path := range manifests {
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		var manifest struct {
			License string `json:"license"`
		}
		if err := json.Unmarshal(data, &manifest); err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		if manifest.License != "AGPL-3.0-only" {
			t.Errorf("%s declares license %q, want AGPL-3.0-only", path, manifest.License)
		}
		dir := filepath.Dir(path)
		for _, name := range []string{"LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING"} {
			if _, err := os.Stat(filepath.Join(dir, name)); err == nil {
				t.Errorf("%s carries its own license file; the root LICENSE applies", filepath.Join(dir, name))
			}
		}
	}
}

// THIRD_PARTY.json lists material from others. A first-party plugin listed
// there would ship its own license text in THIRD_PARTY_LICENSES/.
func TestNoBundledPluginIsListedAsThirdParty(t *testing.T) {
	root := filepath.Join("..", "..", "..")
	data, err := os.ReadFile(filepath.Join(root, "THIRD_PARTY.json"))
	if err != nil {
		t.Fatal(err)
	}
	var inventory struct {
		Dependencies []struct {
			Ecosystem string `json:"ecosystem"`
			Name      string `json:"name"`
		} `json:"dependencies"`
	}
	if err := json.Unmarshal(data, &inventory); err != nil {
		t.Fatal(err)
	}
	for _, dependency := range inventory.Dependencies {
		if dependency.Ecosystem == "Plugin" {
			t.Errorf("THIRD_PARTY.json lists the bundled plugin %q", dependency.Name)
		}
	}
	if _, err := os.Stat(filepath.Join(root, "THIRD_PARTY_LICENSES", "plugins")); err == nil {
		t.Error("THIRD_PARTY_LICENSES/plugins exists; bundled plugins use the root LICENSE")
	}
}
