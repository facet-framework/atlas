package engine

import (
	"encoding/csv"
	"encoding/xml"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
)

const fixtureCorpus = "testdata/corpus"

func TestCorpusDecisions(t *testing.T) {
	ratings, err := os.Open(filepath.Join(fixtureCorpus, "decisions.tsv"))
	if err != nil {
		t.Fatal(err)
	}
	defer ratings.Close()
	reader := csv.NewReader(ratings)
	reader.Comma = '\t'
	rows, err := reader.ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 21 || !reflect.DeepEqual(rows[0], []string{"file", "decision", "class", "code"}) {
		t.Fatal("expected the header and 20 hand-rated decisions")
	}
	models, err := corpusModels(fixtureCorpus)
	if err != nil {
		t.Fatal(err)
	}
	falseAnalyzed := 0
	rated := map[[2]string]bool{}
	for _, row := range rows[1:] {
		path, id, class, code := row[0], row[1], row[2], row[3]
		if code == "-" {
			code = ""
		}
		key := [2]string{path, id}
		if rated[key] {
			t.Fatalf("duplicate rating for %s/%s", path, id)
		}
		rated[key] = true
		t.Run(path+"/"+id, func(t *testing.T) {
			m, ok := models[path]
			if !ok {
				t.Fatalf("fixture %q is missing", path)
			}
			d, err := Inspect(m).Decision(id)
			if err != nil {
				t.Fatal(err)
			}
			if d.Class == ClassAnalyzed && class != ClassAnalyzed {
				falseAnalyzed++
			}
			if d.Class != class {
				t.Errorf("class = %q, want %q", d.Class, class)
			}
			var codes []string
			for _, diagnostic := range d.Diagnostics {
				codes = append(codes, diagnostic.Code)
			}
			if strings.Join(codes, ",") != code {
				t.Errorf("diagnostic codes = %v, want %q", codes, code)
			}
			checkCorpusReport(t, m, d)
		})
	}
	for path, m := range models {
		for _, d := range m.Decisions {
			if !rated[[2]string{path, d.ID}] {
				t.Errorf("%s/%s has no rating", path, d.ID)
			}
		}
	}
	t.Logf("hand-rated decisions=%d false_analyzed=%d", len(rows)-1, falseAnalyzed)
}

func corpusModels(root string) (map[string]Model, error) {
	models := map[string]Model{}
	err := walkCorpus(root, func(path string, data []byte) error {
		m, err := Parse(string(data))
		if err != nil {
			return err
		}
		models[path] = m
		return nil
	})
	return models, err
}

func walkCorpus(root string, read func(string, []byte) error) error {
	return filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || !strings.EqualFold(filepath.Ext(path), ".dmn") {
			return err
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		return read(filepath.ToSlash(rel), data)
	})
}

func checkCorpusReport(t *testing.T, m Model, d Decision) {
	t.Helper()
	report, err := Analyze(m, d.ID, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Diagnostics) > 0 && d.Diagnostics[0].Code == codeDecisionID {
		if report.Status != ClassNotAnalyzed || !slices.Contains(report.Diagnostics, d.Diagnostics[0]) {
			t.Fatalf("expected an ID rejection at line %d: %+v", d.Diagnostics[0].Line, report)
		}
	} else if (report.Status == ClassAnalyzed) != (d.Class == ClassAnalyzed) ||
		!reflect.DeepEqual(report.Diagnostics, d.Diagnostics) ||
		!reflect.DeepEqual(report.Reasons, d.Unsupported) {
		t.Fatalf("%s inspect and analyze disagree: %+v / %+v", d.ID, d.Diagnostics, report)
	}
	for _, diagnostic := range append(slices.Clone(d.Diagnostics), report.Diagnostics...) {
		if diagnostic.Code == "" || diagnostic.Line < 1 || diagnostic.Decision != d.ID ||
			diagnostic.Element == "" || diagnostic.Message == "" {
			t.Errorf("incomplete diagnostic: %+v", diagnostic)
		}
	}
	for _, finding := range report.Findings {
		if finding.Code == "" || finding.Line < 1 {
			t.Errorf("finding lacks code or line: %+v", finding)
		}
	}
}

// Count decisions even in well-formed legacy DMN files rejected by Parse.
type corpusInventory struct {
	XMLName   xml.Name
	Decisions []struct {
		XMLName xml.Name
		ID      string `xml:"id,attr"`
		Tables  []struct {
			XMLName xml.Name
			Inputs  []struct {
				Expression string `xml:"inputExpression>text"`
			} `xml:"input"`
			Outputs []struct{} `xml:"output"`
			Rules   []struct {
				Outputs []string `xml:"outputEntry>text"`
			} `xml:"rule"`
		} `xml:"decisionTable"`
	} `xml:"decision"`
}

func TestExternalCorpus(t *testing.T) {
	root := os.Getenv("FACET_DMN_CORPUS")
	if root == "" {
		t.Skip("set FACET_DMN_CORPUS to a directory of DMN files")
	}
	classes := map[string]int{ClassShown: 0, ClassAnalyzed: 0, ClassNotAnalyzed: 0}
	codes := map[string]int{}
	files, read, malformed, unsupportedRoot := 0, 0, 0, 0
	seen, present, tables, readTables, analyzedTables, readFilled, analyzedFilled := 0, 0, 0, 0, 0, 0, 0
	err := walkCorpus(root, func(path string, data []byte) error {
		files++
		m, err := Parse(string(data))
		status := map[string]string{}
		if err == nil {
			read++
			for _, d := range Inspect(m).Decisions {
				status[d.ID] = d.Class
				present++
				classes[d.Class]++
				for _, diagnostic := range d.Diagnostics {
					codes[diagnostic.Code]++
				}
				t.Run(path+"/"+d.ID, func(t *testing.T) { checkCorpusReport(t, m, d) })
			}
		}
		var inventory corpusInventory
		inventoryErr := xml.Unmarshal(data, &inventory)
		if inventoryErr == nil && inventory.XMLName.Local == "definitions" {
			for _, d := range inventory.Decisions {
				if d.XMLName.Space != inventory.XMLName.Space {
					continue
				}
				seen++
				for _, table := range d.Tables {
					if table.XMLName.Space != inventory.XMLName.Space {
						continue
					}
					tables++
					if err == nil {
						readTables++
					}
					analyzed := status[d.ID] == ClassAnalyzed
					if analyzed {
						analyzedTables++
					}
					complete := len(table.Inputs) != 0 && len(table.Outputs) != 0 && len(table.Rules) != 0
					for _, in := range table.Inputs {
						complete = complete && strings.TrimSpace(in.Expression) != ""
					}
					for _, r := range table.Rules {
						complete = complete && len(r.Outputs) == len(table.Outputs)
						for _, out := range r.Outputs {
							complete = complete && strings.TrimSpace(out) != ""
						}
					}
					if complete && err == nil {
						readFilled++
						if analyzed {
							analyzedFilled++
						}
					}
				}
			}
		}
		if err != nil {
			if inventoryErr != nil {
				malformed++
			} else {
				unsupportedRoot++
			}
			t.Logf("unreadable %s: %s", path, err)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if files == 0 {
		t.Fatal("corpus has no DMN files")
	}
	percent := func(n, total int) float64 {
		if total == 0 {
			return 0
		}
		return 100 * float64(n) / float64(total)
	}
	t.Logf("files=%d read=%d malformed=%d unsupported_root=%d", files, read, malformed, unsupportedRoot)
	t.Logf("decisions shown=%d/%d (%.2f%%) classes=%v diagnostic_codes=%v", present, seen, percent(present, seen), classes, codes)
	t.Logf("tables analyzed=%d/%d (%.2f%%), supported-root tables analyzed=%d/%d (%.2f%%), filled supported-root tables analyzed=%d/%d (%.2f%%)",
		analyzedTables, tables, percent(analyzedTables, tables), analyzedTables, readTables, percent(analyzedTables, readTables),
		analyzedFilled, readFilled, percent(analyzedFilled, readFilled))
}
