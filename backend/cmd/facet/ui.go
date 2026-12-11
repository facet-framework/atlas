package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/facet-framework/atlas/backend/internal/catalogue"
	"github.com/facet-framework/atlas/backend/internal/review"
	"github.com/facet-framework/atlas/backend/server"
	"github.com/facet-framework/core/cli"
	"github.com/facet-framework/core/registry"
	"github.com/spf13/cobra"
	"gopkg.in/yaml.v3"
)

// newUIServer wires the registry, Companion and shared plugin storage into
// the reader served by the CLI.
func newUIServer(reg facet.Registry, companion *server.Companion, testReport string) *server.Server {
	server := &server.Server{
		Registry:   reg,
		Companion:  companion,
		TestReport: testReport,
		PluginsDir: cli.PluginsDir(),
		MCPTools: func(ctx context.Context) ([]string, error) {
			cfg, err := facet.LoadConfigWithResolvedSourceView(reg.Root, reg.SourceView)
			if err != nil {
				return nil, err
			}
			return cli.MCPToolNames(ctx, facet.RegistrySet(cfg.All()), cli.PluginsDir(), version)
		},
	}
	// The reader's identifier lives with the user's configuration, never in
	// the repository it reads. Without that directory it reports none, and the
	// browser extension says so.
	if dir, err := os.UserConfigDir(); err == nil {
		server.InstanceDir = instanceDir(dir)
	} else {
		log.Printf("reader instance identifier: no user configuration directory: %v", err)
	}
	catalogue.Configure(server)
	return server
}

// instanceDir is where readers keep their identifiers under the user's
// configuration directory.
func instanceDir(config string) string {
	return filepath.Join(config, "facet", "atlas-instances")
}

// newCompanion uses the same plugin storage as the reader, so both resolve
// installed tools and grants from the same location.
func newCompanion(root, model, bin string) *server.Companion {
	return &server.Companion{
		Root:       root,
		Model:      model,
		Bin:        bin,
		PluginsDir: cli.PluginsDir(),
	}
}

// otherRegistries names the declared registries this reader does not serve.
// One server reads one registry, and without '--registry' that is the first
// declared one, so a project with several says which others exist and how to
// open them rather than leaving the choice invisible.
func otherRegistries(cfg *facet.Config, served string) string {
	var others []string
	for _, name := range cfg.Names() {
		if name != served {
			others = append(others, name)
		}
	}
	if len(others) == 0 {
		return ""
	}
	return strings.Join(others, ", ") + " (open with --registry <name>)"
}

// atlasListenConfig reads atlas.host and atlas.port from the project
// configuration at path. The host defaults to loopback; a nil port means the
// configuration sets none.
func atlasListenConfig(path string) (string, *int, error) {
	var config struct {
		Atlas struct {
			Host string `yaml:"host"`
			Port *int   `yaml:"port"`
		} `yaml:"atlas"`
	}
	if path != "" {
		data, err := os.ReadFile(path)
		if err != nil {
			return "", nil, err
		}
		if err := yaml.Unmarshal(data, &config); err != nil {
			return "", nil, fmt.Errorf("%s: %w", path, err)
		}
	}
	host := config.Atlas.Host
	if host == "" {
		host = "127.0.0.1"
	}
	return host, config.Atlas.Port, nil
}

// atlasTrustedOrigins reads atlas.trusted_origins from the project
// configuration at path and validates every entry. An invalid entry stops
// facet ui before it listens.
// @facet: workspace/hosting/reverse-proxy
// @facet-role: config
func atlasTrustedOrigins(path string) ([]server.TrustedOrigin, error) {
	if path == "" {
		return nil, nil
	}
	var config struct {
		Atlas struct {
			TrustedOrigins []string `yaml:"trusted_origins"`
		} `yaml:"atlas"`
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if err := yaml.Unmarshal(data, &config); err != nil {
		return nil, fmt.Errorf("%s: atlas.trusted_origins must be a list of origins such as https://atlas.example.com: %w", path, err)
	}
	origins, err := server.ParseTrustedOrigins(config.Atlas.TrustedOrigins)
	if err != nil {
		return nil, fmt.Errorf("%s: atlas.trusted_origins: %w", path, err)
	}
	return origins, nil
}

// atlasDeleteSessions reads atlas.companion.delete_sessions from the project
// configuration at path. It is off unless set to true; a value that is not a
// boolean stops facet ui before it listens.
// @facet: assistance/conversations/session-file-deletion
// @facet-role: config
func atlasDeleteSessions(path string) (bool, error) {
	if path == "" {
		return false, nil
	}
	var config struct {
		Atlas struct {
			Companion struct {
				DeleteSessions *bool `yaml:"delete_sessions"`
			} `yaml:"companion"`
		} `yaml:"atlas"`
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return false, err
	}
	if err := yaml.Unmarshal(data, &config); err != nil {
		var wrongType *yaml.TypeError
		if errors.As(err, &wrongType) {
			return false, fmt.Errorf("%s: atlas.companion.delete_sessions must be true or false: %w", path, err)
		}
		return false, fmt.Errorf("%s: %w", path, err)
	}
	return config.Atlas.Companion.DeleteSessions != nil && *config.Atlas.Companion.DeleteSessions, nil
}

// newUICmd wires the reader into the command surface.
// @facet: workspace/hosting/workspace-catalogue
// @facet-role: config

func newUICmd() *cobra.Command {
	var port int
	var listenHost string
	var trustedOrigins []string
	var noOpen, global bool
	var registry string
	var record string
	var companionModel string
	var companionBin string
	var testReport string
	var mcpPort int

	cmd := &cobra.Command{
		Use:   "ui",
		Short: "Read this repository's FACET registry in a browser",
		Long: `Starts FACET Atlas, reads the registry configured in '` + facet.ConfigName + `',
scans the source tree for '@facet:' anchors, and opens the browser reader.

Atlas is one surface with three depths — register, record, promise — measuring
the offset between what a record promises and what the code proves. It also
asks who is reading: seven roles, from 'Leadership', which names no schema term,
to 'Agent', which is raw JSON and endpoints, each rebuild the page around what
that reader came for.

The reading is streamed while it happens, so a large repository shows which file
it is on rather than a spinner. Reloading the page reads the repository again,
which is how the view stays current while you edit.

Leave it running for as long as you want to read; Ctrl-C stops it. An agent
should start it in the background and report the address it prints.

'--record' opens straight at one record. The id ends up in the address, so the
address that opens is the address to share.`,
		PersistentPreRunE: func(cmd *cobra.Command, args []string) error {
			if global {
				for _, name := range []string{"root", "source-view", "registry", "test-report", "mcp-port", "host", "trusted-origin"} {
					if cmd.Flags().Changed(name) {
						return fmt.Errorf("--global cannot be combined with --%s", name)
					}
				}
				return nil
			}
			return cmd.Root().PersistentPreRunE(cmd, args)
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			var root, registryLabel, others string
			var handler http.Handler
			var companion *server.Companion
			var combined bool
			var reader *server.Server
			var trusted []server.TrustedOrigin
			var deleteSessions bool
			// The global catalogue has no project configuration, so it keeps
			// the loopback default; only --port moves it.
			host, listenPort := "127.0.0.1", port
			access := server.ReviewAccess{
				ReadToken:  os.Getenv("FACET_ATLAS_MCP_READ_TOKEN"),
				WriteToken: os.Getenv("FACET_ATLAS_MCP_WRITE_TOKEN"),
			}
			var reviewStore *review.Store
			if !global {
				if err := access.Validate(); err != nil {
					return err
				}
			}
			if global {
				dir, err := os.UserConfigDir()
				if err != nil {
					return err
				}
				root = "local workspace catalogue"
				var closeGlobal func()
				handler, closeGlobal, err = server.NewGlobal(cmd.Context(), filepath.Join(dir, "facet", "atlas-workspaces.json"), func(reg facet.Registry) *server.Server {
					return &server.Server{
						Registry:  reg,
						Companion: newCompanion(reg.Root, companionModel, companionBin),
					}
				}, server.WithInstanceDir(instanceDir(dir)))
				if err != nil {
					return err
				}
				defer closeGlobal()
			} else {

				cfg, err := cli.ConfigForCommand(cmd)
				if err != nil {
					return err
				}
				configuredHost, configuredPort, err := atlasListenConfig(cfg.Path)
				if err != nil {
					return err
				}
				host = configuredHost
				if cmd.Flags().Changed("host") {
					host = listenHost
				}
				if configuredPort != nil && !cmd.Flags().Changed("port") {
					listenPort = *configuredPort
				}
				if cmd.Flags().Changed("trusted-origin") {
					if trusted, err = server.ParseTrustedOrigins(trustedOrigins); err != nil {
						return fmt.Errorf("--trusted-origin: %w", err)
					}
				} else if trusted, err = atlasTrustedOrigins(cfg.Path); err != nil {
					return err
				}
				if deleteSessions, err = atlasDeleteSessions(cfg.Path); err != nil {
					return err
				}
				reg, err := cfg.Select("")
				if err != nil {
					return err
				}
				root = reg.Root
				// Staged review changes belong to the project, whichever of
				// its registries this reader shows.
				if reviewStore, err = review.Open(reg.Root); err != nil {
					return err
				}
				combined = len(cfg.Workspace) > 0 && registry == ""
				if len(cfg.Workspace) > 0 {
					products, err := cfg.WorkspaceRegistries()
					if err != nil {
						return err
					}
					if combined {
						reader = newUIServer(reg, nil, "")
						reader.Products = products
						reader.ListenHost = host
						reader.TrustedOrigins = trusted
						reader.DeleteCompanionSessions = deleteSessions
						defer reader.StopPlugins()
						reader.ReviewAccess = access
						reader.ReviewStore = reviewStore
						handler = reader.Handler()
					} else {
						for _, p := range products {
							if p.Product == registry {
								reg, registryLabel = p.Registry, p.Product
								break
							}
						}
						if registryLabel == "" {
							return fmt.Errorf("unknown workspace product %q", registry)
						}
					}
				} else {
					reg, err = cfg.Select(registry)
					if err != nil {
						return err
					}
					registryLabel, others = reg.Name, otherRegistries(cfg, reg.Name)
				}
				if !combined {
					if !reg.Adopted() {
						return fmt.Errorf("this project has no FACET records under %s — add records there or use --root to select a project with records", reg.Rel(reg.RecordsDir))
					}
					root = reg.Root
					companion = newCompanion(root, companionModel, companionBin)
					reader = newUIServer(reg, companion, testReport)
					reader.ListenHost = host
					reader.TrustedOrigins = trusted
					reader.DeleteCompanionSessions = deleteSessions
					defer reader.StopPlugins()
					reader.ReviewAccess = access
					reader.ReviewStore = reviewStore
					handler = reader.Handler()
				}
			}

			if record != "" && !recordIDRe.MatchString(record) {
				return fmt.Errorf("%q is not a record id — expected three lowercase segments, as in tasks/create/quick-add", record)
			}

			listener, err := server.ListenOn(host, listenPort)
			if err != nil {
				return err
			}

			defer listener.Close()

			errc := make(chan error, 2)
			if reader != nil && access.MCPEnabled() {
				// Review MCP stays on loopback whatever atlas.host says: its
				// tokens are meant for agents on this machine.
				mcpListener, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", mcpPort))
				if err != nil {
					return fmt.Errorf("start Review MCP listener: %w", err)
				}
				defer mcpListener.Close()
				mcpServer := &http.Server{
					Handler:           reader.ReviewMCPHandler(),
					ReadHeaderTimeout: 5 * time.Second,
					ReadTimeout:       10 * time.Second,
					WriteTimeout:      30 * time.Second,
					IdleTimeout:       30 * time.Second,
				}
				defer mcpServer.Close()
				fmt.Fprintf(cmd.OutOrStdout(), "Review MCP:  http://%s%s\n", mcpListener.Addr(), server.ReviewMCPPath)
				go func() { errc <- mcpServer.Serve(mcpListener) }()
			}

			// The reader keeps the open record in the fragment, so the address
			// that opens is the address that can be shared.
			browserHost := host
			if ip := net.ParseIP(host); ip != nil && ip.IsUnspecified() {
				browserHost = "127.0.0.1"
				if host == "::" {
					browserHost = "::1"
				}
			}
			address := "http://" + net.JoinHostPort(browserHost, strconv.Itoa(listener.Addr().(*net.TCPAddr).Port)) + "/"
			if record != "" {
				if combined || global {
					address += "record/" + record
				} else {
					address += "#" + record
				}
			}
			fmt.Fprintln(cmd.OutOrStdout(), "FACET Atlas:", address)
			for _, origin := range trusted {
				fmt.Fprintln(cmd.OutOrStdout(), "Trusted:    ", origin.String()+"/")
			}
			if !loopbackHost(host) {
				fmt.Fprintf(cmd.ErrOrStderr(), "Warning:     listening on %s, reachable from other machines. Anyone who reaches it can read the records and source, stage review changes, change directory settings, call plugins and start companion runs. Pass --host 127.0.0.1 to stay local.\n",
					net.JoinHostPort(host, strconv.Itoa(listener.Addr().(*net.TCPAddr).Port)))
			}
			if len(trusted) > 0 {
				fmt.Fprintf(cmd.ErrOrStderr(), "Warning:     trusting %s. Anyone who reaches the proxy behind that address can read the records and source, stage review changes, change directory settings, call plugins and start companion runs. Restrict access at the proxy.\n",
					trustedList(trusted))
			}
			fmt.Fprintln(cmd.OutOrStdout(), "Reading:    ", root)
			if registryLabel != "" {
				fmt.Fprintln(cmd.OutOrStdout(), "Registry:   ", registryLabel)
			}
			if others != "" {
				fmt.Fprintln(cmd.OutOrStdout(), "Not shown:  ", others)
			}
			if record != "" {
				fmt.Fprintln(cmd.OutOrStdout(), "Record:     ", record)
			}
			if reviewStore != nil {
				fmt.Fprintln(cmd.OutOrStdout(), "Review:     ", reviewStore.Path())
			}
			if deleteSessions {
				fmt.Fprintln(cmd.OutOrStdout(), "Sessions:    deleting a conversation also deletes its companion session files (atlas.companion.delete_sessions)")
			}
			fmt.Fprintln(cmd.OutOrStdout(), "Stop with Ctrl-C.")

			if !noOpen {
				openBrowser(address)
			}

			if companion != nil {
				if err := companion.Available(); err != nil {
					fmt.Fprintln(cmd.OutOrStdout(), "Companion:   unavailable —", err)
				}
			}
			server := &http.Server{
				Handler: handler,
				// No write timeout: the corpus stream stays open for as long as
				// the page is being read, and a deadline would cut it off
				// mid-scan on a large repository.
				ReadHeaderTimeout: 10 * time.Second,
			}

			ctx, stop := signal.NotifyContext(cmd.Context(), os.Interrupt, syscall.SIGTERM)
			defer stop()

			go func() { errc <- server.Serve(listener) }()

			select {
			case err := <-errc:
				if errors.Is(err, http.ErrServerClosed) {
					return nil
				}
				return err
			case <-ctx.Done():
				shutdown, cancel := context.WithTimeout(context.Background(), 2*time.Second)
				defer cancel()
				_ = server.Shutdown(shutdown)
				fmt.Fprintln(cmd.OutOrStdout())
				return nil
			}
		},
	}

	cmd.Flags().BoolVar(&global, "global", false, "open a local catalogue of FACET workspaces independently of the current directory")
	cmd.Flags().StringVar(&listenHost, "host", "", "address to listen on (default: atlas.host in "+facet.ConfigName+", else 127.0.0.1)")
	cmd.Flags().StringArrayVar(&trustedOrigins, "trusted-origin", nil, "exact origin a reverse proxy publishes the reader under, e.g. https://atlas.vpn.example.com; repeatable, replaces atlas.trusted_origins in "+facet.ConfigName)
	cmd.Flags().IntVar(&port, "port", 7317, "port to listen on; a taken port falls back to one the system picks")
	cmd.Flags().IntVar(&mcpPort, "mcp-port", 0, "port for authenticated Review MCP (default: a free loopback port)")
	cmd.Flags().BoolVar(&noOpen, "no-open", false, "do not open a browser, only print the address")
	cmd.Flags().StringVar(&registry, "registry", "", "registry to read (default: the first declared in "+facet.ConfigName+")")
	cmd.Flags().StringVar(&record, "record", "", "open straight at this record id, e.g. tasks/create/quick-add")
	cmd.Flags().StringVar(&companionModel, "companion-model", "", "model the companion answers with (default: whatever Claude Code is set to)")
	cmd.Flags().StringVar(&testReport, "test-report", "", "a 'facet test --json' report to read; shown only while it was measured on the current commit of a clean tree")
	cmd.Flags().StringVar(&companionBin, "companion-bin", "", "Claude Code executable for the companion (default: claude on PATH)")
	return cmd
}

// recordIDRe is the id grammar the reader will accept in an address. Checking
// it here turns a typo into a sentence instead of a reader that opens on the
// overview and leaves the reason to guesswork.
var recordIDRe = regexp.MustCompile(`^[a-z][a-z0-9-]*(/[a-z][a-z0-9-]*){2}$`)

// openBrowser asks the desktop to open an address.
func openBrowser(address string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", address)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", address)
	default:
		cmd = exec.Command("xdg-open", address)
	}
	if err := cmd.Start(); err != nil {
		return
	}
	go func() { _ = cmd.Wait() }()
}

// loopbackHost reports whether host names this machine only: localhost or a
// loopback address. Anything else, including 0.0.0.0, is reachable from
// other machines.
func loopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// trustedList joins trusted origins for one line of output.
func trustedList(origins []server.TrustedOrigin) string {
	names := make([]string, len(origins))
	for i, origin := range origins {
		names[i] = origin.String()
	}
	return strings.Join(names, ", ")
}
