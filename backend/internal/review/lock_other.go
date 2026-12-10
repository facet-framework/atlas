//go:build !unix

package review

import "os"

// lockState is a no-op where flock is unavailable; the in-process mutex still
// serialises the reader and MCP of one Atlas.
func lockState(string, bool) (func(), error) { return func() {}, nil }

// checkOwned refuses a symbolic link or an entry of the wrong kind. File
// ownership is not checked on this platform.
func checkOwned(path string, dir bool) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	return checkKind(path, info, dir)
}
