// @facet: workspace/hosting/inspect-overlay
// @facet-role: related

package server

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// instanceIDPattern is the form of the identifier /api/repo/state reports:
// 128 random bits as lowercase hex.
var instanceIDPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

// instance is the stable identifier of this reader for its registry root, or
// empty when the server keeps none. The browser extension stores it when it
// pairs a page with this reader and stops reading when another one answers on
// the same address. It tells a different service apart; it is no secret from
// a local process that can reach the running reader or read the file.
func (s *Server) instance() string {
	s.instanceOnce.Do(func() {
		if s.InstanceDir == "" {
			return
		}
		id, err := loadInstanceID(s.InstanceDir, "root:"+canonicalPath(s.Registry.Root))
		if err != nil {
			log.Printf("reader instance identifier: %v", err)
			return
		}
		s.instanceID = id
	})
	return s.instanceID
}

// canonicalPath is the absolute path with symbolic links resolved, so one
// directory reached by two paths keeps one identifier. A path that cannot be
// resolved stays absolute as given.
func canonicalPath(path string) string {
	abs, err := filepath.Abs(path)
	if err != nil {
		abs = path
	}
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		return filepath.Clean(resolved)
	}
	return filepath.Clean(abs)
}

// loadInstanceID returns the identifier kept for key under dir, creating it
// once. Each key has its own file, named by a hash of the key so the directory
// names no repository; the directory and the files are the user's alone.
func loadInstanceID(dir, key string) (string, error) {
	sum := sha256.Sum256([]byte(key))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	// MkdirAll leaves an existing directory as it is; this one is tightened.
	if err := os.Chmod(dir, 0o700); err != nil {
		return "", err
	}
	path := filepath.Join(dir, hex.EncodeToString(sum[:16]))
	if id, err := readInstanceID(path); err == nil {
		return id, nil
	} else if !errors.Is(err, fs.ErrNotExist) && !errors.Is(err, errInvalidInstanceID) {
		return "", err
	}
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	id := hex.EncodeToString(raw[:])
	tmp, err := os.CreateTemp(dir, ".instance-*")
	if err != nil {
		return "", err
	}
	defer os.Remove(tmp.Name())
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return "", err
	}
	if _, err := tmp.WriteString(id + "\n"); err != nil {
		tmp.Close()
		return "", err
	}
	if err := tmp.Close(); err != nil {
		return "", err
	}
	// A link fails when the file exists: two readers started together over
	// the same root agree on the identifier whichever linked first.
	if err := os.Link(tmp.Name(), path); err != nil {
		if !errors.Is(err, fs.ErrExist) {
			return "", err
		}
		existing, readErr := readInstanceID(path)
		if readErr == nil {
			return existing, nil
		}
		if !errors.Is(readErr, errInvalidInstanceID) {
			return "", readErr
		}
		// A damaged file is replaced; there is no valid identifier to keep.
		// Another reader may replace it at the same moment, so what is stored
		// afterwards is the identifier.
		if err := os.Rename(tmp.Name(), path); err != nil {
			return "", err
		}
		return readInstanceID(path)
	}
	return id, nil
}

var errInvalidInstanceID = errors.New("invalid reader instance identifier")

func readInstanceID(path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("%s: not a regular file", path)
	}
	if info.Mode().Perm()&0o077 != 0 {
		if err := os.Chmod(path, 0o600); err != nil {
			return "", err
		}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	id := strings.TrimSpace(string(data))
	if !instanceIDPattern.MatchString(id) {
		return "", errInvalidInstanceID
	}
	return id, nil
}
