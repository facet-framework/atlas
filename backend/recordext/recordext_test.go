package recordext

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
)

type configCase struct {
	Name     string              `json:"name"`
	Facetrc  string              `json:"facetrc"`
	Registry string              `json:"registry"`
	Want     map[string][]string `json:"want"`
	Problems int                 `json:"problems"`
}

// The same cases run in the frontend and the Inspect panel, so every reader
// agrees on which configuration applies.
func TestReadConfigCases(t *testing.T) {
	data, err := os.ReadFile("testdata/config-cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []configCase
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			got, problems := ReadConfig(c.Facetrc, c.Registry)
			if !reflect.DeepEqual(map[string][]string(got), c.Want) {
				t.Fatalf("config: %v, want %v", got, c.Want)
			}
			if len(problems) != c.Problems {
				t.Fatalf("problems: %+v", problems)
			}
			for _, p := range problems {
				if p.Path != ConfigName {
					t.Fatalf("a configuration problem is reported on %s: %+v", ConfigName, p)
				}
			}
		})
	}
}

func TestSplitReportsUndeclaredAndOrphanedFiles(t *testing.T) {
	records := map[string]string{"a/x.yaml": "id: x", "a/x.notes.yaml": "n", "a/x.media.yaml": "m", "a/y.media.yaml": "o"}
	ext, problems := Split(records, Config{"media": {"media"}})
	if len(records) != 1 || ext["a/x.yaml"]["media"] != "m" || len(ext) != 1 {
		t.Fatalf("%v %v", records, ext)
	}
	if len(problems) != 2 || problems[0].Path != "a/x.notes.yaml" || !strings.Contains(problems[1].Message, "a/y.yaml does not exist") {
		t.Fatalf("%+v", problems)
	}
}
