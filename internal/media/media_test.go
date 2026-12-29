package media

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSRTToVTT(t *testing.T) {
	srt := "\ufeff1\r\n00:00:01,500 --> 00:00:04,250\r\n{\\an8}Hello <i>world</i>!\r\nSecond line\r\n\r\n2\r\n0:01:05,000 --> 0:01:08,100\r\nAnother cue\r\n"
	vtt, err := SRTToVTT(strings.NewReader(srt))
	if err != nil {
		t.Fatalf("SRTToVTT returned error: %v", err)
	}

	if !strings.HasPrefix(vtt, "WEBVTT\n\n") {
		t.Fatalf("expected WEBVTT header, got %q", vtt)
	}
	if !strings.Contains(vtt, "00:00:01.500 --> 00:00:04.250") {
		t.Fatalf("expected converted timestamp 1, got %q", vtt)
	}
	if !strings.Contains(vtt, "00:01:05.000 --> 00:01:08.100") {
		t.Fatalf("expected padded timestamp 2, got %q", vtt)
	}
	if strings.Contains(vtt, "{\\an8}") {
		t.Fatalf("expected ASS tag to be stripped, got %q", vtt)
	}
	if !strings.Contains(vtt, "Hello <i>world</i>!\nSecond line") {
		t.Fatalf("expected multi-line cue text preserved, got %q", vtt)
	}
}

func TestScannerAndSubtitles(t *testing.T) {
	tmp := t.TempDir()
	subDir := filepath.Join(tmp, "SciFi")
	hiddenDir := filepath.Join(tmp, ".hidden")
	if err := os.MkdirAll(subDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(hiddenDir, 0o755); err != nil {
		t.Fatal(err)
	}

	mustWrite := func(p, content string) {
		t.Helper()
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	mustWrite(filepath.Join(tmp, "Big.Buck.Bunny.2008.mp4"), "fake-mp4-bytes")
	mustWrite(filepath.Join(tmp, "Big.Buck.Bunny.2008.srt"), "1\n00:00:01,000 --> 00:00:02,000\nHi\n")
	mustWrite(filepath.Join(tmp, "Big.Buck.Bunny.2008.es.vtt"), "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHola\n")
	mustWrite(filepath.Join(subDir, "Interstellar_[1080p].mkv"), "fake-mkv-bytes")
	mustWrite(filepath.Join(tmp, "notes.txt"), "ignore me")
	mustWrite(filepath.Join(hiddenDir, "secret.mp4"), "ignore hidden")

	scanner, err := NewScanner(tmp)
	if err != nil {
		t.Fatalf("NewScanner failed: %v", err)
	}

	videos := scanner.ListVideos()
	if len(videos) != 2 {
		t.Fatalf("expected 2 videos, got %d: %+v", len(videos), videos)
	}

	var mp4, mkv VideoItem
	for _, v := range videos {
		if v.Ext == ".mp4" {
			mp4 = v
		} else if v.Ext == ".mkv" {
			mkv = v
		}
	}
	if mp4.Title != "Big Buck Bunny 2008" {
		t.Fatalf("unexpected cleaned title: %q", mp4.Title)
	}
	if len(mp4.Subtitles) != 2 {
		t.Fatalf("expected 2 matched subtitles, got %d", len(mp4.Subtitles))
	}
	if mkv.Subtitles == nil {
		t.Fatalf("expected non-nil empty Subtitles slice for JSON array serialization")
	}
}

func TestServeVideoStreamByteRange(t *testing.T) {
	tmp := t.TempDir()
	payload := bytes.Repeat([]byte("0123456789"), 20) // 200 bytes
	videoPath := filepath.Join(tmp, "sample.mp4")
	if err := os.WriteFile(videoPath, payload, 0o644); err != nil {
		t.Fatal(err)
	}

	item := VideoItem{
		ID:        "abc123",
		FileName:  "sample.mp4",
		Ext:       ".mp4",
		SizeBytes: int64(len(payload)),
		FilePath:  videoPath,
	}

	req := httptest.NewRequest(http.MethodGet, "/api/stream/abc123", nil)
	req.Header.Set("Range", "bytes=10-29")
	rec := httptest.NewRecorder()
	ServeVideoStream(rec, req, item)

	if rec.Code != http.StatusPartialContent {
		t.Fatalf("expected 206 Partial Content, got %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "video/mp4" {
		t.Fatalf("expected video/mp4 Content-Type, got %q", ct)
	}
	if cr := rec.Header().Get("Content-Range"); cr != "bytes 10-29/200" {
		t.Fatalf("expected Content-Range bytes 10-29/200, got %q", cr)
	}
	if got := rec.Body.Bytes(); !bytes.Equal(got, payload[10:30]) {
		t.Fatalf("range body mismatch: got %q", got)
	}
}
