package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/facet-framework/atlas/backend/internal/aimodels"
	"github.com/facet-framework/atlas/backend/internal/review"
	"github.com/facet-framework/core/registry"
)

// StreamPath is where the reader looks for the corpus.
const StreamPath = "/api/corpus"

// CompanionPath is where the reader asks a question about the repository.
const CompanionPath = "/api/companion"

// CompanionStatePath is what the reader asks before it offers to: which models
// it may pick, and whether anyone is signed in to answer at all.
const CompanionStatePath = "/api/companion/state"

const RepoStatePath = "/api/repo/state"

// Server serves the Atlas reader over one registry.
type Server struct {
	global           bool
	globalOwner      *globalServer
	globalID         string
	globalConfig     *facet.Config
	globalRoots      map[string]*os.Root
	closeGlobalRoots func()
	Products         []facet.ProductRegistry
	Registry         facet.Registry
	// ListenHost is the address the reader listens on. Empty or a loopback
	// address admits only local host names; any other host also admits
	// requests addressed to the listener's own IP.
	ListenHost string
	// TrustedOrigins are the exact origins, such as an HTTPS address in a
	// VPN, under which a reverse proxy publishes the reader. A request whose
	// Host names one is admitted on any listener, and that origin counts as
	// the reader's own in the same-origin checks.
	TrustedOrigins []TrustedOrigin
	// Assets is the built reader. Nil serves the built-in bundle.
	Assets fs.FS
	// Companion answers questions about the repository. Nil builds one over the
	// registry root, which is what the command does; a test supplies its own.
	Companion *Companion
	// DeleteCompanionSessions is atlas.companion.delete_sessions: deleting a
	// conversation in the reader also deletes the Claude Code session files
	// the companion wrote for it. Off unless the project turns it on.
	DeleteCompanionSessions bool

	PluginsDir   string
	PluginTools  map[string]map[string]func(json.RawMessage) (any, error)
	PluginRoutes map[string]http.HandlerFunc
	PluginClose  func() error

	// TestReport is the path of a `facet test --json` report to read, or empty.
	// This path supplies results from a test report.
	TestReport string

	// MCPTools lists the tools the MCP server advertises. Nil answers that no
	// list is available; the command wires it to a ListTools call.
	MCPTools MCPToolLister

	// brokerOnce guards the broker, which holds running child processes. One
	// per server: two servers in one test
	// binary must not share a sidecar.
	brokerOnce sync.Once
	broker     *facet.PluginBroker

	// capabilityOnce guards the browser sessions that bind an unforgeable
	// capability to each plugin id. The browser receives them before installed
	// plugin code is imported; later calls present the capability rather than
	// asking the request body which plugin is speaking.
	capabilityOnce sync.Once
	capabilities   *pluginCapabilityStore

	// screensOnce guards what readers posted their pages to show
	// (companion_screen.go). Per server, so two servers in one test binary
	// never answer with each other's pages.
	screensOnce sync.Once
	screens     *screenStore

	// sources caches which files the scanner counts as anchored, for
	// /api/source (source.go).
	sources sourceIndex

	// ReviewStore holds the project's staged scenario source changes. Nil
	// answers the review routes with 404.
	ReviewStore          *review.Store
	ReviewAccess         ReviewAccess
	reviewCatalogueCache reviewCatalogueCache

	// InstanceDir is where the server keeps the identifier /api/repo/state
	// reports as `instance`, one file per registry root. Empty reports none.
	InstanceDir  string
	instanceOnce sync.Once
	instanceID   string
}

func (s *Server) StopPlugins() {
	if s.closeGlobalRoots != nil {
		s.closeGlobalRoots()
	}
	if s.PluginClose != nil {
		if err := s.PluginClose(); err != nil {
			log.Printf("close plugin sessions: %v", err)
		}
	}
	if b := s.PluginBroker(); b != nil {
		b.StopAll()
	}
}

// PluginBroker returns the broker, or nil when no directory was configured.
func (s *Server) PluginBroker() *facet.PluginBroker {
	if s.PluginsDir == "" {
		return nil
	}
	s.brokerOnce.Do(func() { s.broker = facet.NewPluginBroker(s.PluginsDir) })
	return s.broker
}

// Handler builds the routes: the corpus stream, and the reader around it.
func (s *Server) Handler() http.Handler {
	assets := s.Assets
	if assets == nil {
		assets = Assets()
	}

	mux := http.NewServeMux()
	mux.HandleFunc(StreamPath, s.streamCorpus)
	mux.HandleFunc(CompanionPath, s.streamCompanion)
	mux.HandleFunc(CompanionStatePath, s.companionState)
	mux.HandleFunc(CompanionScreenPath, s.postCompanionScreen)
	mux.HandleFunc(RAGPath, s.searchIndex)
	mux.HandleFunc(SourcePath, s.source)
	var prepareDocument func(http.ResponseWriter, *http.Request)
	if !s.global {
		mux.HandleFunc(RepoStatePath, s.repoState)
		for pattern, handler := range s.PluginRoutes {
			mux.HandleFunc(pattern, handler)
		}
		mux.HandleFunc(ReviewMCPPath, http.NotFound)
		mux.HandleFunc("GET "+ReviewAPIPath, s.reviewState)
		mux.HandleFunc("POST "+ReviewSourcePath, s.reviewSource)
		mux.HandleFunc("DELETE "+ReviewSourcePath, s.reviewSource)
		mux.HandleFunc("POST "+ReviewSessionPath, s.reviewSession)
		mux.HandleFunc("DELETE "+ReviewSessionPath, s.reviewSession)
		mux.HandleFunc("DELETE "+CompanionSessionPath, s.deleteCompanionSessionFiles)
		mux.HandleFunc("/api/record-media", s.recordMedia)
		mux.HandleFunc(MCPToolsPath, s.mcpTools)
		mux.HandleFunc(TestReportPath, s.testReport)
		mux.HandleFunc(PluginCallPath, s.pluginCall)
		mux.HandleFunc("/api/settings/directory", s.directorySettings)
		mux.HandleFunc(PluginSessionPath, s.pluginSession)
		mux.HandleFunc(InstalledPluginsPath, s.installedPlugins)
		mux.Handle(PluginFilesPrefix, pluginFilesHandler{dir: func() string { return s.PluginsDir }})
		prepareDocument = s.preparePluginSession
	}
	mux.HandleFunc("/api/", http.NotFound)
	mux.Handle("/", &spaHandler{files: http.FS(assets), prepareDocument: prepareDocument})
	return withHealthz(readerHostOnly(s.ListenHost, s.TrustedOrigins, sameServerOnly(mux)))
}

// companion is the agent this server asks, built over the registry root unless
// one was supplied.
func (s *Server) companion() *Companion {
	var selection *facet.Registry
	if s.Registry.SourceView != nil {
		frozen := s.Registry
		selection = &frozen
	}

	if s.Companion != nil {
		companion := *s.Companion
		companion.sourceRegistry = selection
		return &companion
	}
	return &Companion{Root: s.Registry.Root, sourceRegistry: selection}
}

// @facet: workspace/hosting/registry-reader
// @facet-role: primary
// Listen opens a loopback listener with the port fallback of ListenOn.
func Listen(port int) (net.Listener, error) {
	return ListenOn("127.0.0.1", port)
}

// ListenOn opens a listener on host, falling back to a port the system picks
// when the requested one is taken. A tool that refuses to start because some
// other process holds a default port is a tool that gets started by hand.
func ListenOn(host string, port int) (net.Listener, error) {
	if port < 0 || port > 65535 {
		return nil, fmt.Errorf("Atlas port %d is outside 0–65535", port)
	}
	network := "tcp"
	if host == "0.0.0.0" {
		network = "tcp4"
	} else if host == "::" {
		network = "tcp6"
	}
	ln, err := net.Listen(network, net.JoinHostPort(host, strconv.Itoa(port)))
	if err != nil && port != 0 {
		fallback, fallbackErr := net.Listen(network, net.JoinHostPort(host, "0"))
		if fallbackErr == nil {
			return fallback, nil
		}
	}
	return ln, err
}

// @facet: workspace/hosting/registry-reader
// @facet-role: primary
// @facet: workspace/hosting/scan-progress
// @facet-role: primary
// streamCorpus reads the repository and reports the reading as it happens.
func (s *Server) streamCorpus(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "this server cannot stream", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// nginx buffers proxied responses by default; this asks it to pass each
	// event on as it is flushed.
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	flusher.Flush()

	done := r.Context().Done()
	send := func(event string, payload any) bool {
		select {
		case <-done:
			return false
		default:
		}
		body, err := json.Marshal(payload)
		if err != nil {
			return false
		}
		fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, body)
		flusher.Flush()
		return true
	}

	report := func(status Status) { send("status", status) }
	reg, products := s.Registry, s.Products
	if s.global {
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		if !s.globalOwner.acquireScan(ctx) {
			send("failed", map[string]string{"message": ctx.Err().Error()})
			return
		}
		defer s.globalOwner.releaseScan()
		budget, err := s.globalOwner.loadBudget(s.globalID, reg, ctx)
		if err != nil {
			send("failed", map[string]string{"message": err.Error()})
			return
		}
		reg = budget(reg)
		products = slices.Clone(products)
		for i := range products {
			products[i].Registry = budget(products[i].Registry)
		}
	}
	var corpus *Corpus
	// payload is what the reader receives: the corpus, or for a combined
	// workspace the corpus with its products.
	var payload any
	var err error
	if len(products) > 0 {
		var combined *WorkspaceCorpus
		if combined, err = buildWorkspace(reg.Root, products, report); err == nil {
			corpus, payload = combined.Corpus, combined
		}
	} else {
		var single *ReaderCorpus
		if single, err = Build(reg, report); err == nil {
			corpus, payload = single.Corpus, single
		}
	}
	if err != nil {
		if s.global && strings.Contains(err.Error(), workspaceLimitMessage) {
			s.globalOwner.noteUsage(s.globalID, s, reg, true)
			err = fmt.Errorf("%s", workspaceLimitMessage)
		}
		send("failed", map[string]string{"message": err.Error()})
		return
	}
	if s.global {
		s.globalOwner.noteUsage(s.globalID, s, reg, false)
		// Combined workspace scans have no Git evidence either.
		corpus.Scan.Drift = nil
		corpus.Scan.ReferenceChanges = nil
		files := make(map[string]bool, len(corpus.Scan.AnchoredFiles))
		for _, file := range corpus.Scan.AnchoredFiles {
			files[file.Path] = true
		}
		s.sources.mu.Lock()
		s.sources.files = files
		s.sources.mu.Unlock()
	}
	send("ready", payload)
}

// companionState says whether the companion can answer, and with what.
func (s *Server) companionState(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")

	// The sign-in is read from the agent on every call rather than cached: it
	// changes in a terminal next door, and a reader still showing "signed out"
	// after someone signed in would be worse than not showing it at all.
	auth := s.companion().Auth(r.Context())
	luna := navigationAvailable(r.Context())
	_ = json.NewEncoder(w).Encode(struct {
		Auth       CompanionAuth `json:"auth"`
		Navigation bool          `json:"navigation,omitempty"`
		Luna       bool          `json:"lunaNavigation,omitempty"`
		// NavigationModel is the Codex model the reader preselects when
		// Claude Code is signed out, by ID and label.
		NavigationModel NavigationModel `json:"navigationModel"`
		// NavigationModels are all Codex models a navigation turn may use.
		NavigationModels []NavigationModel `json:"navigationModels"`
		Models           []CompanionModel  `json:"models"`
		Model            string            `json:"model"`
		// BlockedTools is the deny list the agent is started with, delivered
		// so the reader's "nothing written" is read from the sandbox itself
		// and not written next to it as a sentence that could drift.
		BlockedTools []string `json:"blockedTools"`

		AllowedTools []string `json:"allowedTools"`
		// FixedTools names the tools of both lists whose state this build
		// decides; any other tool changes with the index or a plugin grant.
		FixedTools []string `json:"fixedTools"`
		// Isolation is the flag the spawn passes to leave the project's
		// session configuration out, and what that leaves out.
		Isolation CompanionIsolation `json:"isolation"`
		// DeleteSessions says that deleting a conversation also deletes its
		// session files on this host (atlas.companion.delete_sessions).
		DeleteSessions bool `json:"deleteSessions,omitempty"`
	}{
		Auth:             auth,
		Navigation:       auth.Available || luna,
		Luna:             luna,
		NavigationModel:  navigationModel(),
		NavigationModels: navigationModels(),
		Models:           CompanionModels,
		Model:            s.companion().Model,
		BlockedTools:     strings.Split(blockedTools, ","),
		AllowedTools:     strings.Split(s.companion().tools(), ","),
		FixedTools:       fixedTools(),
		Isolation:        companionIsolation(),
		DeleteSessions:   s.DeleteCompanionSessions && !s.global,
	})
}

// @facet: assistance/conversations/answer-streaming
// @facet-role: primary
// streamCompanion answers one question about the repository, reporting each
// step as it happens.
func (s *Server) streamCompanion(w http.ResponseWriter, r *http.Request) {
	if !sameServerOrigin(r) {
		http.Error(w, "only local origins may ask about this repository", http.StatusForbidden)
		return
	}
	question := r.URL.Query().Get("q")
	if strings.TrimSpace(question) == "" {
		http.Error(w, "ask something", http.StatusBadRequest)
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "this server cannot stream", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// nginx buffers proxied responses by default; this asks it to pass each
	// event on as it is flushed.
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	flusher.Flush()

	done := r.Context().Done()
	// The step's own kind is the event name, so the reader can listen for
	// 'read' and 'text' separately without unpacking every payload first.
	send := func(step CompanionStep) bool {
		select {
		case <-done:
			return false
		default:
		}
		body, err := json.Marshal(step)
		if err != nil {
			return false
		}
		fmt.Fprintf(w, "event: %s\ndata: %s\n\n", step.Kind, body)
		flusher.Flush()
		return true
	}

	// A configured Codex model runs a navigation turn; every other name goes
	// to Claude Code, which would refuse a Codex slug.
	if m, ok := aimodels.FindGPT(r.URL.Query().Get("model")); ok {
		s.navigate(r.Context(), m.ID, question, r.URL.Query().Get("screen"), send)
		return
	}

	// A copy, because the model is chosen per question in the picker and must
	// not become the server's setting for everyone after it.
	companion := *s.companion()
	if model := r.URL.Query().Get("model"); model != "" {
		if !modelNameRe.MatchString(model) {
			send(CompanionStep{Kind: "failed", Text: "unknown model name"})
			return
		}
		companion.Model = model
	}
	// What the reader has open, and the mode they chose. Refused rather than
	// dropped when it does not parse: a question asked about "this" while the
	// agent is told nothing would be answered about something else.
	lines, err := describeCompanionContext(r.URL.Query()["context"])
	if err != nil {
		send(CompanionStep{Kind: "failed", Text: err.Error()})
		return
	}
	mode := r.URL.Query().Get("mode")
	if _, known := companionModes[mode]; mode != "" && !known {
		send(CompanionStep{Kind: "failed", Text: fmt.Sprintf("unknown mode %q", mode)})
		return
	}
	companion.readerPrompt = readerContextPrompt(lines, mode)
	// What the page shows, posted before the question (companion_screen.go).
	// An id that is unknown or expired still asks, and the prompt says that
	// nothing arrived: a question must not fail because a tab sat open.
	var shown *screen
	if id, asked := r.URL.Query()["screen"]; asked {
		if entry, ok := s.screenStore().get(id[0]); ok {
			shown = &entry
		}
		if text := screenPrompt(shown, true); companion.readerPrompt != "" {
			companion.readerPrompt += "\n" + text
		} else {
			companion.readerPrompt = text
		}
	}

	// The error is already on the stream as a 'failed' step, which is where the
	// reader looks; returning it again here would only close the connection
	// before that step was flushed.
	if s.global {
		multiple := s.globalOwner.hasMultipleWorkspaces()
		config, target, closeTools, err := s.globalOwner.workspaceToolConfig(r, s.globalID, multiple)
		if err != nil {
			send(CompanionStep{Kind: "failed", Text: err.Error()})
			return
		}
		defer closeTools()
		companion.workspaceMCP, companion.workspaceCurrent, companion.workspaceMultiple = config, s.globalID, multiple
		downstream := send
		send = func(step CompanionStep) bool {
			if step.Kind == "done" && step.Target == "" {
				if id := target(); id != "" && id != s.globalID {
					return downstream(CompanionStep{Kind: "workspace", Text: id})
				}
			}
			return downstream(step)
		}
	}
	session := r.URL.Query().Get("session")
	if shown != nil && len(shown.Destinations) > 0 {
		askWithNavigation(r.Context(), companion, question, session, *shown, send)
		return
	}
	_ = companion.Ask(r.Context(), question, session, send)
}

// modelNameRe is what may be passed on as a model.
var modelNameRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

// sessionIDRe accepts the UUID form emitted by Claude Code for resumable
// sessions. Session identifiers are passed as a command-line option value.
var sessionIDRe = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// spaHandler serves the built reader, and answers unknown paths with its entry
// page so a reload of any route lands somewhere.
type spaHandler struct {
	files           http.FileSystem
	prepareDocument func(http.ResponseWriter, *http.Request)
}

func (h *spaHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(r.URL.Path, "/")
	if name == "" {
		name = "index.html"
	}

	file, err := h.files.Open(name)
	if err != nil {
		// A missing subresource is not a new document. Serving index.html
		// here would revoke the active plugin capability session (favicon).

		if dest := r.Header.Get("Sec-Fetch-Dest"); dest != "" && dest != "document" && dest != "iframe" {
			http.NotFound(w, r)
			return
		}
		file, err = h.files.Open("index.html")
		if err != nil {
			http.Error(w, "the Atlas bundle is missing from this build", http.StatusNotFound)
			return
		}
		name = "index.html"
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil || info.IsDir() {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	if name == "index.html" && h.prepareDocument != nil {
		h.prepareDocument(w, r)
	}
	// The bundle is rebuilt with the binary and never revalidated, so a cached
	// copy from a previous version would be served against a newer stream.
	w.Header().Set("Cache-Control", "no-store")
	setContentSecurityPolicy(w)
	http.ServeContent(w, r, name, info.ModTime(), file)
}

// contentSecurityPolicy permits same-origin scripts and connections, blocks
// inline scripts and eval, and restricts resource sources. Inline style
// attributes support React; stylesheets must come from the same origin.
// Fonts arrive as data URLs inside the same-origin atlas.css, never from the network.
// Plugins run in the host realm, so this policy does not isolate plugins.
const contentSecurityPolicy = "default-src 'self'; " +
	"script-src 'self'; " +
	"style-src 'self'; " +
	"style-src-elem 'self'; " +
	"style-src-attr 'unsafe-inline'; " +
	"img-src 'self' data:; media-src 'self'; " +
	"font-src 'self' data:; " +
	"connect-src 'self'; " +
	"frame-ancestors 'none'; " +
	"base-uri 'self'; " +
	"form-action 'none'"

// setContentSecurityPolicy writes the header. A function rather than a literal
// at each call site: the reader has two handlers that serve documents, and a
// policy that differs between them is a policy nobody can reason about.
func setContentSecurityPolicy(w http.ResponseWriter) {
	w.Header().Set("Content-Security-Policy", contentSecurityPolicy)
}

// selectedConfig keeps registry-side plugin settings on the invocation's frozen source view.
func (s *Server) selectedConfig() (*facet.Config, error) {
	if s.global {
		return s.globalConfig, nil
	}
	if err := s.Registry.ValidateSourceView(); err != nil {
		return nil, err
	}
	if s.Registry.SourceView != nil {
		return facet.LoadConfigWithResolvedSourceView(s.Registry.Root, s.Registry.SourceView)
	}
	return facet.LoadConfig(s.Registry.Root)
}
