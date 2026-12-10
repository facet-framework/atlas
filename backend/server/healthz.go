package server

import "net/http"

// HealthzPath answers liveness probes from proxies, load balancers and
// container orchestrators.
const HealthzPath = "/healthz"

// withHealthz answers exactly HealthzPath before the Host and same-origin
// guards: probes address the reader by IP or an internal name that no
// configuration names. The answer carries nothing about the repository, its
// records, the version or the configuration, so it is the one route that may
// skip those guards: it answers any Host and reveals only that Atlas listens
// on the port. Any other path, including /healthz/ and /healthzx,
// passes through them.
// @facet: workspace/hosting/reverse-proxy
// @facet-role: related
func withHealthz(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != HealthzPath {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "this route is a GET", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Content-Length", "3")
		w.WriteHeader(http.StatusOK)
		if r.Method == http.MethodGet {
			_, _ = w.Write([]byte("ok\n"))
		}
	})
}
