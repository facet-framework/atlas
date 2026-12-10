// @facet: workspace/hosting/workspace-catalogue
// @facet-role: related

package server

import (
	"context"
	"errors"
	"path/filepath"
	"time"

	facet "github.com/facet-framework/core/registry"
)

const workspaceLimitMessage = "workspace load limit exceeded"
const workspaceEntryLimit = 100_000

type scopedBudgetRegistry interface {
	ScopedBudget(context.Context, int64, int) func(facet.Registry) facet.Registry
}

type scopedInventory interface {
	MeasureScoped(facet.Registry, map[string]int64) error
}

func (g *globalServer) acquireScan(ctx context.Context) bool {
	select {
	case g.scans <- struct{}{}:
		return true
	case <-ctx.Done():
		return false
	}
}

func (g *globalServer) releaseScan() { <-g.scans }

func (g *globalServer) measure(ctx context.Context, cat *globalCatalogue, configs map[string]discoveredConfig) {
	inventory, ok := any(new(Corpus)).(scopedInventory)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	scratch := &globalServer{catalogue: *cat, configs: configs, readers: map[string]*Server{},
		newReader: func(reg facet.Registry) *Server { return &Server{Registry: reg} }}
	used := int64(0)
	for i := range cat.Workspaces {
		row := &cat.Workspaces[i]
		reader, err := scratch.reader(row.ID)
		if err != nil {
			continue
		}
		files := map[string]int64{}
		bound := any(reader.Registry).(scopedBudgetRegistry).ScopedBudget(ctx, 8<<20, workspaceEntryLimit)
		if len(reader.Products) == 0 {
			err = inventory.MeasureScoped(bound(reader.Registry), files)
		} else {
			for _, member := range reader.Products {
				if err = inventory.MeasureScoped(bound(member.Registry), files); err != nil {
					break
				}
			}
		}
		reader.StopPlugins()
		delete(scratch.readers, row.ID)
		var oversized bool
		for _, size := range files {
			row.Bytes += min(size, (1<<62)-row.Bytes)
			oversized = oversized || size > 16<<20
		}
		limit := int64(cat.LimitMiB) << 20
		row.LimitExceeded = err != nil || oversized || row.Bytes > limit-used
		if !row.LimitExceeded {
			used += row.Bytes
		}
	}
	totalWorkspaceSizes(cat)
}

func totalWorkspaceSizes(cat *globalCatalogue) {
	cat.TotalBytes = 0
	for pattern, result := range cat.PatternsChecked {
		result.Bytes = 0
		cat.PatternsChecked[pattern] = result
	}
	for _, row := range cat.Workspaces {
		cat.TotalBytes += min(row.Bytes, (1<<62)-cat.TotalBytes)
		// Attribute each tree to the first matching pattern, including overlapping globs.
		for _, pattern := range cat.Patterns {
			matches := pattern == row.Root
			if filepath.Dir(pattern) == filepath.Dir(row.Root) {
				match, _ := filepath.Match(filepath.Base(pattern), filepath.Base(row.Root))
				matches = matches || match
			}
			if matches {
				result := cat.PatternsChecked[pattern]
				result.Bytes += min(row.Bytes, (1<<62)-result.Bytes)
				cat.PatternsChecked[pattern] = result
				break
			}
		}
	}
}

func (g *globalServer) loadBudget(id string, reg facet.Registry, ctx context.Context) (func(facet.Registry) facet.Registry, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	var reserved int64
	var allowed bool
	for _, row := range g.catalogue.Workspaces {
		if row.ID == id {
			allowed = !row.LimitExceeded
		} else if !row.LimitExceeded {
			reserved += min(row.Bytes, (1<<62)-reserved)
		}
	}
	if budget, ok := any(reg).(scopedBudgetRegistry); allowed && ok {
		return budget.ScopedBudget(ctx, max(0, (int64(g.catalogue.LimitMiB)<<20)-reserved), workspaceEntryLimit), nil
	}
	return nil, errors.New(workspaceLimitMessage)
}

func (g *globalServer) noteUsage(id string, reader *Server, reg facet.Registry, limited bool) {
	usage, ok := any(reg).(interface{ ScopedReadUsage() int64 })
	if !ok {
		return
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.readers[id] != reader {
		return
	}
	for i := range g.catalogue.Workspaces {
		row := &g.catalogue.Workspaces[i]
		if row.ID == id {
			if limited {
				row.Bytes = max(row.Bytes, usage.ScopedReadUsage())
			} else {
				row.Bytes = usage.ScopedReadUsage()
			}
			row.LimitExceeded = limited
			totalWorkspaceSizes(&g.catalogue)
			return
		}
	}
}
