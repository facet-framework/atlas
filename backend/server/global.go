// @facet: workspace/hosting/workspace-catalogue
// @facet-role: primary

package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"time"

	facet "github.com/facet-framework/core/registry"
	"gopkg.in/yaml.v3"
)

const (
	globalPath      = "/api/global/workspaces"
	configLimit     = 256 << 10
	maxPatterns     = 32
	maxWorkspaces   = 256
	defaultLimitMiB = 128
	maxLimitMiB     = 512
)

type globalSettings struct {
	Patterns []string `json:"patterns"`
	Default  string   `json:"default"`
	LimitMiB int      `json:"limitMiB"`
}

type globalWorkspace struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Root          string `json:"root"`
	Problem       string `json:"problem,omitempty"`
	Bytes         int64  `json:"bytes"`
	LimitExceeded bool   `json:"limitExceeded,omitempty"`
}

type globalPatternResult struct {
	Matches int    `json:"matches"`
	Bytes   int64  `json:"bytes"`
	Problem string `json:"problem,omitempty"`
}

type globalCatalogue struct {
	globalSettings
	TotalBytes      int64                          `json:"totalBytes"`
	Workspaces      []globalWorkspace              `json:"workspaces"`
	Problems        []string                       `json:"problems"`
	PatternsChecked map[string]globalPatternResult `json:"patternsChecked"`
}

type discoveredConfig struct {
	root      string
	identity  os.FileInfo
	digest    [32]byte
	workspace map[string]facet.WorkspaceMember
}

type globalServer struct {
	settingsFile string
	newReader    func(facet.Registry) *Server
	mu           sync.Mutex
	catalogue    globalCatalogue
	configs      map[string]discoveredConfig
	readers      map[string]*Server
	scans        chan struct{}
	tools        sync.Map
	// instanceDir keeps the one identifier this global reader reports for
	// every workspace it serves; empty reports none.
	instanceDir  string
	instanceOnce sync.Once
	instanceID   string
}

// GlobalOption adjusts a global reader built by NewGlobal.
type GlobalOption func(*globalServer)

// WithInstanceDir keeps the global reader's identifier in dir, as
// Server.InstanceDir does for one registry root.
func WithInstanceDir(dir string) GlobalOption {
	return func(g *globalServer) { g.instanceDir = dir }
}

// NewGlobal discovers workspace configuration without opening any registry.
func NewGlobal(ctx context.Context, settingsFile string, newReader func(facet.Registry) *Server, options ...GlobalOption) (http.Handler, func(), error) {
	var settings globalSettings
	raw, err := readSmallFile(settingsFile)
	if err == nil {
		if err := json.Unmarshal(raw, &settings); err != nil {
			return nil, nil, fmt.Errorf("read Atlas workspace settings: %w", err)
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, nil, err
	}
	catalogue, configs, err := discoverGlobal(ctx, settings)
	if err != nil {
		return nil, nil, err
	}
	g := &globalServer{settingsFile: settingsFile, newReader: newReader, catalogue: catalogue, configs: configs, readers: map[string]*Server{}}
	for _, option := range options {
		option(g)
	}
	g.scans = make(chan struct{}, 1)
	g.measure(ctx, &catalogue, configs)
	g.catalogue = catalogue
	browser := sameServerOnly(g)
	return localHostOnly(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == workspaceToolsPath {
			g.serveWorkspaceTools(w, r)
			return
		}
		browser.ServeHTTP(w, r)
	})), g.close, nil
}

func (g *globalServer) close() {
	g.mu.Lock()
	defer g.mu.Unlock()
	for id, reader := range g.readers {
		reader.StopPlugins()
		delete(g.readers, id)
	}
}

func (g *globalServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case globalPath, globalPath + "/validate":
		g.settings(w, r)
		return
	case RepoStatePath:
		g.repoState(w, r)
		return
	}
	id := r.URL.Query().Get("workspace")
	isAPI := strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, PluginFilesPrefix)
	// Installed plugins may still use the host's older, unqualified API URLs.
	// Browser subresource requests can inherit the selection from their page.
	if id == "" && isAPI && sameServerOrigin(r) {
		if page, err := url.Parse(r.Referer()); err == nil && page.Scheme == "http" && page.Host == r.Host {
			id = page.Query().Get("workspace")
		}
	}
	if id != "" {
		g.mu.Lock()
		reader, err := g.reader(id)
		g.mu.Unlock()

		if err == nil {
			reader.Handler().ServeHTTP(w, r)
			return
		}
		if r.URL.Path == StreamPath {
			w.Header().Set("Content-Type", "text/event-stream")
			w.Header().Set("Cache-Control", "no-store")
			body, _ := json.Marshal(map[string]string{"message": err.Error()})
			fmt.Fprintf(w, "event: failed\ndata: %s\n\n", body)
			return
		}
		if isAPI {
			http.Error(w, err.Error(), http.StatusUnprocessableEntity)
			return
		}
	}
	if isAPI {
		http.NotFound(w, r)
		return
	}
	(&spaHandler{files: http.FS(Assets())}).ServeHTTP(w, r)
}

// repoState answers for every workspace with the global reader's one
// identifier: one origin serves them all, so switching the workspace is not
// another service. It runs no Git; the global reader reads no checkout state.
// It names no registry: the answer stands for every workspace at once, so it
// cannot name the one a page shows.
func (g *globalServer) repoState(w http.ResponseWriter, r *http.Request) {
	if !allowLocalRead(w, r, "read the repository's state") {
		return
	}
	g.instanceOnce.Do(func() {
		if g.instanceDir == "" {
			return
		}
		id, err := loadInstanceID(g.instanceDir, "global:"+canonicalPath(g.settingsFile))
		if err != nil {
			log.Printf("global reader instance identifier: %v", err)
			return
		}
		g.instanceID = id
	})
	writeJSON(w, repoStateResponse{Global: true, Instance: g.instanceID})
}

func (g *globalServer) settings(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodGet && r.URL.Path == globalPath {
		g.mu.Lock()
		defer g.mu.Unlock()
		writeJSON(w, g.catalogue)
		return
	}
	if r.Method != http.MethodPost || r.Header.Get("Origin") == "" || !sameServerOrigin(r) {
		http.Error(w, "use a same-origin settings request", http.StatusForbidden)
		return
	}
	var settings globalSettings
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&settings); err != nil || decoder.Decode(new(any)) != io.EOF {
		http.Error(w, "invalid workspace settings", http.StatusBadRequest)
		return
	}
	if !g.acquireScan(r.Context()) {
		return
	}
	defer g.releaseScan()
	catalogue, configs, err := discoverGlobal(r.Context(), settings)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	g.measure(r.Context(), &catalogue, configs)
	if r.Context().Err() != nil {
		return
	}
	if r.URL.Path == globalPath {
		g.mu.Lock()
		defer g.mu.Unlock()
		if err := saveGlobalSettings(g.settingsFile, catalogue.globalSettings); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		g.refreshReaders(catalogue, configs)
		g.catalogue, g.configs = catalogue, configs
	}
	writeJSON(w, catalogue)
}

// Keep live readers when only the default or search patterns changed. A reader
// relies on every discovered configuration in its tree, including nested members.
func (g *globalServer) refreshReaders(catalogue globalCatalogue, configs map[string]discoveredConfig) {
	for id, reader := range g.readers {
		idx := slices.IndexFunc(catalogue.Workspaces, func(w globalWorkspace) bool {
			return w.ID == id && w.Problem == ""
		})
		if idx >= 0 {
			err := walkGlobal(configs, catalogue.Workspaces[idx].Root, func(config discoveredConfig, _, _ string) error {
				previous := g.configs[config.root]
				if previous.digest != config.digest || !os.SameFile(previous.identity, config.identity) {
					return errors.New("workspace configuration changed")
				}
				return nil
			})
			if err == nil {
				continue
			}
		}
		go reader.StopPlugins()
		delete(g.readers, id)
	}
}

func saveGlobalSettings(path string, settings globalSettings) error {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(filepath.Dir(path), ".workspaces-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	err = json.NewEncoder(file).Encode(settings)
	closeErr := file.Close()
	if err := errors.Join(err, closeErr); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

func readSmallFile(path string) ([]byte, error) {
	root, err := os.OpenRoot(filepath.Dir(path))
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return readSmallFileAt(root, filepath.Base(path))
}

func readSmallFileAt(root *os.Root, name string) ([]byte, error) {
	path := filepath.Join(root.Name(), name)
	info, err := root.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > configLimit {
		return nil, fmt.Errorf("%s must be a regular file of at most %d bytes", path, configLimit)
	}
	file, err := openGlobalFile(root, name)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return nil, fmt.Errorf("%s changed while opening", path)
	}
	data, err := io.ReadAll(io.LimitReader(file, configLimit+1))
	if len(data) > configLimit {
		return nil, fmt.Errorf("%s exceeds %d bytes", path, configLimit)
	}
	return data, err
}

// Each pattern names an exact directory or applies a single glob to sibling
// directories. Discovery never walks down a project tree.
func globalMatches(ctx context.Context, pattern string, visit func(string) error) error {
	if len(pattern) > 1024 || !filepath.IsAbs(pattern) || filepath.Clean(pattern) != pattern {
		return fmt.Errorf("%q must be a clean absolute directory pattern", pattern)
	}
	parent, leaf := filepath.Dir(pattern), filepath.Base(pattern)
	if strings.ContainsAny(parent, "*?[") {
		return fmt.Errorf("%q: only the last path segment may contain a glob", pattern)
	}
	if !strings.ContainsAny(leaf, "*?[") {
		return visit(pattern)
	}
	if _, err := filepath.Match(leaf, ""); err != nil {
		return err
	}
	root, err := openGlobalDirectory(parent)
	if err != nil {
		return err
	}
	defer root.Close()
	dir, err := root.Open(".")
	if err != nil {
		return err
	}
	defer dir.Close()
	const maxEntries = 8192
	for count := 0; count < maxEntries; {
		if err := ctx.Err(); err != nil {
			return err
		}
		entries, err := dir.ReadDir(128)
		for _, entry := range entries {
			count++
			if match, _ := filepath.Match(leaf, entry.Name()); match && entry.IsDir() {
				if problem := visit(filepath.Join(parent, entry.Name())); problem != nil {
					return problem
				}
			}
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
	}
	return fmt.Errorf("%q exceeds %d directory entries", pattern, maxEntries)
}

// Open each approved directory component relative to the preceding handle.
// Checking identity on the returned handle also detects a replacement between
// the component check and OpenRoot.
func openGlobalDirectory(path string) (*os.Root, error) {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return nil, fmt.Errorf("%s must be a clean absolute directory", path)
	}
	volume := filepath.VolumeName(path)
	separator := string(filepath.Separator)
	current, err := os.OpenRoot(volume + separator)
	if err != nil {
		return nil, err
	}
	for component := range strings.SplitSeq(strings.TrimPrefix(path[len(volume):], separator), separator) {
		if component == "" {
			continue
		}
		before, err := current.Lstat(component)
		if err != nil {
			current.Close()
			return nil, err
		}
		if !before.IsDir() {
			current.Close()
			return nil, fmt.Errorf("%s uses a symbolic link or contains a non-directory component", path)
		}
		next, err := current.OpenRoot(component)
		current.Close()
		if err != nil {
			return nil, err
		}
		actual, err := next.Stat(".")
		if err != nil || !os.SameFile(before, actual) {
			next.Close()
			return nil, fmt.Errorf("%s changed while opening", path)
		}
		current = next
	}
	return current, nil
}

func discoverDirectory(directory string) (os.FileInfo, []byte, error) {
	root, err := openGlobalDirectory(directory)
	if err != nil {
		return nil, nil, err
	}
	defer root.Close()
	identity, err := root.Stat(".")
	if err != nil {
		return nil, nil, err
	}
	data, err := readSmallFileAt(root, facet.ConfigName)
	return identity, data, err
}

func workspaceID(root string) string {
	sum := sha256.Sum256([]byte(root))
	return hex.EncodeToString(sum[:16])
}

func discoverGlobal(ctx context.Context, settings globalSettings) (globalCatalogue, map[string]discoveredConfig, error) {
	if settings.LimitMiB == 0 {
		settings.LimitMiB = defaultLimitMiB
	}
	if settings.LimitMiB < 1 || settings.LimitMiB > maxLimitMiB {
		return globalCatalogue{}, nil, fmt.Errorf("workspace load limit must be between 1 and %d MiB", maxLimitMiB)
	}
	cat := globalCatalogue{globalSettings: settings, Workspaces: []globalWorkspace{}, Problems: []string{}, PatternsChecked: map[string]globalPatternResult{}}
	configs := map[string]discoveredConfig{}
	if len(settings.Patterns) > maxPatterns {
		return cat, nil, fmt.Errorf("enter at most %d workspace patterns", maxPatterns)
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	for _, pattern := range settings.Patterns {
		result := globalPatternResult{}
		startProblems := len(cat.Problems)
		err := globalMatches(ctx, pattern, func(root string) error {
			if err := ctx.Err(); err != nil {
				return err
			}
			if _, found := configs[root]; found {
				result.Matches++
				return nil
			}
			identity, data, err := discoverDirectory(root)
			if errors.Is(err, os.ErrNotExist) {
				return nil
			}
			if err != nil {
				cat.Problems = append(cat.Problems, err.Error())
				return nil
			}
			if len(configs) >= maxWorkspaces {
				return fmt.Errorf("found more than %d workspace configurations", maxWorkspaces)
			}
			var declarations struct {
				Workspace map[string]facet.WorkspaceMember `yaml:"workspace"`
			}
			if err := yaml.Unmarshal(data, &declarations); err != nil {
				cat.Problems = append(cat.Problems, fmt.Sprintf("%s: %v", root, err))
				return nil
			}
			configs[root] = discoveredConfig{root: root, identity: identity, digest: sha256.Sum256(data), workspace: declarations.Workspace}
			result.Matches++
			return nil
		})
		if err != nil {
			cat.Problems = append(cat.Problems, fmt.Sprintf("%s: %v", pattern, err))
		}
		if len(cat.Problems) > startProblems {
			result.Problem = cat.Problems[startProblems]
		}
		cat.PatternsChecked[pattern] = result
	}
	members := map[string]bool{}
	for root, config := range configs {
		for _, member := range config.workspace {
			target := memberRoot(root, member.Path)
			if target != root && configs[target].root != "" {
				members[target] = true
			}
		}
	}
	for root := range configs {
		if err := walkGlobal(configs, root, nil); err != nil {
			cat.Problems = append(cat.Problems, fmt.Sprintf("%s: %v", root, err))
			if !members[root] {
				cat.Workspaces = append(cat.Workspaces, globalWorkspace{ID: workspaceID(root), Root: root, Name: filepath.Base(root), Problem: err.Error()})
			}
		} else if !members[root] {
			cat.Workspaces = append(cat.Workspaces, globalWorkspace{ID: workspaceID(root), Root: root, Name: filepath.Base(root)})
		}
	}
	slices.SortFunc(cat.Workspaces, func(a, b globalWorkspace) int {
		if order := strings.Compare(a.Name, b.Name); order != 0 {
			return order
		}
		return strings.Compare(a.Root, b.Root)
	})
	slices.Sort(cat.Problems)
	if !slices.ContainsFunc(cat.Workspaces, func(w globalWorkspace) bool { return w.ID == cat.Default && w.Problem == "" }) {
		cat.Default = ""
		for _, w := range cat.Workspaces {
			if w.Problem == "" {
				cat.Default = w.ID
				break
			}
		}
	}
	return cat, configs, nil
}

func memberRoot(root, rel string) string {
	if rel == "" || filepath.IsAbs(rel) || filepath.VolumeName(rel) != "" {
		return ""
	}
	return filepath.Join(root, rel)
}

var globalMemberName = regexp.MustCompile(`^[a-z][a-z0-9-]*$`)

func walkGlobal(configs map[string]discoveredConfig, root string, visit func(discoveredConfig, string, string) error) error {
	ancestors := map[string]bool{}
	seen := map[string]bool{}
	var walk func(string, string, string) error
	walk = func(dir, label, selection string) error {
		config, found := configs[dir]
		if !found {
			return fmt.Errorf("workspace member %q was not discovered; add its directory to the search list", label)
		}
		if ancestors[dir] {
			return fmt.Errorf("workspace cycle at %s", dir)
		}
		key := dir + "\x00" + selection
		if seen[key] {
			return fmt.Errorf("workspace member %s is referenced more than once", dir)
		}
		seen[key], ancestors[dir] = true, true
		defer delete(ancestors, dir)
		if visit != nil {
			if err := visit(config, label, selection); err != nil {
				return err
			}
		}
		names := make([]string, 0, len(config.workspace))
		for name := range config.workspace {
			names = append(names, name)
		}
		slices.Sort(names)
		for _, name := range names {
			if !globalMemberName.MatchString(name) {
				return fmt.Errorf("invalid workspace member name %q", name)
			}
			member := config.workspace[name]
			target := memberRoot(dir, member.Path)
			child := name
			if label != "" {
				child = label + ":" + name
			}
			if target == dir && member.Path == "." {
				if visit != nil {
					if err := visit(config, child, member.Registry); err != nil {
						return err
					}
				}
				continue
			}
			if err := walk(target, child, member.Registry); err != nil {
				return err
			}
		}
		return nil
	}
	return walk(root, "", "")
}

func (g *globalServer) reader(id string) (*Server, error) {
	index := slices.IndexFunc(g.catalogue.Workspaces, func(w globalWorkspace) bool { return w.ID == id })
	if index < 0 {
		return nil, errors.New("unknown workspace")
	}
	entry := g.catalogue.Workspaces[index]
	if entry.Problem != "" {
		return nil, errors.New(entry.Problem)
	}
	if entry.LimitExceeded {
		return nil, errors.New(workspaceLimitMessage)
	}
	if cached := g.readers[id]; cached != nil {
		return cached, nil
	}
	var primary facet.Registry
	var primaryConfig *facet.Config
	var products []facet.ProductRegistry
	var registries []facet.Registry
	roots := map[string]*os.Root{}
	configs := map[string]*facet.Config{}
	closeRoots := func() {
		for _, root := range roots {
			_ = root.Close()
		}
	}
	err := walkGlobal(g.configs, entry.Root, func(config discoveredConfig, label, selection string) error {
		cfg := configs[config.root]
		if cfg == nil {
			root, err := openGlobalDirectory(config.root)
			if err != nil {
				return err
			}
			roots[config.root] = root
			cfg, err = loadGlobalRegistry(root, config)
			if err != nil {
				return err
			}
			configs[config.root] = cfg
		}
		selected, err := cfg.Select(selection)
		if err != nil {
			return err
		}
		all := []facet.Registry{selected}
		if label == "" {
			primary, primaryConfig = selected, cfg
			if len(cfg.Workspace) > 0 {
				// Explicit members, including ".", own the combined corpus.
				return nil
			}
			all = cfg.All()
		} else if selection == "" && len(cfg.Workspace) > 0 && config.root != entry.Root {
			return nil
		} else if selection == "" && len(cfg.Names()) > 1 {
			return fmt.Errorf("%s: select a member registry from %v", label, cfg.Names())
		}
		for _, reg := range all {
			if err := validateGlobalRegistry(reg); err != nil {
				return err
			}
			if !reg.Adopted() {
				return fmt.Errorf("%s has no FACET records at %s", reg.Root, reg.RecordsDir)
			}
			name := label
			if name == "" {
				name = reg.Name
			}
			products = append(products, facet.ProductRegistry{Product: name, Registry: reg})
			registries = append(registries, reg)
		}
		return nil
	})
	if err != nil {
		closeRoots()
		return nil, err
	}
	if len(products) == 0 {
		closeRoots()
		return nil, errors.New("the workspace has no registries")
	}
	reader := g.newReader(primary)
	reader.global = true
	reader.globalOwner = g
	reader.globalID = id
	reader.globalConfig = primaryConfig
	reader.globalRoots = roots
	reader.closeGlobalRoots = closeRoots
	if len(products) > 1 || products[0].Product != primary.Name || products[0].Registry.Root != primary.Root {
		reader.Products = products
	}
	if reader.Companion != nil {
		reader.Companion.workspaceRegistries = registries
		reader.Companion.workspaceSessions = &sync.Map{}
	}
	g.readers[id] = reader
	return reader, nil
}

// scopedCoreConfig is the rooted reader API of Core. A Core without it still
// builds ordinary Atlas; global readers then fail closed.
type scopedCoreConfig interface {
	LoadScopedConfig(*os.Root, []byte, string) error
}

func loadGlobalRegistry(root *os.Root, discovered discoveredConfig) (*facet.Config, error) {
	identity, err := root.Stat(".")
	if err != nil || !os.SameFile(discovered.identity, identity) {
		return nil, fmt.Errorf("%s changed; rescan workspaces in settings", root.Name())
	}
	raw, err := readSmallFileAt(root, facet.ConfigName)
	if err != nil || sha256.Sum256(raw) != discovered.digest {
		return nil, fmt.Errorf("%s changed; rescan workspaces in settings", facet.ConfigPath(root.Name()))
	}
	cfg := new(facet.Config)
	scoped, ok := any(cfg).(scopedCoreConfig)
	if !ok {
		return nil, errors.New("global workspaces require an Atlas build with scoped Core reads")
	}
	if err := scoped.LoadScopedConfig(root, raw, embeddedCoreVersion()); err != nil {
		return nil, err
	}
	return cfg, nil
}

func embeddedCoreVersion() string {
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, module := range info.Deps {
			if module.Path == "github.com/facet-framework/core" {
				if module.Replace != nil {
					return strings.TrimPrefix(module.Replace.Version, "v")
				}
				return strings.TrimPrefix(module.Version, "v")
			}
		}
	}
	return ""
}

func validateGlobalRegistry(reg facet.Registry) error {
	paths := append([]string{reg.RecordsDir, reg.SchemaDir}, reg.Sources...)
	for _, path := range paths {
		rel := path
		if filepath.IsAbs(path) {
			var err error
			rel, err = filepath.Rel(reg.Root, path)
			if err != nil {
				return err
			}
		}
		if !filepath.IsLocal(rel) {
			return fmt.Errorf("%s: path %s leaves the registry root", reg.Root, path)
		}
	}
	return nil
}
