// Toolroom PLM desktop program.
//
// One executable that carries the complete application and serves it from 127.0.0.1 to the
// default browser. On top of the browser version it adds two things: it reads folders on this
// computer and on the network directly, and it keeps the database in one file on disk.
// Nothing is installed and no connection to the internet is made. The program stops by itself
// a few seconds after the last tab is closed.
package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	bolt "go.etcd.io/bbolt"
)

//go:embed all:web
var webFS embed.FS

var version = "dev" // set with -ldflags "-X main.version=..."

const appID = "toolroom-plm"

// The page reports that it is open; when the last tab is closed the program stops.
const heartbeat = `<script>(function(){function p(){fetch('/__alive',{cache:'no-store'}).catch(function(){})}p();setInterval(p,5000);` +
	`document.addEventListener('visibilitychange',function(){if(!document.hidden)p()});` +
	`addEventListener('pagehide',function(){try{navigator.sendBeacon('/__bye')}catch(e){}})})();</script>`

var stores = map[string]bool{"meta": true, "sources": true, "files": true, "texts": true, "thumbs": true, "items": true, "parts": true, "lessons": true, "activity": true, "handles": true}

// Folders that never hold project data; skipping them early keeps a scan of a whole drive fast.
var skipDirs = map[string]bool{"$recycle.bin": true, "system volume information": true, ".git": true, ".svn": true, "node_modules": true, "__pycache__": true, ".trash": true, "appdata": true, ".thumbnails": true, "@eadir": true, "#recycle": true, "windows": true, "program files": true, "program files (x86)": true, "programdata": true}

type dirEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

type watch struct {
	mu       sync.Mutex
	started  time.Time
	lastPing time.Time
	bye      time.Time
	busy     int
}

func (w *watch) ping() { w.mu.Lock(); w.lastPing = time.Now(); w.mu.Unlock() }
func (w *watch) gone() { w.mu.Lock(); w.bye = time.Now(); w.mu.Unlock() }
func (w *watch) work(d int) {
	w.mu.Lock()
	w.busy += d
	w.lastPing = time.Now()
	w.mu.Unlock()
}

// shouldExit: no tab ever connected (2 min), the tab said goodbye and nothing pinged for 8 s,
// or no ping for 3 min (hidden tabs are throttled to about one timer per minute). A request that
// is still running, such as the listing of a large folder, keeps the program alive.
func (w *watch) shouldExit(now time.Time) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.busy > 0 {
		return false
	}
	if w.lastPing.IsZero() {
		return now.Sub(w.started) > 2*time.Minute
	}
	if !w.bye.IsZero() && w.bye.After(w.lastPing) && now.Sub(w.bye) > 8*time.Second {
		return true
	}
	return now.Sub(w.lastPing) > 3*time.Minute
}

type app struct {
	db      *bolt.DB
	dataDir string
	origin  string
	w       *watch
}

func main() {
	port := flag.Int("port", 0, "port on 127.0.0.1 (0 picks a free port)")
	noBrowser := flag.Bool("no-browser", false, "start the server without opening a browser")
	keep := flag.Bool("keep", false, "keep running after the last tab is closed (stop with Ctrl+C)")
	dataFlag := flag.String("data", "", "folder for the database file (default: the user's application data folder, or the folder of the program when a toolroom.db lies beside it)")
	showVersion := flag.Bool("version", false, "print the version and exit")
	flag.Parse()
	if *showVersion {
		fmt.Println("Toolroom PLM", version)
		return
	}
	_ = mime.AddExtensionType(".mjs", "text/javascript")
	_ = mime.AddExtensionType(".js", "text/javascript")
	_ = mime.AddExtensionType(".svg", "image/svg+xml")
	_ = mime.AddExtensionType(".woff2", "font/woff2")
	_ = mime.AddExtensionType(".woff", "font/woff")

	dataDir, err := dataFolder(*dataFlag)
	if err != nil {
		fail("The data folder could not be created: " + err.Error())
		os.Exit(1)
	}
	// a second start opens the running program instead of fighting over the database
	portFile := filepath.Join(dataDir, "running.port")
	if b, err := os.ReadFile(portFile); err == nil {
		if url := "http://127.0.0.1:" + strings.TrimSpace(string(b)) + "/"; alive(url) {
			if !*noBrowser {
				_ = openURL(url)
			}
			fmt.Println("Toolroom PLM is already running at", url)
			return
		}
	}
	db, err := bolt.Open(filepath.Join(dataDir, "toolroom.db"), 0o600, &bolt.Options{Timeout: 3 * time.Second})
	if err != nil {
		fail("The database could not be opened. Is Toolroom PLM already running?\n\n" + filepath.Join(dataDir, "toolroom.db") + "\n" + err.Error())
		os.Exit(1)
	}
	defer db.Close()
	if err := db.Update(func(tx *bolt.Tx) error {
		for s := range stores {
			if _, err := tx.CreateBucketIfNotExists([]byte(s)); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		fail("The database could not be prepared: " + err.Error())
		os.Exit(1)
	}

	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", *port))
	if err != nil {
		fail("Could not start the local server: " + err.Error())
		os.Exit(1)
	}
	addr := ln.Addr().(*net.TCPAddr)
	a := &app{db: db, dataDir: dataDir, origin: fmt.Sprintf("http://127.0.0.1:%d", addr.Port), w: &watch{started: time.Now()}}
	_ = os.WriteFile(portFile, []byte(strconv.Itoa(addr.Port)), 0o600)
	defer os.Remove(portFile)

	srv := &http.Server{Handler: a.routes(), ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = srv.Serve(ln) }()

	url := a.origin + "/"
	fmt.Printf("Toolroom PLM %s is running at %s\nDatabase: %s\n", version, url, filepath.Join(dataDir, "toolroom.db"))
	if *keep {
		fmt.Println("Press Ctrl+C to stop.")
	} else {
		fmt.Println("It stops by itself when you close the browser tab.")
	}
	if !*noBrowser {
		if err := openURL(url); err != nil {
			fail("Open this address in your browser:\n" + url)
		}
	}
	for {
		time.Sleep(2 * time.Second)
		if !*keep && a.w.shouldExit(time.Now()) {
			break
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}

func alive(url string) bool {
	c := http.Client{Timeout: 800 * time.Millisecond}
	res, err := c.Get(url + "api/info")
	if err != nil {
		return false
	}
	defer res.Body.Close()
	var info struct{ App string }
	return json.NewDecoder(res.Body).Decode(&info) == nil && info.App == appID
}

// dataFolder: an explicit folder, else the folder of the program when a database lies beside it
// (portable use from a USB stick or a shared drive), else the user's application data folder.
func dataFolder(explicit string) (string, error) {
	if explicit != "" {
		return explicit, os.MkdirAll(explicit, 0o700)
	}
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		if _, err := os.Stat(filepath.Join(dir, "toolroom.db")); err == nil {
			return dir, nil
		}
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(base, "ToolroomPLM")
	return dir, os.MkdirAll(dir, 0o700)
}

// ---------------------------------------------------------------- routes

func (a *app) routes() http.Handler {
	mux := http.NewServeMux()
	static, _ := fs.Sub(webFS, "web")
	index, _ := fs.ReadFile(static, "index.html")
	page := []byte(strings.Replace(string(index), "</body>", heartbeat+"</body>", 1))
	files := http.FileServer(http.FS(static))
	mux.HandleFunc("/", func(rw http.ResponseWriter, r *http.Request) {
		rw.Header().Set("X-Content-Type-Options", "nosniff")
		if r.URL.Path == "/" || r.URL.Path == "/index.html" {
			rw.Header().Set("Content-Type", "text/html; charset=utf-8")
			rw.Header().Set("Cache-Control", "no-store")
			_, _ = rw.Write(page)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			rw.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		files.ServeHTTP(rw, r)
	})
	mux.HandleFunc("/__alive", func(rw http.ResponseWriter, r *http.Request) { a.w.ping(); rw.WriteHeader(http.StatusNoContent) })
	mux.HandleFunc("/__bye", func(rw http.ResponseWriter, r *http.Request) { a.w.gone(); rw.WriteHeader(http.StatusNoContent) })
	mux.HandleFunc("/api/info", a.info)
	mux.HandleFunc("/api/kv/", a.kv)
	mux.HandleFunc("/api/fs/dirs", a.fsDirs)
	mux.HandleFunc("/api/fs/list", a.fsList)
	mux.HandleFunc("/api/fs/read", a.fsRead)
	mux.HandleFunc("/api/fs/open", a.fsOpen)
	mux.HandleFunc("/api/fs/reveal", a.fsOpen)
	return a.guard(mux)
}

// guard lets only this program's own page talk to the server. Another web site open in the same
// browser cannot read folders or change the database: requests with a foreign Origin, a foreign
// fetch site or a foreign Host name (DNS rebinding) are refused.
func (a *app) guard(next http.Handler) http.Handler {
	hostOK := map[string]bool{strings.TrimPrefix(a.origin, "http://"): true, "localhost" + a.origin[strings.LastIndex(a.origin, ":"):]: true}
	return http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if !hostOK[r.Host] {
			http.Error(rw, "forbidden", http.StatusForbidden)
			return
		}
		if o := r.Header.Get("Origin"); o != "" && o != a.origin && o != "http://"+r.Host {
			http.Error(rw, "forbidden", http.StatusForbidden)
			return
		}
		if s := r.Header.Get("Sec-Fetch-Site"); s != "" && s != "same-origin" && s != "none" {
			http.Error(rw, "forbidden", http.StatusForbidden)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			a.w.work(1)
			defer a.w.work(-1)
		}
		next.ServeHTTP(rw, r)
	})
}

func writeJSON(rw http.ResponseWriter, v any) {
	rw.Header().Set("Content-Type", "application/json; charset=utf-8")
	rw.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(rw).Encode(v)
}

func (a *app) info(rw http.ResponseWriter, r *http.Request) {
	home, _ := os.UserHomeDir()
	writeJSON(rw, map[string]string{"app": appID, "version": version, "os": runtime.GOOS, "home": home, "data": filepath.Join(a.dataDir, "toolroom.db")})
}

// ---------------------------------------------------------------- database

// kv is a small key-value interface over the database file. Values are JSON documents, stored as
// they arrive.
//
//	GET    /api/kv/{store}           all values as a JSON array
//	GET    /api/kv/{store}?key=K     one value, or 204 when there is none
//	GET    /api/kv/{store}?keys=1    all keys
//	POST   /api/kv/{store}           {"put":[[key,value],...],"del":[key,...]}
//	DELETE /api/kv/{store}           empty the store
func (a *app) kv(rw http.ResponseWriter, r *http.Request) {
	store := strings.TrimPrefix(r.URL.Path, "/api/kv/")
	if !stores[store] {
		http.Error(rw, "unknown store", http.StatusNotFound)
		return
	}
	bucket := []byte(store)
	switch r.Method {
	case http.MethodGet:
		q := r.URL.Query()
		if key := q.Get("key"); key != "" {
			var val []byte
			_ = a.db.View(func(tx *bolt.Tx) error {
				if v := tx.Bucket(bucket).Get([]byte(key)); v != nil {
					val = append([]byte(nil), v...)
				}
				return nil
			})
			if val == nil {
				rw.WriteHeader(http.StatusNoContent) // no such key; not an error for the caller
				return
			}
			rw.Header().Set("Content-Type", "application/json; charset=utf-8")
			rw.Header().Set("Cache-Control", "no-store")
			_, _ = rw.Write(val)
			return
		}
		rw.Header().Set("Content-Type", "application/json; charset=utf-8")
		rw.Header().Set("Cache-Control", "no-store")
		keysOnly := q.Get("keys") != ""
		_ = a.db.View(func(tx *bolt.Tx) error {
			_, _ = rw.Write([]byte("["))
			first := true
			return tx.Bucket(bucket).ForEach(func(k, v []byte) error {
				if !first {
					_, _ = rw.Write([]byte(","))
				}
				first = false
				if keysOnly {
					b, _ := json.Marshal(string(k))
					_, _ = rw.Write(b)
				} else {
					_, _ = rw.Write(v)
				}
				return nil
			})
		})
		_, _ = rw.Write([]byte("]"))
	case http.MethodPost:
		var body struct {
			Put [][2]json.RawMessage `json:"put"`
			Del []string             `json:"del"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(rw, r.Body, 256<<20)).Decode(&body); err != nil {
			http.Error(rw, "bad request: "+err.Error(), http.StatusBadRequest)
			return
		}
		err := a.db.Update(func(tx *bolt.Tx) error {
			b := tx.Bucket(bucket)
			for _, kv := range body.Put {
				var key string
				if err := json.Unmarshal(kv[0], &key); err != nil || key == "" {
					return errors.New("a key must be a non-empty string")
				}
				if err := b.Put([]byte(key), kv[1]); err != nil {
					return err
				}
			}
			for _, key := range body.Del {
				if err := b.Delete([]byte(key)); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			http.Error(rw, err.Error(), http.StatusBadRequest)
			return
		}
		rw.WriteHeader(http.StatusNoContent)
	case http.MethodDelete:
		err := a.db.Update(func(tx *bolt.Tx) error {
			if err := tx.DeleteBucket(bucket); err != nil {
				return err
			}
			_, err := tx.CreateBucket(bucket)
			return err
		})
		if err != nil {
			http.Error(rw, err.Error(), http.StatusInternalServerError)
			return
		}
		rw.WriteHeader(http.StatusNoContent)
	default:
		http.Error(rw, "method not allowed", http.StatusMethodNotAllowed)
	}
}

// ---------------------------------------------------------------- folders

// fsDirs lists the sub-folders of a folder, for the folder chooser. An empty path gives the
// starting points: personal folders and drives.
func (a *app) fsDirs(rw http.ResponseWriter, r *http.Request) {
	path := strings.TrimSpace(r.URL.Query().Get("path"))
	if path == "" {
		writeJSON(rw, map[string]any{"path": "", "parent": nil, "dirs": roots()})
		return
	}
	path = filepath.Clean(path)
	entries, err := os.ReadDir(path)
	if err != nil {
		http.Error(rw, "This folder cannot be opened: "+path, http.StatusNotFound)
		return
	}
	dirs := []dirEntry{}
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") || strings.HasPrefix(name, "$") || skipDirs[strings.ToLower(name)] {
			continue
		}
		isDir := e.IsDir()
		if !isDir && e.Type()&fs.ModeSymlink != 0 {
			if st, err := os.Stat(filepath.Join(path, name)); err == nil {
				isDir = st.IsDir()
			}
		}
		if isDir {
			dirs = append(dirs, dirEntry{Name: name, Path: filepath.Join(path, name)})
		}
	}
	sort.Slice(dirs, func(i, j int) bool { return strings.ToLower(dirs[i].Name) < strings.ToLower(dirs[j].Name) })
	parent := filepath.Dir(path)
	if parent == path {
		parent = "" // the top of a drive goes back to the starting points
	}
	writeJSON(rw, map[string]any{"path": path, "parent": parent, "dirs": dirs})
}

// fsList walks a folder and writes one line per file: ["relative/path", size, modified in ms].
// It only reads directory entries. Folders that cannot be opened are skipped.
func (a *app) fsList(rw http.ResponseWriter, r *http.Request) {
	root := filepath.Clean(r.URL.Query().Get("root"))
	if st, err := os.Stat(root); err != nil || !st.IsDir() {
		http.Error(rw, "This folder cannot be opened: "+root, http.StatusNotFound)
		return
	}
	rw.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	rw.Header().Set("Cache-Control", "no-store")
	flusher, _ := rw.(http.Flusher)
	enc := json.NewEncoder(rw)
	n := 0
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if r.Context().Err() != nil {
			return filepath.SkipAll
		}
		if err != nil {
			if d != nil && d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if path != root && (skipDirs[strings.ToLower(name)] || strings.HasPrefix(name, ".")) {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return nil
		}
		_ = enc.Encode([]any{filepath.ToSlash(rel), info.Size(), info.ModTime().UnixMilli()})
		n++
		if n%500 == 0 && flusher != nil {
			flusher.Flush()
		}
		return nil
	})
}

// inside joins root and a relative path and refuses anything that leaves the root.
func inside(root, rel string) (string, error) {
	root = filepath.Clean(root)
	full := filepath.Join(root, filepath.FromSlash(rel))
	back, err := filepath.Rel(root, full)
	if err != nil || back == ".." || strings.HasPrefix(back, ".."+string(filepath.Separator)) || filepath.IsAbs(back) {
		return "", errors.New("the path leaves the folder")
	}
	return full, nil
}

func (a *app) fsRead(rw http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	full, err := inside(q.Get("root"), q.Get("path"))
	if err != nil {
		http.Error(rw, err.Error(), http.StatusBadRequest)
		return
	}
	f, err := os.Open(full)
	if err != nil {
		http.Error(rw, "The file cannot be read.", http.StatusNotFound)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.Error(rw, "The file cannot be read.", http.StatusNotFound)
		return
	}
	rw.Header().Set("Content-Type", "application/octet-stream")
	rw.Header().Set("Cache-Control", "no-store")
	rw.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(rw, r, "", st.ModTime(), io.ReadSeeker(f))
}

// fsOpen opens a file with its own program, or shows it in the file manager.
func (a *app) fsOpen(rw http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(rw, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	q := r.URL.Query()
	full, err := inside(q.Get("root"), q.Get("path"))
	if err != nil {
		http.Error(rw, err.Error(), http.StatusBadRequest)
		return
	}
	if _, err := os.Stat(full); err != nil {
		http.Error(rw, "The file is no longer there.", http.StatusNotFound)
		return
	}
	if strings.HasSuffix(r.URL.Path, "/reveal") {
		err = revealPath(full)
	} else {
		err = openPath(full)
	}
	if err != nil {
		http.Error(rw, err.Error(), http.StatusInternalServerError)
		return
	}
	rw.WriteHeader(http.StatusNoContent)
}
