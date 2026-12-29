package media

import (
	"bufio"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
)

var (
	srtTimeLineRe = regexp.MustCompile(`^(\d{1,2}:\d{2}:\d{2})[,.](\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2})[,.](\d{3})(.*)$`)
	digitsOnlyRe  = regexp.MustCompile(`^\d+$`)
	assTagRe      = regexp.MustCompile(`\{\\[^}]+\}`)
)

// SRTToVTT converts SubRip (.srt) subtitle content into WebVTT (.vtt) format on the fly.
func SRTToVTT(r io.Reader) (string, error) {
	scanner := bufio.NewScanner(r)
	// Support large subtitle lines without failing.
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)

	var out strings.Builder
	out.WriteString("WEBVTT\n\n")

	var block []string
	flushBlock := func() {
		if len(block) == 0 {
			return
		}
		startIdx := 0
		// Drop optional numeric cue sequence number if followed by a timestamp line.
		if len(block) >= 2 && digitsOnlyRe.MatchString(strings.TrimSpace(block[0])) && srtTimeLineRe.MatchString(strings.TrimSpace(block[1])) {
			startIdx = 1
		}
		for i := startIdx; i < len(block); i++ {
			line := block[i]
			if i == startIdx {
				trimmed := strings.TrimSpace(line)
				if m := srtTimeLineRe.FindStringSubmatch(trimmed); m != nil {
					startTime := padTime(m[1]) + "." + m[2]
					endTime := padTime(m[3]) + "." + m[4]
					rest := strings.TrimSpace(m[5])
					if rest != "" {
						line = fmt.Sprintf("%s --> %s %s", startTime, endTime, rest)
					} else {
						line = fmt.Sprintf("%s --> %s", startTime, endTime)
					}
				}
			} else {
				// Strip ASS/SSA positioning tags like {\an8} that confuse HTML5 cues.
				line = assTagRe.ReplaceAllString(line, "")
			}
			out.WriteString(line)
			out.WriteByte('\n')
		}
		out.WriteByte('\n')
		block = block[:0]
	}

	firstLine := true
	for scanner.Scan() {
		line := scanner.Text()
		if firstLine {
			line = strings.TrimPrefix(line, "\ufeff")
			firstLine = false
		}
		line = strings.TrimRight(line, "\r")
		if strings.TrimSpace(line) == "" {
			flushBlock()
			continue
		}
		block = append(block, line)
	}
	flushBlock()

	if err := scanner.Err(); err != nil {
		return "", err
	}
	return out.String(), nil
}

func padTime(hms string) string {
	if len(hms) == 7 { // H:MM:SS -> 0H:MM:SS
		return "0" + hms
	}
	return hms
}

// ServeSubtitle streams a .vtt file directly or converts a .srt file to WebVTT on the fly.
func ServeSubtitle(w http.ResponseWriter, r *http.Request, sub SubtitleTrack) {
	f, err := os.Open(sub.FilePath)
	if err != nil {
		http.Error(w, "subtitle file not found", http.StatusNotFound)
		return
	}
	defer f.Close()

	w.Header().Set("Content-Type", "text/vtt; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=300")

	if sub.Format == "vtt" {
		stat, err := f.Stat()
		if err != nil {
			http.Error(w, "failed to stat subtitle", http.StatusInternalServerError)
			return
		}
		http.ServeContent(w, r, sub.ID+".vtt", stat.ModTime(), f)
		return
	}

	vtt, err := SRTToVTT(f)
	if err != nil {
		http.Error(w, "failed to convert subtitle", http.StatusInternalServerError)
		return
	}
	_, _ = io.WriteString(w, vtt)
}
