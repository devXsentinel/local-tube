package media

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

var videoMimeTypes = map[string]string{
	".mp4":  "video/mp4",
	".m4v":  "video/mp4",
	".webm": "video/webm",
	".mkv":  "video/x-matroska",
	".mov":  "video/quicktime",
}

// VideoContentType returns an accurate Content-Type for supported video extensions.
func VideoContentType(ext string) string {
	if ct, ok := videoMimeTypes[strings.ToLower(ext)]; ok {
		return ct
	}
	return "application/octet-stream"
}

// ServeVideoStream serves a video file with proper HTTP 206 Partial Content byte-range support.
func ServeVideoStream(w http.ResponseWriter, r *http.Request, video VideoItem) {
	f, err := os.Open(video.FilePath)
	if err != nil {
		http.Error(w, "video file not found", http.StatusNotFound)
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		http.Error(w, "video unavailable", http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", VideoContentType(video.Ext))
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")

	http.ServeContent(w, r, video.FileName, stat.ModTime(), f)
}

// ServeTranscodeStream remuxes or transcodes a video into fragmented MP4 for browser compatibility.
// Requires ffmpeg on the host PATH. Supports optional ?t=<seconds> start offset.
func ServeTranscodeStream(w http.ResponseWriter, r *http.Request, video VideoItem) {
	ffmpegPath, err := exec.LookPath("ffmpeg")
	if err != nil {
		http.Error(w, "ffmpeg is not installed on the host", http.StatusNotImplemented)
		return
	}

	startSec := 0.0
	if rawT := r.URL.Query().Get("t"); rawT != "" {
		if parsed, parseErr := strconv.ParseFloat(rawT, 64); parseErr == nil && parsed > 0 {
			startSec = parsed
		}
	}

	args := []string{"-hide_banner", "-loglevel", "error"}
	if startSec > 0 {
		args = append(args, "-ss", fmt.Sprintf("%.3f", startSec))
	}
	args = append(args, "-i", video.FilePath)

	// Remux H.264 video directly to save CPU; transcode everything else to H.264.
	if strings.EqualFold(video.VideoCodec, "h264") {
		args = append(args, "-c:v", "copy")
	} else {
		args = append(args, "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-pix_fmt", "yuv420p")
	}

	// Transcode audio to browser-friendly stereo AAC unless already AAC.
	if strings.EqualFold(video.AudioCodec, "aac") {
		args = append(args, "-c:a", "copy")
	} else {
		args = append(args, "-c:a", "aac", "-b:a", "192k", "-ac", "2")
	}

	args = append(args,
		"-f", "mp4",
		"-movflags", "frag_keyframe+empty_moov+default_base_moof",
		"pipe:1",
	)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	cmd := exec.CommandContext(ctx, ffmpegPath, args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		http.Error(w, "failed to create transcode stream", http.StatusInternalServerError)
		return
	}

	if err := cmd.Start(); err != nil {
		http.Error(w, "failed to start ffmpeg", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "video/mp4")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)

	_, _ = io.Copy(w, stdout)
	_ = cmd.Wait()
}
