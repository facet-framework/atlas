package server

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestNetworkReaderUsesSameOriginReferrerWithoutFetchMetadata(t *testing.T) {
	const address = "http://192.0.2.10:8080"
	for _, tc := range []struct {
		name, target, referer, origin, site string
		want                                bool
	}{
		{name: "reader", target: address, referer: address + "/record/demo?view=full", want: true},
		{name: "missing", target: address},
		{name: "foreign host", target: address, referer: "http://other.example:8080/"},
		{name: "different port", target: address, referer: "http://192.0.2.10:8081/"},
		{name: "different scheme", target: address, referer: "https://192.0.2.10:8080/"},
		{name: "explicit foreign origin", target: address, referer: address + "/", origin: "http://other.example:8080"},
		{name: "explicit cross-site metadata", target: address, referer: address + "/", site: "cross-site"},
		{name: "loopback", target: "http://127.0.0.1:8080", referer: "http://127.0.0.1:8080/"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.target+StreamPath, nil)
			req.Header.Set("Referer", tc.referer)
			req.Header.Set("Origin", tc.origin)
			req.Header.Set("Sec-Fetch-Site", tc.site)
			if got := sameServerOrigin(req); got != tc.want {
				t.Fatalf("sameServerOrigin = %t, want %t", got, tc.want)
			}
		})
	}
}
