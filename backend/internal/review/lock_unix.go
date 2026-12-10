//go:build unix

package review

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"
)

// lockState takes the advisory lock on review.lock beside review.json, so a
// 'facet review apply' in a terminal and a running reader never interleave a
// read-modify-write of the same state. The returned function releases it.
func lockState(dir string, exclusive bool) (func(), error) {
	file, err := os.OpenFile(filepath.Join(dir, "review.lock"), os.O_RDWR|os.O_CREATE|syscall.O_NOFOLLOW, 0o600)
	if err != nil {
		return nil, fmt.Errorf("open review lock: %w", err)
	}
	how := syscall.LOCK_SH
	if exclusive {
		how = syscall.LOCK_EX
	}
	for {
		err = syscall.Flock(int(file.Fd()), how)
		if err != syscall.EINTR {
			break
		}
	}
	if err != nil {
		file.Close()
		return nil, fmt.Errorf("lock review state: %w", err)
	}
	return func() {
		_ = syscall.Flock(int(file.Fd()), syscall.LOCK_UN)
		file.Close()
	}, nil
}

// checkOwned refuses a state directory or file that is a symbolic link, of
// the wrong kind, or owned by another user: someone else's link or file there
// would redirect or feed what Atlas writes into a repository.
func checkOwned(path string, dir bool) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if err := checkKind(path, info, dir); err != nil {
		return err
	}
	if stat, ok := info.Sys().(*syscall.Stat_t); ok && int(stat.Uid) != os.Getuid() {
		return fmt.Errorf("review state %s belongs to uid %d, not to the current user; refusing to use it", path, stat.Uid)
	}
	return nil
}
