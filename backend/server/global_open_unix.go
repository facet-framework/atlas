//go:build unix

package server

import (
	"os"
	"syscall"
)

func openGlobalFile(root *os.Root, name string) (*os.File, error) {
	// Reject a symlink or FIFO substituted between Lstat and OpenFile.
	return root.OpenFile(name, syscall.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
}
