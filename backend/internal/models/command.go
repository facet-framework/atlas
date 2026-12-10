// Package models implements the composed Atlas model export command.
package models

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/facet-framework/core/cli"
	"github.com/facet-framework/core/registry"
	"github.com/spf13/cobra"
)

const defaultOutput = "docs/models/rendered"

// @facet: customization/documents/model-rendering
// @facet-role: primary

func NewCommand() *cobra.Command {
	var check bool
	var out string
	models := &cobra.Command{Use: "models", Short: "Work with project models"}
	render := &cobra.Command{
		Use:   "render",
		Short: "Export DMN decision tables and BPMN diagrams as SVG",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := cli.ConfigForCommand(cmd)
			if err != nil {
				return err
			}
			root := cli.ResolveRoot(cmd)
			fix := "facet models render"
			if cmd.Flags().Changed("root") {
				fix += " --root " + shellQuote(root)
			}
			if out != "" {
				fix += " --out " + shellQuote(out)
			}
			return run(root, cfg, out, check, fix, cmd.ErrOrStderr())
		},
	}
	render.Flags().BoolVar(&check, "check", false, "Report generated files that differ without writing")
	render.Flags().StringVar(&out, "out", "", "Output directory, relative to the working directory if not absolute")
	models.AddCommand(render)
	return models
}

type reportedFailure struct{}

func (reportedFailure) Error() string { return "model rendering failed" }
func (reportedFailure) Silent() bool  { return true }

type source struct {
	path    string
	dir     string
	modeler bool
}

// withoutModelerSources keeps the registry-maintained models for an
// in-repository render. A modeler owns its diagrams, so their SVGs never land
// in the repository; each skipped directory is named once so that a mixed
// project still renders its registry models. A render that would skip every
// model is refused, because it would otherwise succeed without output.
func withoutModelerSources(sources []source, diagnostics io.Writer) ([]source, error) {
	var kept []source
	skipped := map[string]int{}
	var order []string
	var first string
	for _, model := range sources {
		if !model.modeler {
			kept = append(kept, model)
			continue
		}
		if first == "" {
			first = model.path
		}
		if skipped[model.dir] == 0 {
			order = append(order, model.dir)
		}
		skipped[model.dir]++
	}
	if len(kept) == 0 && first != "" {
		return nil, fmt.Errorf("%s is maintained by a modeler, so its SVGs require --out outside the repository", first)
	}
	for _, dir := range order {
		fmt.Fprintf(diagnostics, "skipped %d model(s) in %s: maintained by a modeler; render them with --out outside the repository\n", skipped[dir], dir)
	}
	return kept, nil
}

func run(root string, cfg *facet.Config, out string, check bool, fix string, diagnostics io.Writer) error {
	project, err := os.OpenRoot(root)
	if err != nil {
		return err
	}
	defer project.Close()
	sources, err := collectSources(project, cfg)
	if err != nil {
		return err
	}
	destination, external, err := outputPath(root, out)
	if err != nil {
		return err
	}
	if !external {
		sources, err = withoutModelerSources(sources, diagnostics)
		if err != nil {
			return err
		}
	}
	exports := renderSources(project, sources, diagnostics)
	var output *os.Root
	if !check {
		if err := os.MkdirAll(destination, 0o755); err != nil {
			return err
		}
	}
	output, err = os.OpenRoot(destination)
	if err != nil && !(check && errors.Is(err, fs.ErrNotExist)) {
		return err
	}
	if output != nil {
		defer output.Close()
	}
	if check {
		// Inside the repository, report paths relative to its root so a CI
		// log names the same file on every machine.
		shown := destination
		if !external {
			if rel, err := filepath.Rel(root, destination); err == nil {
				shown = filepath.ToSlash(rel)
			}
		}
		return exports.check(output, shown, fix, diagnostics)
	}
	if err := exports.write(output); err != nil {
		return err
	}
	if len(exports.failed) != 0 {
		return reportedFailure{}
	}
	return nil
}

func collectSources(root *os.Root, cfg *facet.Config) ([]source, error) {
	var sources []source
	for _, kind := range []struct {
		dir, ext string
		config   *facet.ModelConfig
	}{
		{cfg.DMNDirectory(), ".dmn", cfg.DMN},
		{cfg.BPMNDirectory(), ".bpmn", cfg.BPMN},
	} {
		modeler := kind.config == nil || kind.config.MaintainedBy != facet.ModelMaintainedByRegistry
		err := fs.WalkDir(root.FS(), kind.dir, func(name string, entry fs.DirEntry, err error) error {
			if name == kind.dir && errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			if err != nil {
				return err
			}
			if name == kind.dir && !entry.IsDir() {
				return fmt.Errorf("%s is not a model directory", name)
			}
			if entry.Type().IsRegular() && strings.EqualFold(filepath.Ext(name), kind.ext) {
				sources = append(sources, source{path: name, dir: kind.dir, modeler: modeler})
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return sources, nil
}

func outputPath(root, out string) (destination string, external bool, err error) {
	project, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", false, err
	}
	useDefault := out == ""
	if useDefault {
		out = filepath.Join(root, defaultOutput)
	}
	absolute, err := filepath.Abs(out)
	if err != nil {
		return "", false, err
	}
	destination, err = resolveNewPath(absolute)
	if err != nil {
		return "", false, err
	}
	// An explicit in-repository path does not become external through a
	// symlink, and an external path cannot point back into the repository.
	external = !within(root, absolute) && !within(repositoryRoot(project), destination)
	if useDefault && !within(project, destination) {
		return "", false, errors.New("the default model output must stay inside the repository")
	}
	return destination, external, nil
}

// A project selected with --root may be below the Git worktree root.
func repositoryRoot(project string) string {
	for dir := project; ; dir = filepath.Dir(dir) {
		git := filepath.Join(dir, ".git")
		if info, err := os.Stat(git); err == nil {
			if info.Mode().IsRegular() {
				return dir // linked worktree or submodule
			}
			if info, err := os.Stat(filepath.Join(git, "HEAD")); err == nil && info.Mode().IsRegular() {
				return dir
			}
		}
		if filepath.Dir(dir) == dir {
			return project
		}
	}
}

func within(root, name string) bool {
	rel, err := filepath.Rel(root, name)
	return err == nil && filepath.IsLocal(rel)
}

func resolveNewPath(name string) (string, error) {
	resolved, err := filepath.EvalSymlinks(name)
	if err == nil || !errors.Is(err, fs.ErrNotExist) {
		return resolved, err
	}
	// EvalSymlinks also returns ErrNotExist for a dangling symlink.
	if _, statErr := os.Lstat(name); !errors.Is(statErr, fs.ErrNotExist) {
		return "", err
	}
	parent := filepath.Dir(name)
	if parent == name {
		return "", err
	}
	resolved, err = resolveNewPath(parent)
	if err != nil {
		return "", err
	}
	return filepath.Join(resolved, filepath.Base(name)), nil
}

func shellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", `'"'"'`) + "'"
}
