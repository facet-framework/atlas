package server

import (
	"net"
	"net/http"
	"strings"
)

func hostName(host string) string {
	if name, _, err := net.SplitHostPort(host); err == nil {
		return name
	}
	return strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
}

// localHost reports whether a host name, without its port, names this machine.
func localHost(host string) bool {
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

// readerHostOnly rejects unsolicited hostnames, including names used for DNS
// rebinding. A network listener also accepts requests addressed to its actual IP.
// A request addressed to a trusted origin's host is accepted on any listener;
// the trusted origins travel with the request for the same-origin checks.
// @facet: workspace/hosting/reverse-proxy
// @facet-role: related
func readerHostOnly(listenHost string, trusted []TrustedOrigin, next http.Handler) http.Handler {
	network := listenHost != "" && !localHost(listenHost)
	message := "only a local host name may reach this reader"
	if network {
		message = "this host name may not reach the reader"
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := hostName(r.Host)
		allowed := localHost(host)
		if network {
			ip := net.ParseIP(listenHost)
			if ip == nil && strings.EqualFold(host, listenHost) {
				allowed = true
			}
			if addr, ok := r.Context().Value(http.LocalAddrContextKey).(*net.TCPAddr); ok && addr.IP.Equal(net.ParseIP(host)) {
				allowed = true
			}
		}
		only := !allowed && anyAdmitsHost(trusted, r.Host)
		if !allowed && !only {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			http.Error(w, message, http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, withTrusted(r, trustedRequest{origins: trusted, only: only}))
	})
}

// localHostOnly refuses every request whose Host header does not name this
// machine, before any route sees it. Loopback-only surfaces use it.
func localHostOnly(next http.Handler) http.Handler {
	return readerHostOnly("", nil, next)
}
