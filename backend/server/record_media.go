package server

import (
	"bytes"
	"encoding/binary"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/facet-framework/core/registry"
)

const (
	maxRecordImageBytes = 16 << 20
	maxRecordVideoBytes = 128 << 20
)

var recordMediaPath = regexp.MustCompile(`^(?:[A-Za-z0-9_][A-Za-z0-9_. -]*/)*[A-Za-z0-9_][A-Za-z0-9_. -]*\.(?:png|jpe?g|gif|webp|mp4|webm)$`)

var recordMediaMIME = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
	".gif": "image/gif", ".webp": "image/webp",
	".mp4": "video/mp4", ".webm": "video/webm",
}

// @facet: registry/records/record-reading
// @facet-role: related
func (s *Server) recordMedia(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	query := r.URL.Query()
	rel := query.Get("path")
	if !recordMediaPath.MatchString(rel) {
		http.NotFound(w, r)
		return
	}
	reg := s.Registry
	if len(s.Products) > 0 {
		product, _, _ := strings.Cut(query.Get("record"), "/")
		reg = facet.Registry{}
		for _, member := range s.Products {
			if member.Product == product {
				reg = member.Registry
				break
			}
		}
	}
	if reg.Root == "" {
		http.NotFound(w, r)
		return
	}
	cfg, err := facet.LoadConfigUnresolved(reg.Root)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	// ProductSection also reads the agreed config on published Core versions
	// that predate the optional record media field.
	var media struct {
		Directory string `yaml:"directory"`
	}
	if _, err := cfg.ProductSection("record_media", &media); err != nil || !facet.ValidReadDir(media.Directory) {
		http.NotFound(w, r)
		return
	}

	mime := recordMediaMIME[path.Ext(rel)]
	file, err := openRecordMedia(reg.Root, media.Directory, rel)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer file.Close()

	limit := int64(maxRecordImageBytes)
	if strings.HasPrefix(mime, "video/") {
		limit = maxRecordVideoBytes
	}
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() > limit {
		http.NotFound(w, r)
		return
	}
	var prefix [512]byte
	n, err := file.ReadAt(prefix[:], 0)
	if (err != nil && err != io.EOF) || !matchesMediaType(prefix[:n], mime) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", mime)
	http.ServeContent(w, r, path.Base(rel), info.ModTime(), file)
}

func matchesMediaType(prefix []byte, mime string) bool {
	if mime == "video/mp4" {
		if len(prefix) < 16 || string(prefix[4:8]) != "ftyp" {
			return false
		}
		size := int(binary.BigEndian.Uint32(prefix[:4]))
		if size < 16 || size > len(prefix) || size%4 != 0 {
			return false
		}
		for offset := 8; offset < size; offset += 4 {
			if offset == 12 {
				continue // Minor version, not a brand.
			}
			brand := string(prefix[offset : offset+4])
			if brand == "isom" || brand == "avc1" || brand == "dash" ||
				strings.HasPrefix(brand, "mp4") || strings.HasPrefix(brand, "iso") {
				return true
			}
		}
		return false
	}
	if mime == "video/webm" {
		// The EBML header declares the document type as WebM. A bare EBML
		// signature identifies other container formats as well.
		return bytes.HasPrefix(prefix, []byte{0x1a, 0x45, 0xdf, 0xa3}) &&
			bytes.Contains(prefix, []byte{0x42, 0x82, 0x84, 'w', 'e', 'b', 'm'})
	}
	return http.DetectContentType(prefix) == mime
}

func openRecordMedia(repo, directory, rel string) (*os.File, error) {
	root, err := os.OpenRoot(repo)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	if !recordMediaPathExists(root, directory) {
		return nil, os.ErrNotExist
	}
	base, err := root.OpenRoot(filepath.FromSlash(directory))
	if err != nil {
		return nil, err
	}
	defer base.Close()
	if !recordMediaPathExists(base, rel) {
		return nil, os.ErrNotExist
	}
	info, err := base.Lstat(filepath.FromSlash(rel))
	if err != nil || !info.Mode().IsRegular() {
		return nil, os.ErrNotExist
	}
	return base.Open(filepath.FromSlash(rel))
}

// recordMediaPathExists checks every segment so a link cannot redirect image
// reads to another project directory. os.Root also bounds the eventual open.
func recordMediaPathExists(root *os.Root, rel string) bool {
	segments := strings.Split(rel, "/")
	for i := range segments {
		info, err := root.Lstat(filepath.Join(segments[:i+1]...))
		if err != nil || info.Mode()&os.ModeSymlink != 0 {
			return false
		}
	}
	return true
}
