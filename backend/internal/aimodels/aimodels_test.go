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

func TestParseRejectsAnIncompleteConfiguration(t *testing.T) {
	for name, data := range map[string]string{
		"unknown field":         "claude: []\ngpt:\n  - {id: a, label: A, role: navigation, extra: x}\n",
		"missing label":         "gpt:\n  - {id: a, role: navigation}\n",
		"no navigation model":   "gpt:\n  - {id: a, label: A}\n",
		"two navigation models": "gpt:\n  - {id: a, label: A, role: navigation}\n  - {id: b, label: B, role: navigation}\n",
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
}
