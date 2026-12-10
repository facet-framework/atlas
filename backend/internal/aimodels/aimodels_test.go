package aimodels

import (
	"strings"
	"testing"
)

func TestEmbeddedConfigurationNamesTheClaudeAliasesAndOneNavigationModel(t *testing.T) {
	var ids []string
	for _, m := range Claude() {
		if m.Label == "" || m.Note == "" {
			t.Errorf("Claude model %q needs a label and a note", m.ID)
		}
		ids = append(ids, m.ID)
	}
	if got := strings.Join(ids, ","); got != "haiku,sonnet,opus" {
		t.Errorf("Claude aliases = %s", got)
	}
	navigation := Navigation()
	if navigation.ID == "" || navigation.Label == "" || navigation.Role != NavigationRole {
		t.Errorf("navigation model = %+v", navigation)
	}
}

func TestEmbeddedConfigurationOffersLunaTerraAndSolThroughCodex(t *testing.T) {
	var labels []string
	for _, m := range GPT() {
		labels = append(labels, m.Label)
		if m.ID == "" {
			t.Errorf("Codex model %q has no id", m.Label)
		}
		if found, ok := FindGPT(m.ID); !ok || found != m {
			t.Errorf("FindGPT(%q) = %+v, %v; want the configured model", m.ID, found, ok)
		}
	}
	if strings.Join(labels, ",") != "Luna,Terra,Sol" {
		t.Errorf("Codex model labels = %v", labels)
	}
	if Navigation().Label != "Luna" || Navigation().ID != GPT()[0].ID {
		t.Errorf("preselected navigation model = %+v, want Luna", Navigation())
	}
	for _, id := range []string{"", "sonnet", "not-a-configured-model"} {
		if _, ok := FindGPT(id); ok {
			t.Errorf("FindGPT(%q) found a model that is not configured", id)
		}
	}
}

func TestParseRejectsAnIncompleteConfiguration(t *testing.T) {
	for name, data := range map[string]string{
		"unknown field":         "claude: []\ngpt:\n  - {id: a, label: A, role: navigation, extra: x}\n",
		"missing label":         "gpt:\n  - {id: a, role: navigation}\n",
		"no navigation model":   "gpt:\n  - {id: a, label: A}\n",
		"two navigation models": "gpt:\n  - {id: a, label: A, role: navigation}\n  - {id: b, label: B, role: navigation}\n",
		"repeated id":           "claude:\n  - {id: a, label: A}\ngpt:\n  - {id: a, label: A, role: navigation}\n",
	} {
		if _, err := Parse([]byte(data)); err == nil {
			t.Errorf("%s: Parse accepted %q", name, data)
		}
	}
}

func TestClaudeReturnsACopy(t *testing.T) {
	Claude()[0].ID = "changed"
	if Claude()[0].ID == "changed" {
		t.Fatal("Claude exposes the configuration's slice")
	}
	GPT()[0].ID = "changed"
	if GPT()[0].ID == "changed" {
		t.Fatal("GPT exposes the configuration's slice")
	}
}
