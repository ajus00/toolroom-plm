//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

// fail shows a message box: the Windows build has no console window.
func fail(msg string) {
	user32 := syscall.NewLazyDLL("user32.dll")
	box := user32.NewProc("MessageBoxW")
	t, _ := syscall.UTF16PtrFromString(msg)
	c, _ := syscall.UTF16PtrFromString("Toolroom PLM")
	_, _, _ = box.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x40)
}

func openURL(url string) error {
	return exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}

// openPath opens a file with the program Windows has registered for its type.
func openPath(path string) error {
	return exec.Command("rundll32", "url.dll,FileProtocolHandler", path).Start()
}

// revealPath opens Explorer with the file selected.
func revealPath(path string) error {
	cmd := exec.Command("explorer.exe")
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + path + `"`}
	return cmd.Start()
}

// roots lists the places a user starts browsing from: the personal folders and every drive.
func roots() []dirEntry {
	var out []dirEntry
	if home, err := os.UserHomeDir(); err == nil {
		for _, n := range []string{"Desktop", "Documents", "Downloads"} {
			p := filepath.Join(home, n)
			if st, err := os.Stat(p); err == nil && st.IsDir() {
				out = append(out, dirEntry{Name: n, Path: p})
			}
		}
		out = append(out, dirEntry{Name: "Home (" + filepath.Base(home) + ")", Path: home})
	}
	kernel := syscall.NewLazyDLL("kernel32.dll")
	mask, _, _ := kernel.NewProc("GetLogicalDrives").Call()
	for i := 0; i < 26; i++ {
		if mask&(1<<uint(i)) != 0 {
			d := string(rune('A'+i)) + `:\`
			out = append(out, dirEntry{Name: d, Path: d})
		}
	}
	return out
}
