//go:build facet_browser

// The fixed scanner runs repository data through the same corpus and drift
// implementation as the local reader. No repository program is executed.
// @facet: workspace/hosting/registry-reader
// @facet-role: related

package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/facet-framework/atlas/backend/recordext"
	"github.com/facet-framework/core/corpus"
	"github.com/facet-framework/core/registry"
)

type snapshot struct {
	ExcludedSubmodules []string          `json:"excludedSubmodules"`
	Files              map[string]string `json:"files"`
	Binaries           map[string]string `json:"binaries"`
}
type input struct {
	snapshot
	Registry   string    `json:"registry"`
	Commit     string    `json:"commit"`
	BaseRef    string    `json:"baseRef"`
	BaseCommit string    `json:"baseCommit"`
	Before     *snapshot `json:"before"`
}

func decode(s snapshot) map[string][]byte {
	out := map[string][]byte{}
	for p, v := range s.Files {
		out[p] = []byte(v)
	}
	for p, v := range s.Binaries {
		b, e := base64.StdEncoding.DecodeString(v)
		if e != nil {
			panic(e)
		}
		out[p] = b
	}
	return out
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run() error {
	root, _ := filepath.Abs("repository")
	inputPath, outputPath := "input.json", "corpus.json"
	if len(os.Args) == 4 {
		root, inputPath, outputPath = os.Args[1], os.Args[2], os.Args[3]
	}
	raw, err := os.ReadFile(inputPath)
	if err != nil {
		return err
	}
	var in input
	if err := json.Unmarshal(raw, &in); err != nil {
		return err
	}
	cfg, err := facet.LoadConfig(root)
	if err != nil {
		return err
	}
	reg, err := cfg.Select(in.Registry)
	if err != nil {
		return err
	}
	// Additional source repositories need independently pinned snapshots.
	if reg.SourceView != nil {
		return fmt.Errorf("source views are not supported by the browser snapshot scanner")
	}
	for _, source := range reg.Sources {
		if filepath.IsAbs(source) || !filepath.IsLocal(source) {
			return fmt.Errorf("source outside repository: %s", source)
		}
		if _, err := os.Stat(filepath.Join(root, source)); err != nil {
			unavailableSubmodule := false
			for _, submodule := range in.ExcludedSubmodules {
				if source == submodule || strings.HasPrefix(source, submodule+"/") || strings.HasPrefix(submodule, source+"/") {
					unavailableSubmodule = true
					break
				}
			}
			if !unavailableSubmodule {
				return fmt.Errorf("source unavailable: %s", source)
			}
		}
	}
	excluded := append([]string{}, in.ExcludedSubmodules...)
	if in.Before != nil {
		excluded = append(excluded, in.Before.ExcludedSubmodules...)
	}
	corpus.RegisterSection("excludedSubmodules", func(facet.Registry) (any, bool) {
		return excluded, len(excluded) > 0
	})
	c, err := corpus.Build(reg, func(s corpus.Status) { data, _ := json.Marshal(s); fmt.Printf("FACET_PROGRESS %s\n", data) })
	if err != nil {
		return err
	}
	// The scanner sorts the dotted files itself (see recordext.AddDottedFiles).
	c.RecordExtensions = nil
	if err := recordext.AddDottedFiles(reg, c.Records); err != nil {
		return err
	}
	config, problems := extensionConfig(c.Facetrc, reg.Name)
	extensions, split := splitExtensions(c.Records, config)
	problems = append(problems, split...)
	if len(extensions) > 0 || len(problems) > 0 {
		c.Index = recordIndex(c.Records)
	}
	after := decode(in.snapshot)
	before := after
	baseline := facet.Baseline{Ref: "HEAD", Kind: facet.BaselineHead, Commit: in.Commit, Scope: facet.ScopeWorkingTree, Status: facet.BaselineOK}
	if in.Before != nil {
		before = decode(*in.Before)
		baseline.Ref, baseline.Kind, baseline.Commit = in.BaseRef, facet.BaselineExplicit, in.BaseCommit
	}
	cs := facet.SnapshotChangeSet(root, baseline, before, after)
	// Use the corpus' actual scan scope (ignore files and source roots included).
	var anchors []facet.Anchor
	for _, file := range c.Scan.AnchoredFiles {
		path := filepath.Join(root, filepath.FromSlash(file.Path))
		anchors = append(anchors, facet.ScanContent(path, after[file.Path])...)
	}
	known := recordIDs(c.Records)
	c.Scan.Drift, c.Scan.ReferenceChanges = facet.RegistryDrift(&cs, reg, anchors, cs.FollowedRecords([]facet.Registry{reg}), known)
	// Commit-pinned snapshots carry no original filesystem modification times.
	for i := range c.Scan.Drift {
		c.Scan.Drift[i].ChangedAt = ""
	}
	c.Scan.DriftBaseline = cs.Baseline
	c.Scan.DriftRepositories = nil
	if c.Scan.Drift == nil {
		c.Scan.Drift = []facet.Drift{}
	}
	if c.Scan.ReferenceChanges == nil {
		c.Scan.ReferenceChanges = []facet.ReferenceChange{}
	}
	data, err := json.Marshal(c)
	if err != nil {
		return err
	}
	if data, err = withExtensions(data, extensions, problems); err != nil {
		return err
	}
	return os.WriteFile(outputPath, data, 0600)
}
