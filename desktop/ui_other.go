//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
)

func fail(msg string) { fmt.Fprintln(os.Stderr, msg) }

func opener() string {
	if runtime.GOOS == "darwin" {
		return "open"
	}
	return "xdg-open"
}

func openURL(url string) error   { return exec.Command(opener(), url).Start() }
func openPath(path string) error { return exec.Command(opener(), path).Start() }

func revealPath(path string) error {
	if runtime.GOOS == "darwin" {
		return exec.Command("open", "-R", path).Start()
	}
	return exec.Command("xdg-open", filepath.Dir(path)).Start()
}

func roots() []dirEntry {
	var out []dirEntry
	if home, err := os.UserHomeDir(); err == nil {
		out = append(out, dirEntry{Name: "Home (" + filepath.Base(home) + ")", Path: home})
	}
	out = append(out, dirEntry{Name: "/", Path: "/"})
	if runtime.GOOS == "darwin" {
		out = append(out, dirEntry{Name: "Volumes", Path: "/Volumes"})
	} else {
		for _, p := range []string{"/mnt", "/media"} {
			if st, err := os.Stat(p); err == nil && st.IsDir() {
				out = append(out, dirEntry{Name: p, Path: p})
			}
		}
	}
	return out
}
