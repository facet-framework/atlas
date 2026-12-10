package main

import (
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/facet-framework/atlas/backend/internal/review"
	"github.com/facet-framework/core/cli"
	"github.com/spf13/cobra"
)

// @facet: workspace/hosting/registry-review
// @facet-role: primary
//
// newReviewCmd publishes the scenario source changes staged in the reader or
// through MCP: list them, write them as a patch, or commit them to a branch.
func newReviewCmd() *cobra.Command {
	cmd := &cobra.Command{
		Use:   "review",
		Short: "Publish scenario source changes staged in Atlas",
		Long: `Atlas never writes into the registry it reads. A scenario confirmed in the
reader as the owner's, or marked by an agent through MCP as derived from code
review, is staged in Atlas's working directory for this project:

  ${XDG_STATE_HOME:-~/.local/state}/facet/atlas/<project>-<hash>/review.json

'facet review status' lists what is staged. 'facet review patch' writes it as a
Git patch that changes exactly each scenario's 'source:' line. 'facet review
apply' commits that patch to a new branch for a pull request.

A change whose record was edited after it was staged is stale; patch and apply
skip it with a warning.`,
	}
	cmd.AddCommand(newReviewStatusCmd(), newReviewPatchCmd(), newReviewApplyCmd())
	return cmd
}

// reviewStore opens the state of the project the command runs in.
func reviewStore(cmd *cobra.Command) (*review.Store, error) {
	cfg, err := cli.ConfigForCommand(cmd)
	if err != nil {
		return nil, err
	}
	reg, err := cfg.Select("")
	if err != nil {
		return nil, err
	}
	return review.Open(reg.Root)
}

func newReviewStatusCmd() *cobra.Command {
	var asJSON bool
	cmd := &cobra.Command{
		Use:   "status",
		Short: "List the staged scenario source changes, grouped by record",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			store, err := reviewStore(cmd)
			if err != nil {
				return err
			}
			view, err := store.View()
			if err != nil {
				return err
			}
			out := cmd.OutOrStdout()
			if asJSON {
				encoder := json.NewEncoder(out)
				encoder.SetIndent("", "  ")
				return encoder.Encode(view)
			}
			printReviewStatus(out, view)
			return nil
		},
	}
	cmd.Flags().BoolVar(&asJSON, "json", false, "print the state as JSON")
	return cmd
}

func printReviewStatus(out io.Writer, view review.View) {
	fmt.Fprintln(out, "Review state:", view.StateFile)
	switch {
	case view.Session.Active && view.Session.Scope != "":
		fmt.Fprintf(out, "Session:      active since %s, scope %s\n", formatReviewTime(view.Session.StartedAt), view.Session.Scope)
	case view.Session.Active:
		fmt.Fprintf(out, "Session:      active since %s, whole registry\n", formatReviewTime(view.Session.StartedAt))
	default:
		fmt.Fprintln(out, "Session:      none")
	}
	if len(view.Entries) == 0 {
		fmt.Fprintln(out, "\nNothing is staged.")
		return
	}
	stale := 0
	var last string
	for _, entry := range view.Entries {
		if entry.ID != last {
			fmt.Fprintf(out, "\n%s (%s)\n", entry.ID, entry.Path)
			last = entry.ID
		}
		mark := ""
		if entry.Stale {
			mark = "  STALE: the record changed since this was staged"
			stale++
		}
		fmt.Fprintf(out, "  %s: %s -> %s  [%s, %s]%s\n", entry.Scenario, review.Describe(entry.From), entry.To,
			entry.StagedBy, entry.StagedAt.Local().Format("2006-01-02 15:04"), mark)
	}
	fmt.Fprintf(out, "\n%d staged, %d stale.", len(view.Entries), stale)
	if stale > 0 {
		fmt.Fprint(out, " Stage a stale change again in the reader to keep it.")
	}
	fmt.Fprintln(out)
}

func formatReviewTime(at *time.Time) string {
	if at == nil {
		return "an unknown time"
	}
	return at.Local().Format("2006-01-02 15:04")
}

// reportSkipped names each skipped entry on stderr.
func reportSkipped(cmd *cobra.Command, skipped []review.Skipped) {
	for _, skip := range skipped {
		fmt.Fprintf(cmd.ErrOrStderr(), "warning: skipped %s#%s: %s\n", skip.Entry.ID, skip.Entry.Scenario, skip.Reason)
	}
}

func newReviewPatchCmd() *cobra.Command {
	var output string
	cmd := &cobra.Command{
		Use:   "patch",
		Short: "Write the staged changes as a Git patch",
		Long: `Writes a unified Git diff that sets each staged scenario's 'source:' line:
inserted below the scenario's id, replaced in place, or removed. Comments,
ordering, quoting and indentation stay as they are. Paths are relative to the
top of the Git work tree, so 'git apply' takes the patch there.`,
		Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			store, err := reviewStore(cmd)
			if err != nil {
				return err
			}
			state, err := store.Load()
			if err != nil {
				return err
			}
			if len(state.Entries) == 0 {
				return fmt.Errorf("nothing is staged in %s", store.Path())
			}
			prefix, err := review.GitPrefix(cmd.Context(), store.Root())
			if err != nil {
				prefix = ""
			}
			plan := store.Patch(state.Entries, prefix)
			reportSkipped(cmd, plan.Skipped)
			if len(plan.Applied) == 0 {
				return fmt.Errorf("every staged change was skipped; nothing to patch")
			}
			if output == "" || output == "-" {
				_, err = io.WriteString(cmd.OutOrStdout(), plan.Diff)
				return err
			}
			if err := os.WriteFile(output, []byte(plan.Diff), 0o644); err != nil {
				return err
			}
			fmt.Fprintf(cmd.ErrOrStderr(), "Wrote %d change(s) in %d record(s) to %s\n", len(plan.Applied), len(plan.Files), output)
			return nil
		},
	}
	cmd.Flags().StringVarP(&output, "output", "o", "", "write the patch to this file instead of stdout")
	return cmd
}

func newReviewApplyCmd() *cobra.Command {
	var branch string
	var keep bool
	cmd := &cobra.Command{
		Use:   "apply",
		Short: "Commit the staged changes to a new branch",
		Long: `Creates a branch from HEAD (default review/scenario-sources-<yyyymmdd-hhmm>),
applies the patch 'facet review patch' writes, and commits it. Nothing is
pushed. Records with uncommitted changes are refused. The applied changes leave
the staged state unless --keep is given.`,
		Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			store, err := reviewStore(cmd)
			if err != nil {
				return err
			}
			result, err := store.Apply(cmd.Context(), review.ApplyOptions{Branch: branch, Keep: keep})
			reportSkipped(cmd, result.Plan.Skipped)
			if err != nil {
				return err
			}
			out := cmd.OutOrStdout()
			ids := map[string]bool{}
			for _, entry := range result.Plan.Applied {
				ids[entry.ID] = true
			}
			fmt.Fprintf(out, "Branch: %s\n", result.Branch)
			fmt.Fprintf(out, "Commit: %s\n", result.Commit)
			fmt.Fprintf(out, "Applied %d change(s) in %d record(s): %s\n", len(result.Plan.Applied), len(ids),
				strings.Join(slices.Sorted(maps.Keys(ids)), ", "))
			if keep {
				fmt.Fprintln(out, "The applied changes stay staged (--keep).")
			}
			fmt.Fprintf(out, "Next: git push -u origin %s, then open a pull request for it.\n", result.Branch)
			return nil
		},
	}
	cmd.Flags().StringVar(&branch, "branch", "", "branch to create (default review/scenario-sources-<yyyymmdd-hhmm>)")
	cmd.Flags().BoolVar(&keep, "keep", false, "keep the applied changes staged")
	return cmd
}
