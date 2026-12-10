package server

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestNetworkReaderAdmitsItsOwnAddressAndRefusesForeignHostNames(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	local := &net.TCPAddr{IP: net.ParseIP("192.0.2.10"), Port: 7455}
	for _, tc := range []struct {
		name, listen, host string
		want               int
	}{
		{name: "own address", listen: "0.0.0.0", host: "192.0.2.10:7455", want: http.StatusNoContent},
		{name: "loopback name", listen: "0.0.0.0", host: "localhost:7455", want: http.StatusNoContent},
		{name: "rebinding name", listen: "0.0.0.0", host: "attacker.example:7455", want: http.StatusForbidden},
		{name: "other address", listen: "0.0.0.0", host: "192.0.2.11:7455", want: http.StatusForbidden},
		{name: "configured name", listen: "atlas.lan", host: "atlas.lan:7455", want: http.StatusNoContent},
		{name: "loopback listener", listen: "127.0.0.1", host: "192.0.2.10:7455", want: http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "http://"+tc.host+"/", nil)
			req = req.WithContext(context.WithValue(req.Context(), http.LocalAddrContextKey, local))
			rec := httptest.NewRecorder()
			readerHostOnly(tc.listen, nil, ok).ServeHTTP(rec, req)
			if rec.Code != tc.want {
				t.Fatalf("status = %d, want %d", rec.Code, tc.want)
			}
		})
	}
}

func TestListenOnFallsBackWhenThePortIsTaken(t *testing.T) {
	taken, err := ListenOn("127.0.0.1", 0)
	if err != nil {
		t.Fatal(err)
	}
	defer taken.Close()
	port := taken.Addr().(*net.TCPAddr).Port
	ln, err := ListenOn("127.0.0.1", port)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	if got := ln.Addr().(*net.TCPAddr).Port; got == port || got == 0 {
		t.Fatalf("fallback port = %d, taken port = %d", got, port)
	}
}
