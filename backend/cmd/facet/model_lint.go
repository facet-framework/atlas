package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/facet-framework/atlas/backend/internal/bundledsums"
	"github.com/facet-framework/atlas/backend/internal/models"
	"github.com/facet-framework/atlas/plugins/shared/modellint"
	"github.com/facet-framework/core/cli"
	"github.com/facet-framework/core/registry"
	"github.com/spf13/cobra"
)

// Core runs installed lint plugins. The composed command also runs the two
// model sidecars shipped beside its executable, using Atlas model settings.
func registerModelLint(root *cobra.Command) {
	command, _, err := root.Find([]string{"lint"})
	if err != nil || command == root {
		panic("Core lint command is unavailable")
	}
	coreLint := command.RunE
	command.RunE = func(cmd *cobra.Command, args []string) error {
		staged, _ := cmd.Flags().GetBool("staged")
		skip, _ := cmd.Flags().GetStringSlice("skip")
		if staged || slices.Contains(skip, "plugin-lint") {
			return coreLint(cmd, args)
		}
		cfg, err := cli.ConfigForCommand(cmd)
		if err != nil {
			return err
		}
		root := cli.ResolveRoot(cmd)
		registry, _ := cmd.Flags().GetString("registry")
		if registry != "" {
			if _, err := cfg.Select(registry); err != nil {
				return err
			}
		}
		bundled := &modelSidecars{running: map[string]*facet.Sidecar{}}
		defer bundled.close()
		findings := models.Lint(cmd.Context(), root, cfg, registry, bundled.call)
		if len(findings) == 0 {
			return coreLint(cmd, args)
		}

		today, _ := cmd.Flags().GetString("today")
		if today == "" {
			today = time.Now().UTC().Format("2006-01-02")
		}
		opts := facet.LintOptions{
			Scan: facet.ScanOptionsFromEnv(), Skip: map[string]bool{}, Today: today,
			Registry: registry, PluginsDir: cli.PluginsDir(),
		}
		opts.Scan.View = cfg.All()[0].SourceView
		for _, check := range skip {
			opts.Skip[check] = true
		}
		report, err := facet.LintAll(root, opts)
		if err != nil {
			return err
		}
		report.Findings = append(report.Findings, findings...)
		asJSON, _ := cmd.Flags().GetBool("json")
		out := cmd.OutOrStdout()
		if asJSON {
			encoder := json.NewEncoder(out)
			encoder.SetIndent("", "  ")
			if err := encoder.Encode(report); err != nil {
				return err
			}
		} else {
			printModelLintReport(out, report)
		}
		if report.Failed() {
			return modelLintFailure{}
		}
		return nil
	}
}

type modelLintFailure struct{}

func (modelLintFailure) Error() string { return "lint found errors" }
func (modelLintFailure) Silent() bool  { return true }

type modelSidecars struct {
	running map[string]*facet.Sidecar
}

func (s *modelSidecars) call(ctx context.Context, id string, raw json.RawMessage) (facet.SidecarReply, error) {
	sidecar := s.running[id]
	if sidecar == nil {
		platform := runtime.GOOS + "-" + runtime.GOARCH
		sum := bundledsums.Sum(id, platform)
		if sum == "" {
			return facet.SidecarReply{}, fmt.Errorf("this build carries no measured checksum for its %s sidecar", id)
		}
		exe, err := os.Executable()
		if err != nil {
			return facet.SidecarReply{}, err
		}
		bin := id
		if runtime.GOOS == "windows" {
			bin += ".exe"
		}
		sidecar, err = facet.NewSidecar(facet.SidecarSpec{Bin: filepath.Join(filepath.Dir(exe), bin), SHA256: sum})
		if err != nil {
			return facet.SidecarReply{}, err
		}
		s.running[id] = sidecar
	}
	if len(raw) > modellint.MaxRequestBytes {
		return facet.SidecarReply{}, fmt.Errorf("model lint inputs exceed %d bytes", modellint.MaxRequestBytes)
	}
	return sidecar.Call(ctx, facet.SidecarCall{Tool: facet.PluginLintTool, Args: raw})
}

func (s *modelSidecars) close() {
	for _, sidecar := range s.running {
		sidecar.Stop()
	}
}

// The Core text renderer is private. Keep the composed report's text and
// warning breakdown aligned with the CLI's existing presentation.
func printModelLintReport(out io.Writer, report facet.Report) {
	errs, warnings, infos := 0, map[string]int{}, map[string]int{}
	for _, finding := range report.Findings {
		marker := string(finding.Severity)
		switch finding.Severity {
		case facet.SeverityError:
			errs++
		case facet.SeverityInfo:
			infos[finding.Check]++
		default:
			marker = "warning"
			warnings[finding.Check]++
		}
		location := finding.Path
		if location == "" {
			location = finding.ID
		}
		if finding.Registry != "" {
			location = "[" + finding.Registry + "] " + location
		}
		fmt.Fprintf(out, "%s: %s: %s\n", marker, location, finding.Message)
		if finding.Hint != "" {
			fmt.Fprintf(out, "       %s\n", finding.Hint)
		}
	}
	var scope string
	if names := report.Checked.Registries; len(names) > 0 {
		word := "registry"
		if len(names) > 1 {
			word = "registries"
		}
		scope = fmt.Sprintf(" across %d %s (%s)", len(names), word, strings.Join(names, ", "))
	}
	nWarn, breakdown := lintCounts(warnings)
	fmt.Fprintf(out, "\n%d record(s), %d anchor(s) checked%s — %d error(s), %d warning(s)%s",
		report.Checked.Records, report.Checked.Anchors, scope, errs, nWarn, breakdown)
	if nInfo, breakdown := lintCounts(infos); nInfo > 0 {
		suffix := "s"
		if nInfo == 1 {
			suffix = ""
		}
		fmt.Fprintf(out, ", %d info%s%s", nInfo, suffix, breakdown)
	}
	fmt.Fprintln(out)
}

func lintCounts(counts map[string]int) (int, string) {
	var total int
	var keys []string
	for name, count := range counts {
		total += count
		keys = append(keys, name)
	}
	if total == 0 {
		return 0, ""
	}
	slices.SortFunc(keys, func(a, b string) int {
		if counts[a] != counts[b] {
			return counts[b] - counts[a]
		}
		return strings.Compare(a, b)
	})
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		parts = append(parts, fmt.Sprintf("%s=%d", key, counts[key]))
	}
	return total, " (" + strings.Join(parts, ", ") + ")"
}
