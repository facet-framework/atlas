package server

import (
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/facet-framework/core/registry"
)

func TestRecordMediaDelivery(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "media", "checkout")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	write := func(name string, data []byte) {
		t.Helper()
		if err := os.WriteFile(name, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	png, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=")
	if err != nil {
		t.Fatal(err)
	}
	write(filepath.Join(root, ".facetrc.yaml"), []byte("record_media: {directory: media}\n"))
	write(filepath.Join(dir, "Payment declined.png"), png)
	mp4 := []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomisom")
	write(filepath.Join(dir, "clip.mp4"), mp4)
	write(filepath.Join(dir, "page.png"), []byte("<html></html>"))
	write(filepath.Join(root, "outside.png"), png)
	if err := os.Symlink(filepath.Join(root, "outside.png"), filepath.Join(dir, "link.png")); err != nil {
		t.Fatal(err)
	}

	single := &Server{Registry: facet.Open(root)}
	workspace := &Server{Products: []facet.ProductRegistry{{Product: "shop", Registry: single.Registry}}}
	for _, tc := range []struct {
		name, path, record string
		server             *Server
		want               int
	}{
		{"local image", "checkout/Payment declined.png", "docs/facets/features/checkout.yaml", single, http.StatusOK},
		{"workspace image", "checkout/Payment declined.png", "shop/docs/facets/features/checkout.yaml", workspace, http.StatusOK},
		{"unknown product", "checkout/Payment declined.png", "other/docs/facets/features/checkout.yaml", workspace, http.StatusNotFound},
		{"missing image", "checkout/missing.png", "", single, http.StatusNotFound},
		{"symlink", "checkout/link.png", "", single, http.StatusNotFound},
		{"parent traversal", "../outside.png", "", single, http.StatusNotFound},
		{"absolute path", "/outside.png", "", single, http.StatusNotFound},
		{"wrong content type", "checkout/page.png", "", single, http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			query := url.Values{"path": {tc.path}, "record": {tc.record}}
			req := httptest.NewRequest(http.MethodGet, "http://localhost/api/record-media?"+query.Encode(), nil)
			req.Header.Set("Sec-Fetch-Site", "same-origin")
			res := httptest.NewRecorder()
			tc.server.Handler().ServeHTTP(res, req)
			if res.Code != tc.want {
				t.Fatalf("status = %d, want %d; body = %q", res.Code, tc.want, res.Body.String())
			}
			if tc.want == http.StatusOK &&
				(res.Header().Get("Content-Type") != "image/png" || res.Body.String() != string(png)) {
				t.Fatal("response does not contain the original PNG")
			}
		})
	}
	t.Run("video range", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "http://localhost/api/record-media?path=checkout/clip.mp4", nil)
		req.Header.Set("Sec-Fetch-Site", "same-origin")
		req.Header.Set("Range", "bytes=4-11")
		res := httptest.NewRecorder()
		single.Handler().ServeHTTP(res, req)
		if res.Code != http.StatusPartialContent || res.Header().Get("Content-Type") != "video/mp4" ||
			res.Header().Get("Content-Range") != "bytes 4-11/24" || res.Body.String() != "ftypisom" {
			t.Fatalf("range response = %d, %v, %q", res.Code, res.Header(), res.Body)
		}
	})
}
