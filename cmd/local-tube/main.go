package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/grandcat/zeroconf"
	"github.com/devXsentinel/local-tube/internal/media"
	"github.com/devXsentinel/local-tube/internal/static"
	syncpkg "github.com/devXsentinel/local-tube/internal/sync"
	"github.com/skip2/go-qrcode"
)

func main() {
	dirFlag := flag.String("dir", "", "Path to local video directory (can also be passed as first positional argument)")
	portFlag := flag.Int("port", 8080, "HTTP server port")
	pinFlag := flag.String("pin", "", "Optional room access PIN for guests")
	hostOnlyFlag := flag.Bool("host-only", false, "Start in Host-Only control mode")
	noBrowserFlag := flag.Bool("no-browser", false, "Do not auto-open the host dashboard in a browser")
	flag.Parse()

	targetDir := strings.TrimSpace(*dirFlag)
	if targetDir == "" && flag.NArg() > 0 {
		targetDir = strings.TrimSpace(flag.Arg(0))
	}

	scanner, err := media.NewScanner(targetDir)
	if err != nil {
		log.Fatalf("Failed to initialize media library (%q): %v", targetDir, err)
	}

	hostToken := generateHostToken()
	hub := syncpkg.NewHub(
		strings.TrimSpace(*pinFlag),
		hostToken,
		scanner.RootDir(),
		*hostOnlyFlag,
		func(id string) bool {
			_, ok := scanner.GetVideo(id)
			return ok
		},
	)
	defer hub.Stop()

	lanIP := detectLANIP()
	localURL := fmt.Sprintf("http://localhost:%d", *portFlag)
	lanURL := fmt.Sprintf("http://%s:%d", lanIP, *portFlag)
	mdnsURL := fmt.Sprintf("http://local-tube.local:%d", *portFlag)

	distFS, err := static.DistFS()
	if err != nil {
		log.Fatalf("Failed to load embedded static assets: %v", err)
	}

	mux := http.NewServeMux()
	registerRoutes(mux, scanner, hub, distFS, localURL, lanURL, mdnsURL)

	addr := fmt.Sprintf(":%d", *portFlag)
	srv := &http.Server{
		Addr:              addr,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
	}

	// Start mDNS responder for local-tube.local (best-effort, non-fatal if blocked).
	mdnsServer, mdnsErr := zeroconf.RegisterProxy(
		"Local Tube",
		"_http._tcp",
		"local.",
		*portFlag,
		"local-tube",
		[]string{lanIP},
		[]string{"app=local-tube"},
		nil,
	)
	if mdnsErr != nil {
		log.Printf("Note: mDNS advertisement unavailable (%v); guests can still use %s", mdnsErr, lanURL)
	} else {
		defer mdnsServer.Shutdown()
	}

	printStartupBanner(scanner, lanURL, mdnsURL, localURL, hostToken, strings.TrimSpace(*pinFlag), *hostOnlyFlag)

	errCh := make(chan error, 1)
	go func() {
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	if !*noBrowserFlag {
		go func() {
			time.Sleep(350 * time.Millisecond)
			openBrowser(localURL)
		}()
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)

	select {
	case err := <-errCh:
		log.Fatalf("Server error: %v", err)
	case <-sigCh:
		fmt.Println("\nShutting down Local Tube...")
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}
}

func registerRoutes(
	mux *http.ServeMux,
	scanner *media.Scanner,
	hub *syncpkg.Hub,
	distFS fs.FS,
	localURL, lanURL, mdnsURL string,
) {
	mux.HandleFunc("GET /api/download/info", func(w http.ResponseWriter, r *http.Request) {
		exePath, fileName, sizeBytes, err := resolveDownloadBinary()
		if err != nil {
			writeJSON(w, http.StatusOK, map[string]any{
				"available": false,
				"fileName":  "local-tube.exe",
				"sizeBytes": 0,
				"os":        runtime.GOOS,
				"arch":      runtime.GOARCH,
			})
			return
		}
		_ = exePath
		writeJSON(w, http.StatusOK, map[string]any{
			"available": true,
			"fileName":  fileName,
			"sizeBytes": sizeBytes,
			"os":        runtime.GOOS,
			"arch":      runtime.GOARCH,
		})
	})

	serveBinaryDownload := func(w http.ResponseWriter, r *http.Request) {
		exePath, fileName, _, err := resolveDownloadBinary()
		if err != nil {
			http.Error(w, "executable binary unavailable", http.StatusNotFound)
			return
		}
		f, err := os.Open(exePath)
		if err != nil {
			http.Error(w, "failed to open executable binary", http.StatusInternalServerError)
			return
		}
		defer f.Close()

		stat, err := f.Stat()
		if err != nil {
			http.Error(w, "failed to stat executable binary", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", fileName))
		w.Header().Set("Cache-Control", "no-store")
		http.ServeContent(w, r, fileName, stat.ModTime(), f)
	}
	mux.HandleFunc("GET /api/download/local-tube.exe", serveBinaryDownload)
	mux.HandleFunc("GET /api/download/localtube.exe", serveBinaryDownload)
	mux.HandleFunc("GET /api/download/binary", serveBinaryDownload)

	mux.HandleFunc("GET /api/info", func(w http.ResponseWriter, r *http.Request) {
		isHost := isHostRequest(r, hub)
		settings := hub.Settings()
		writeJSON(w, http.StatusOK, map[string]any{
			"localUrl":     localURL,
			"lanUrl":       lanURL,
			"mdnsUrl":      mdnsURL,
			"mediaDir":     scanner.RootDir(),
			"mediaReady":   scanner.RootDir() != "",
			"capabilities": scanner.Capabilities(),
			"settings":     settings,
			"isHost":       isHost,
			"viewerCount":  hub.ViewerCount(),
		})
	})

	mux.HandleFunc("POST /api/auth/verify", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			PIN       string `json:"pin"`
			HostToken string `json:"hostToken"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "invalid request body"})
			return
		}
		isHost := isLoopbackRemote(r) || hub.ValidateHostToken(strings.TrimSpace(body.HostToken))
		if !isHost && !hub.ValidatePIN(strings.TrimSpace(body.PIN)) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"ok": false, "error": "Incorrect room PIN"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":     true,
			"isHost": isHost,
		})
	})

	mux.HandleFunc("GET /api/qr", func(w http.ResponseWriter, r *http.Request) {
		svg, err := generateQRSVG(lanURL)
		if err != nil {
			http.Error(w, "failed to generate QR code", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "image/svg+xml; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte(svg))
	})

	mux.HandleFunc("GET /api/host/browse", func(w http.ResponseWriter, r *http.Request) {
		if !isHostRequest(r, hub) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "host access required"})
			return
		}
		reqPath := r.URL.Query().Get("path")
		current, parent, dirs, err := media.BrowseDirectories(reqPath)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"current": current,
			"parent":  parent,
			"dirs":    dirs,
		})
	})

	mux.HandleFunc("POST /api/host/dir", func(w http.ResponseWriter, r *http.Request) {
		if !isHostRequest(r, hub) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "host access required"})
			return
		}
		var body struct {
			Path string `json:"path"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
			return
		}
		if err := scanner.SetRoot(body.Path); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		hub.UpdateMediaDir(scanner.RootDir())
		writeJSON(w, http.StatusOK, map[string]any{
			"mediaDir": scanner.RootDir(),
			"count":    len(scanner.ListVideos()),
		})
	})

	mux.HandleFunc("POST /api/host/pick-folder", func(w http.ResponseWriter, r *http.Request) {
		if !isHostRequest(r, hub) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "host access required"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
		defer cancel()

		folderPath, err := media.PickFolderNative(ctx)
		if errors.Is(err, media.ErrPickerCancelled) {
			writeJSON(w, http.StatusOK, map[string]any{"cancelled": true})
			return
		}
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if err := scanner.SetRoot(folderPath); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		hub.UpdateMediaDir(scanner.RootDir())
		writeJSON(w, http.StatusOK, map[string]any{
			"cancelled": false,
			"mediaDir":  scanner.RootDir(),
			"count":     len(scanner.ListVideos()),
		})
	})

	mux.HandleFunc("POST /api/host/pick-file", func(w http.ResponseWriter, r *http.Request) {
		if !isHostRequest(r, hub) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "host access required"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
		defer cancel()

		filePath, err := media.PickVideoFileNative(ctx)
		if errors.Is(err, media.ErrPickerCancelled) {
			writeJSON(w, http.StatusOK, map[string]any{"cancelled": true})
			return
		}
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		dir := filepath.Dir(filePath)
		if err := scanner.SetRoot(dir); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		hub.UpdateMediaDir(scanner.RootDir())

		cleanedTarget := filepath.Clean(filePath)
		matchedID := ""
		for _, v := range scanner.ListVideos() {
			if strings.EqualFold(filepath.Clean(v.FilePath), cleanedTarget) {
				matchedID = v.ID
				break
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"cancelled": false,
			"mediaDir":  scanner.RootDir(),
			"count":     len(scanner.ListVideos()),
			"videoId":   matchedID,
		})
	})

	mux.HandleFunc("POST /api/host/rescan", func(w http.ResponseWriter, r *http.Request) {
		if !isHostRequest(r, hub) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "host access required"})
			return
		}
		if err := scanner.Scan(); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		hub.NotifyLibraryUpdated()
		writeJSON(w, http.StatusOK, map[string]any{
			"count": len(scanner.ListVideos()),
		})
	})

	mux.HandleFunc("GET /api/library", func(w http.ResponseWriter, r *http.Request) {
		if !authorizeMediaRequest(r, hub) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid room PIN"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"mediaDir":     scanner.RootDir(),
			"videos":       scanner.ListVideos(),
			"capabilities": scanner.Capabilities(),
		})
	})

	mux.HandleFunc("GET /api/stream/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !authorizeMediaRequest(r, hub) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		id := r.PathValue("id")
		video, ok := scanner.GetVideo(id)
		if !ok {
			http.Error(w, "video not found", http.StatusNotFound)
			return
		}
		media.ServeVideoStream(w, r, video)
	})

	mux.HandleFunc("GET /api/stream/{id}/transcode", func(w http.ResponseWriter, r *http.Request) {
		if !authorizeMediaRequest(r, hub) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		id := r.PathValue("id")
		video, ok := scanner.GetVideo(id)
		if !ok {
			http.Error(w, "video not found", http.StatusNotFound)
			return
		}
		media.ServeTranscodeStream(w, r, video)
	})

	mux.HandleFunc("GET /api/subtitles/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !authorizeMediaRequest(r, hub) {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		id := r.PathValue("id")
		sub, ok := scanner.GetSubtitle(id)
		if !ok {
			http.Error(w, "subtitle not found", http.StatusNotFound)
			return
		}
		media.ServeSubtitle(w, r, sub)
	})

	mux.HandleFunc("GET /ws", func(w http.ResponseWriter, r *http.Request) {
		isHost := isHostRequest(r, hub)
		hub.ServeWS(w, r, isHost)
	})

	// Embedded SPA static file server.
	fileServer := http.FileServer(http.FS(distFS))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			http.NotFound(w, r)
			return
		}
		cleaned := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if cleaned == "" {
			cleaned = "index.html"
		}
		if f, err := distFS.Open(cleaned); err == nil {
			_ = f.Close()
			if strings.HasPrefix(cleaned, "assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			} else {
				w.Header().Set("Cache-Control", "no-cache")
			}
			fileServer.ServeHTTP(w, r)
			return
		}
		// Fallback to index.html for SPA client routing.
		indexBytes, err := fs.ReadFile(distFS, "index.html")
		if err != nil {
			http.Error(w, "Frontend assets not built. Run build script first.", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(indexBytes)
	})
}

func isLoopbackRemote(r *http.Request) bool {
	if r.Header.Get("X-Forwarded-For") != "" {
		return false
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func isHostRequest(r *http.Request, hub *syncpkg.Hub) bool {
	if isLoopbackRemote(r) {
		return true
	}
	token := strings.TrimSpace(r.Header.Get("X-Host-Token"))
	if token == "" {
		token = strings.TrimSpace(r.URL.Query().Get("hostToken"))
	}
	return hub.ValidateHostToken(token)
}

func authorizeMediaRequest(r *http.Request, hub *syncpkg.Hub) bool {
	if isHostRequest(r, hub) {
		return true
	}
	pin := strings.TrimSpace(r.Header.Get("X-Room-Pin"))
	if pin == "" {
		pin = strings.TrimSpace(r.URL.Query().Get("pin"))
	}
	return hub.ValidatePIN(pin)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func detectLANIP() string {
	// Ask the OS routing table for the preferred outbound interface IP (no packets sent).
	if conn, err := net.Dial("udp", "8.8.8.8:80"); err == nil {
		defer conn.Close()
		if addr, ok := conn.LocalAddr().(*net.UDPAddr); ok && addr.IP != nil && !addr.IP.IsLoopback() {
			if v4 := addr.IP.To4(); v4 != nil {
				return v4.String()
			}
		}
	}

	ifaces, err := net.Interfaces()
	if err == nil {
		for _, iface := range ifaces {
			if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
				continue
			}
			addrs, err := iface.Addrs()
			if err != nil {
				continue
			}
			for _, a := range addrs {
				var ip net.IP
				switch v := a.(type) {
				case *net.IPNet:
					ip = v.IP
				case *net.IPAddr:
					ip = v.IP
				}
				if ip == nil || ip.IsLoopback() {
					continue
				}
				if v4 := ip.To4(); v4 != nil && !v4.IsLinkLocalUnicast() {
					return v4.String()
				}
			}
		}
	}
	return "127.0.0.1"
}

func generateHostToken() string {
	var b [3]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "LT9999"
	}
	return strings.ToUpper(hex.EncodeToString(b[:]))
}

func generateQRSVG(url string) (string, error) {
	qr, err := qrcode.New(url, qrcode.Medium)
	if err != nil {
		return "", err
	}
	qr.DisableBorder = false
	bitmap := qr.Bitmap()
	n := len(bitmap)
	var sb strings.Builder
	fmt.Fprintf(&sb, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" shape-rendering="crispEdges">`, n, n)
	sb.WriteString(`<rect width="100%" height="100%" fill="#ffffff"/>`)
	sb.WriteString(`<path fill="#09090d" d="`)
	for y, row := range bitmap {
		for x, dark := range row {
			if dark {
				fmt.Fprintf(&sb, "M%d,%dh1v1h-1z", x, y)
			}
		}
	}
	sb.WriteString(`"/></svg>`)
	return sb.String(), nil
}

func printStartupBanner(scanner *media.Scanner, lanURL, mdnsURL, localURL, hostToken, pin string, hostOnly bool) {
	caps := scanner.Capabilities()
	dirLabel := scanner.RootDir()
	if dirLabel == "" {
		dirLabel = "(Not set — select a folder in the web UI)"
	}

	fmt.Println()
	fmt.Println("============================================================")
	fmt.Println("  Local Tube — Offline Watch-Party Media Server")
	fmt.Println("============================================================")
	fmt.Printf("  Media Folder : %s\n", dirLabel)
	if scanner.RootDir() != "" {
		fmt.Printf("  Videos Found : %d\n", len(scanner.ListVideos()))
	}
	fmt.Printf("  Host UI      : %s\n", localURL)
	fmt.Printf("  LAN Share    : %s\n", lanURL)
	fmt.Printf("  mDNS URL     : %s\n", mdnsURL)
	fmt.Printf("  Host Token   : %s\n", hostToken)
	if pin != "" {
		fmt.Printf("  Room PIN     : %s\n", pin)
	}
	if hostOnly {
		fmt.Println("  Control Mode : Host-Only")
	} else {
		fmt.Println("  Control Mode : Everyone (Democratic Party)")
	}
	if caps.FFmpegAvailable {
		fmt.Println("  FFmpeg       : Detected (fallback transcode enabled)")
	} else {
		fmt.Println("  FFmpeg       : Not found (native browser streaming only)")
	}
	fmt.Println("------------------------------------------------------------")
	fmt.Println("  Scan with your phone on the same Wi-Fi / Hotspot:")
	if qr, err := qrcode.New(lanURL, qrcode.Low); err == nil {
		fmt.Println(qr.ToSmallString(false))
	}
	fmt.Println("============================================================")
	fmt.Println()
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	_ = cmd.Start()
}

func resolveDownloadBinary() (exePath string, fileName string, sizeBytes int64, err error) {
	exe, err := os.Executable()
	if err != nil {
		return "", "", 0, err
	}
	if resolved, rErr := filepath.EvalSymlinks(exe); rErr == nil {
		exe = resolved
	}
	info, err := os.Stat(exe)
	if err != nil || info.IsDir() {
		return "", "", 0, errors.New("binary not found")
	}
	name := filepath.Base(exe)
	if runtime.GOOS == "windows" && !strings.HasSuffix(strings.ToLower(name), ".exe") {
		name = "local-tube.exe"
	} else if name == "" {
		name = "local-tube"
	}
	return exe, name, info.Size(), nil
}
