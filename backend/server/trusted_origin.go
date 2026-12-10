package server

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// TrustedOrigin is an exact browser origin, such as
// https://atlas.vpn.example.com, under which a reverse proxy publishes the
// reader. The proxy terminates TLS and forwards the request with its Host
// header unchanged; Atlas never reads X-Forwarded-* or Forwarded.
type TrustedOrigin struct {
	Scheme string
	// Host is the lowercase host name or IP literal, without brackets.
	Host string
	// Port is the explicit port, or empty for the scheme's default port.
	Port string
}

// String is the origin as a browser sends it in an Origin header.
func (o TrustedOrigin) String() string {
	host := o.Host
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	if o.Port != "" {
		host += ":" + o.Port
	}
	return o.Scheme + "://" + host
}

// effectivePort is the port a browser connects to for this origin.
func (o TrustedOrigin) effectivePort() string {
	if o.Port != "" {
		return o.Port
	}
	return defaultPort(o.Scheme)
}

func defaultPort(scheme string) string {
	if scheme == "https" {
		return "443"
	}
	return "80"
}

// ParseTrustedOrigin accepts only an exact http or https origin: a scheme, a
// host and an optional port. User info, a path other than "/", a query, a
// fragment and wildcards are refused, so one entry can never trust more than
// one origin. The result is normalised: lowercase scheme and host, and no
// default port.
// @facet: workspace/hosting/reverse-proxy
// @facet-role: primary
func ParseTrustedOrigin(raw string) (TrustedOrigin, error) {
	value := strings.TrimSpace(raw)
	fail := func(reason string) (TrustedOrigin, error) {
		return TrustedOrigin{}, fmt.Errorf("trusted origin %q: %s", raw, reason)
	}
	if value == "" {
		return fail("is empty")
	}
	if strings.Contains(value, "*") {
		return fail("wildcards are not allowed; name one exact origin")
	}
	parsed, err := url.Parse(value)
	if err != nil {
		return fail("is not a URL")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return fail("must start with https:// or http://")
	}
	if parsed.Opaque != "" || parsed.Host == "" {
		return fail("names no host")
	}
	if parsed.User != nil {
		return fail("must not contain user info")
	}
	if parsed.Path != "" && parsed.Path != "/" || parsed.RawPath != "" {
		return fail("must not contain a path")
	}
	if parsed.RawQuery != "" || parsed.ForceQuery {
		return fail("must not contain a query")
	}
	if parsed.Fragment != "" || strings.Contains(value, "#") {
		return fail("must not contain a fragment")
	}
	host := strings.ToLower(parsed.Hostname())
	if host == "" {
		return fail("names no host")
	}
	if strings.HasSuffix(host, ".") {
		return fail("must not end with a dot")
	}
	// Browsers send an internationalised host in its punycode form, so a
	// Unicode entry would never match; ask for the form they send.
	for i := 0; i < len(host); i++ {
		if host[i] >= 0x80 {
			return fail("host must be ASCII; write an internationalised name in its punycode form (xn--...)")
		}
	}
	if strings.Contains(host, ":") && net.ParseIP(host) == nil {
		return fail("has an invalid IPv6 address")
	}
	port := parsed.Port()
	if strings.HasSuffix(parsed.Host, ":") {
		return fail("has an empty port")
	}
	if port != "" {
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 {
			return fail("has an invalid port")
		}
		port = strconv.Itoa(n)
		if port == defaultPort(scheme) {
			port = ""
		}
	}
	return TrustedOrigin{Scheme: scheme, Host: host, Port: port}, nil
}

// ParseTrustedOrigins parses every entry and drops duplicates.
func ParseTrustedOrigins(raw []string) ([]TrustedOrigin, error) {
	var origins []TrustedOrigin
	seen := map[TrustedOrigin]bool{}
	for _, entry := range raw {
		origin, err := ParseTrustedOrigin(entry)
		if err != nil {
			return nil, err
		}
		if !seen[origin] {
			seen[origin] = true
			origins = append(origins, origin)
		}
	}
	return origins, nil
}

// admitsHost reports whether a request Host header addresses this origin.
// Proxies commonly forward the bare host name, so a Host without a port
// matches; a Host with a port matches only the origin's effective port.
func (o TrustedOrigin) admitsHost(requestHost string) bool {
	name, port := requestHost, ""
	if h, p, err := net.SplitHostPort(requestHost); err == nil {
		name, port = h, p
	} else {
		name = strings.TrimSuffix(strings.TrimPrefix(name, "["), "]")
	}
	if !strings.EqualFold(name, o.Host) {
		return false
	}
	return port == "" || port == o.effectivePort()
}

// sameAs reports whether a URL taken from an Origin or Referer header has
// exactly this origin's scheme, host and port.
func (o TrustedOrigin) sameAs(u *url.URL) bool {
	if u == nil || u.User != nil || u.Opaque != "" {
		return false
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != o.Scheme || !strings.EqualFold(u.Hostname(), o.Host) {
		return false
	}
	port := u.Port()
	if port == "" {
		port = defaultPort(scheme)
	}
	return port == o.effectivePort()
}

// trustedRequest is what readerHostOnly learned about a request's Host.
type trustedRequest struct {
	// origins are all configured trusted origins.
	origins []TrustedOrigin
	// only is true when the Host was admitted solely because it names a
	// trusted origin. Such a request is same-origin only through an origin
	// whose host it names, never through the plain-HTTP rule that compares
	// with r.Host.
	only bool
}

type trustedRequestKey struct{}

func trustedFor(r *http.Request) trustedRequest {
	t, _ := r.Context().Value(trustedRequestKey{}).(trustedRequest)
	return t
}

func withTrusted(r *http.Request, t trustedRequest) *http.Request {
	if len(t.origins) == 0 {
		return r
	}
	return r.WithContext(context.WithValue(r.Context(), trustedRequestKey{}, t))
}

func anyAdmitsHost(origins []TrustedOrigin, requestHost string) bool {
	for _, origin := range origins {
		if origin.admitsHost(requestHost) {
			return true
		}
	}
	return false
}

// trustedPage returns the trusted origin a URL from an Origin or Referer
// header names, if the request may present it. That holds when the Host
// names the origin's host, as a proxy that keeps the Host header sends it,
// or when the Host is one the reader admits on its own (a loopback name, the
// listen host or the listener IP), as nginx sends it by default with the
// upstream address, or an outer proxy that rewrites Host to the container.
// Accepting the trusted Origin with such a Host does not reopen DNS
// rebinding: rebinding needs a Host the attacker controls, which
// readerHostOnly still refuses, and a browser does not let a cross-site page
// forge Origin or Referer, so only a page served under the trusted origin can
// present it. A trusted Origin with any other Host never gets this far.
func trustedPage(r *http.Request, page *url.URL) (TrustedOrigin, bool) {
	if page == nil || page.User != nil {
		return TrustedOrigin{}, false
	}
	trusted := trustedFor(r)
	for _, origin := range trusted.origins {
		if origin.sameAs(page) && (!trusted.only || origin.admitsHost(r.Host)) {
			return origin, true
		}
	}
	return TrustedOrigin{}, false
}

// readerPage reports whether a URL from an Origin or Referer header names
// this reader's own origin: a trusted origin the request may present
// (trustedPage), or, unless the Host was admitted only as a trusted origin,
// plain HTTP on exactly r.Host.
// @facet: workspace/hosting/reverse-proxy
// @facet-role: related
func readerPage(r *http.Request, page *url.URL) bool {
	if page == nil || page.User != nil {
		return false
	}
	if _, ok := trustedPage(r, page); ok {
		return true
	}
	return !trustedFor(r).only && page.Scheme == "http" && strings.EqualFold(page.Host, r.Host)
}

// secureTrustedPage reports whether the request's Origin, or without one its
// Referer, is an https trusted origin it may present. The browser then holds
// the page over TLS, so a cookie set for it may be marked Secure.
func secureTrustedPage(r *http.Request) bool {
	raw := r.Header.Get("Origin")
	if raw == "" {
		raw = r.Header.Get("Referer")
	}
	if raw == "" {
		return false
	}
	page, err := url.Parse(raw)
	if err != nil {
		return false
	}
	origin, ok := trustedPage(r, page)
	return ok && origin.Scheme == "https"
}
