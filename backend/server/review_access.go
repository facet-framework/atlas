package server

import (
	"crypto/sha256"
	"crypto/subtle"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// ReviewAccess holds separate credentials for the read and write MCP scopes.
type ReviewAccess struct {
	ReadToken, WriteToken string
}

var reviewTokenPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{32,128}$`)

func (a ReviewAccess) Validate() error {
	seen := map[string]bool{}
	for _, token := range []string{a.ReadToken, a.WriteToken} {
		if token == "" {
			continue
		}
		if !reviewTokenPattern.MatchString(token) || seen[token] {
			return fmt.Errorf("Atlas review tokens must be distinct and contain 32 to 128 URL-safe characters")
		}
		seen[token] = true
	}
	return nil
}

func (a ReviewAccess) MCPEnabled() bool {
	return a.ReadToken != "" || a.WriteToken != ""
}

func matchesReviewToken(got, expected string) bool {
	actualHash, expectedHash := sha256.Sum256([]byte(got)), sha256.Sum256([]byte(expected))
	return subtle.ConstantTimeCompare(actualHash[:], expectedHash[:]) == 1 && expected != ""
}

// @facet: workspace/hosting/registry-review
// @facet-role: related
//
// ReviewMCPHandler is served on a dedicated listener so a forwarded MCP port
// cannot reach the reader's settings, plugins, or review routes.
func (s *Server) ReviewMCPHandler() http.Handler {
	if s.ReviewAccess.Validate() != nil || !s.ReviewAccess.MCPEnabled() {
		return http.NotFoundHandler()
	}
	read, write := s.reviewMCP(false), s.reviewMCP(true)
	handler := mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		if matchesReviewToken(bearerToken(r), s.ReviewAccess.WriteToken) {
			return write
		}
		return read
	}, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true, MaxRequestBodyBytes: 16 << 10})

	inFlight := make(chan struct{}, 8)
	mux := http.NewServeMux()
	mux.HandleFunc(ReviewMCPPath, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if r.Header.Get("Origin") != "" && !sameServerOrigin(r) {
			http.Error(w, "foreign MCP origin", http.StatusForbidden)
			return
		}
		token := bearerToken(r)
		if !matchesReviewToken(token, s.ReviewAccess.ReadToken) && !matchesReviewToken(token, s.ReviewAccess.WriteToken) {
			w.Header().Set("WWW-Authenticate", `Bearer realm="Atlas MCP"`)
			http.Error(w, "Atlas MCP bearer token required", http.StatusUnauthorized)
			return
		}
		select {
		case inFlight <- struct{}{}:
			defer func() { <-inFlight }()
		default:
			http.Error(w, "Atlas MCP is busy", http.StatusServiceUnavailable)
			return
		}
		handler.ServeHTTP(w, r)
	})
	return localHostOnly(mux)
}

func bearerToken(r *http.Request) string {
	scheme, token, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") {
		return ""
	}
	return token
}
