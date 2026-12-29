package media

import (
	"context"
	"crypto/sha1"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var supportedVideoExts = map[string]bool{
	".mp4":  true,
	".webm": true,
	".mkv":  true,
	".mov":  true,
	".m4v":  true,
}

var supportedSubExts = map[string]bool{
	".srt": true,
	".vtt": true,
}

var bracketReleaseTagRe = regexp.MustCompile(`(?i)\s*[\[(](?:1080p|720p|480p|2160p|4k|x264|x265|h264|h265|hevc|web-?dl|webrip|bluray|brrip|aac|ac3|dts|hdr|10bit)[^)\]]*[\])]`)
var multiSpaceRe = regexp.MustCompile(`\s{2,}`)

var langDisplayNames = map[string]string{
	"en": "English", "eng": "English", "english": "English",
	"es": "Spanish", "spa": "Spanish", "spanish": "Spanish",
	"fr": "French", "fra": "French", "fre": "French", "french": "French",
	"de": "German", "deu": "German", "ger": "German", "german": "German",
	"hi": "Hindi", "hin": "Hindi", "hindi": "Hindi",
	"ja": "Japanese", "jpn": "Japanese", "japanese": "Japanese",
	"ko": "Korean", "kor": "Korean", "korean": "Korean",
	"zh": "Chinese", "zho": "Chinese", "chi": "Chinese",
	"pt": "Portuguese", "por": "Portuguese",
	"it": "Italian", "ita": "Italian",
	"ru": "Russian", "rus": "Russian",
	"ar": "Arabic", "ara": "Arabic",
}

// DirEntry represents a browsable directory for the host web folder picker.
type DirEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

// Scanner indexes local video files and matching subtitles in a directory tree.
type Scanner struct {
	mu         sync.RWMutex
	rootDir    string
	videos     []VideoItem
	byID       map[string]VideoItem
	subByID    map[string]SubtitleTrack
	hasFFmpeg  bool
	hasFFprobe bool
}

// NewScanner initializes a media scanner and probes for optional ffmpeg/ffprobe binaries.
func NewScanner(rootDir string) (*Scanner, error) {
	_, ffmpegErr := exec.LookPath("ffmpeg")
	_, ffprobeErr := exec.LookPath("ffprobe")

	s := &Scanner{
		videos:     make([]VideoItem, 0),
		byID:       make(map[string]VideoItem),
		subByID:    make(map[string]SubtitleTrack),
		hasFFmpeg:  ffmpegErr == nil,
		hasFFprobe: ffprobeErr == nil,
	}

	if strings.TrimSpace(rootDir) != "" {
		if err := s.SetRoot(rootDir); err != nil {
			return nil, err
		}
	}
	return s, nil
}

// Capabilities reports detected ffmpeg/ffprobe availability.
func (s *Scanner) Capabilities() Capabilities {
	return Capabilities{
		FFmpegAvailable:  s.hasFFmpeg,
		FFprobeAvailable: s.hasFFprobe,
	}
}

// RootDir returns the currently configured media directory, or empty if none is set yet.
func (s *Scanner) RootDir() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.rootDir
}

// SetRoot validates and switches the media directory and runs an immediate scan.
func (s *Scanner) SetRoot(dir string) error {
	cleaned := strings.TrimSpace(dir)
	if cleaned == "" {
		return errors.New("directory path cannot be empty")
	}
	absDir, err := filepath.Abs(cleaned)
	if err != nil {
		return fmt.Errorf("invalid directory path: %w", err)
	}
	info, err := os.Stat(absDir)
	if err != nil {
		return fmt.Errorf("cannot access directory: %w", err)
	}
	if !info.IsDir() {
		return fmt.Errorf("%q is not a directory", absDir)
	}

	s.mu.Lock()
	s.rootDir = absDir
	s.mu.Unlock()

	return s.Scan()
}

// Scan walks the configured root directory and refreshes the video/subtitle index.
func (s *Scanner) Scan() error {
	s.mu.RLock()
	root := s.rootDir
	s.mu.RUnlock()

	if root == "" {
		return nil
	}

	type rawSub struct {
		name string
		ext  string
		path string
	}
	type rawVideo struct {
		dir     string
		relPath string
		folder  string
		name    string
		stem    string
		ext     string
		path    string
		size    int64
	}

	subsByDir := make(map[string][]rawSub)
	var rawVideos []rawVideo

	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil // Skip unreadable entries without failing the whole scan.
		}
		name := d.Name()
		if p != root && strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}

		ext := strings.ToLower(filepath.Ext(name))
		dir := filepath.Dir(p)
		if supportedSubExts[ext] {
			subsByDir[dir] = append(subsByDir[dir], rawSub{
				name: name,
				ext:  ext,
				path: p,
			})
			return nil
		}
		if !supportedVideoExts[ext] {
			return nil
		}

		info, err := d.Info()
		if err != nil {
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			rel = name
		}
		relSlash := filepath.ToSlash(rel)
		folderSlash := filepath.ToSlash(filepath.Dir(rel))
		if folderSlash == "." {
			folderSlash = ""
		}

		stem := strings.TrimSuffix(name, filepath.Ext(name))
		rawVideos = append(rawVideos, rawVideo{
			dir:     dir,
			relPath: relSlash,
			folder:  folderSlash,
			name:    name,
			stem:    stem,
			ext:     ext,
			path:    p,
			size:    info.Size(),
		})
		return nil
	})
	if err != nil {
		return err
	}

	items := make([]VideoItem, len(rawVideos))
	subMap := make(map[string]SubtitleTrack)

	for i, rv := range rawVideos {
		videoID := stableID(rv.relPath)
		tracks := make([]SubtitleTrack, 0)

		stemLower := strings.ToLower(rv.stem)
		for _, sub := range subsByDir[rv.dir] {
			subStem := strings.TrimSuffix(sub.name, filepath.Ext(sub.name))
			subStemLower := strings.ToLower(subStem)

			matched := false
			langSuffix := ""
			if subStemLower == stemLower {
				matched = true
			} else if strings.HasPrefix(subStemLower, stemLower) {
				rest := subStem[len(rv.stem):]
				if len(rest) > 1 && (rest[0] == '.' || rest[0] == '_' || rest[0] == '-') {
					matched = true
					langSuffix = strings.TrimSpace(rest[1:])
				}
			}
			if !matched {
				continue
			}

			relSub, err := filepath.Rel(root, sub.path)
			if err != nil {
				relSub = sub.name
			}
			subID := stableID(filepath.ToSlash(relSub))
			label, lang := formatSubtitleMeta(langSuffix)
			track := SubtitleTrack{
				ID:       subID,
				Label:    label,
				Language: lang,
				Format:   strings.TrimPrefix(sub.ext, "."),
				FilePath: sub.path,
			}
			tracks = append(tracks, track)
			subMap[subID] = track
		}

		sort.Slice(tracks, func(a, b int) bool {
			return tracks[a].Label < tracks[b].Label
		})

		items[i] = VideoItem{
			ID:             videoID,
			Title:          CleanTitle(rv.name),
			FileName:       rv.name,
			RelPath:        rv.relPath,
			Folder:         rv.folder,
			Ext:            rv.ext,
			SizeBytes:      rv.size,
			NeedsTranscode: rv.ext == ".mkv",
			Subtitles:      tracks,
			FilePath:       rv.path,
		}
	}

	// Probe duration/resolution/codecs with a bounded worker pool.
	s.probeAll(items)

	sort.Slice(items, func(i, j int) bool {
		return strings.ToLower(items[i].RelPath) < strings.ToLower(items[j].RelPath)
	})

	byID := make(map[string]VideoItem, len(items))
	for _, item := range items {
		byID[item.ID] = item
	}

	s.mu.Lock()
	s.videos = items
	s.byID = byID
	s.subByID = subMap
	s.mu.Unlock()

	return nil
}

func (s *Scanner) probeAll(items []VideoItem) {
	if len(items) == 0 {
		return
	}
	workers := 4
	if len(items) < workers {
		workers = len(items)
	}
	jobs := make(chan int, len(items))
	for i := range items {
		jobs <- i
	}
	close(jobs)

	var wg sync.WaitGroup
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				s.probeItem(&items[idx])
			}
		}()
	}
	wg.Wait()
}

func (s *Scanner) probeItem(item *VideoItem) {
	if s.hasFFprobe {
		if probeWithFFprobe(item) {
			return
		}
	}
	// Pure-Go fallback: parse MP4/M4V/MOV mvhd duration without external dependencies.
	if item.Ext == ".mp4" || item.Ext == ".m4v" || item.Ext == ".mov" {
		if dur, ok := readMP4Duration(item.FilePath); ok {
			item.DurationSec = dur
		}
	}
}

type ffprobeOutput struct {
	Format struct {
		Duration string `json:"duration"`
	} `json:"format"`
	Streams []struct {
		CodecType string `json:"codec_type"`
		CodecName string `json:"codec_name"`
		Width     int    `json:"width"`
		Height    int    `json:"height"`
	} `json:"streams"`
}

func probeWithFFprobe(item *VideoItem) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()

	cmd := exec.CommandContext(ctx, "ffprobe",
		"-v", "quiet",
		"-print_format", "json",
		"-show_format",
		"-show_streams",
		item.FilePath,
	)
	out, err := cmd.Output()
	if err != nil {
		return false
	}

	var parsed ffprobeOutput
	if err := json.Unmarshal(out, &parsed); err != nil {
		return false
	}

	if parsed.Format.Duration != "" {
		if d, err := strconv.ParseFloat(parsed.Format.Duration, 64); err == nil && d > 0 {
			item.DurationSec = d
		}
	}

	for _, st := range parsed.Streams {
		switch st.CodecType {
		case "video":
			if item.VideoCodec == "" {
				item.VideoCodec = strings.ToLower(st.CodecName)
				item.Width = st.Width
				item.Height = st.Height
				item.Resolution = formatResolution(st.Width, st.Height)
			}
		case "audio":
			if item.AudioCodec == "" {
				item.AudioCodec = strings.ToLower(st.CodecName)
			}
		}
	}

	item.NeedsTranscode = isLikelyIncompatible(item.Ext, item.VideoCodec, item.AudioCodec)
	return true
}

func isLikelyIncompatible(ext, vCodec, aCodec string) bool {
	switch vCodec {
	case "hevc", "h265", "mpeg2video", "mpeg4", "vc1", "wmv3":
		return true
	}
	switch aCodec {
	case "ac3", "eac3", "dts", "truehd", "mlp", "mp2", "wmav2":
		return true
	}
	if ext == ".mkv" && vCodec == "" {
		return true
	}
	return false
}

func formatResolution(w, h int) string {
	switch {
	case h >= 2100 || w >= 3800:
		return "4K"
	case h >= 1000 || w >= 1900:
		return "1080p"
	case h >= 700 || w >= 1260:
		return "720p"
	case h >= 460:
		return "480p"
	case w > 0 && h > 0:
		return fmt.Sprintf("%dx%d", w, h)
	default:
		return ""
	}
}

// readMP4Duration reads the top-level moov/mvhd atom in MP4/MOV files to extract duration in seconds.
func readMP4Duration(path string) (float64, bool) {
	f, err := os.Open(path)
	if err != nil {
		return 0, false
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil {
		return 0, false
	}
	return scanMP4Atoms(f, 0, stat.Size(), 0)
}

func scanMP4Atoms(r io.ReadSeeker, offset, end int64, depth int) (float64, bool) {
	if depth > 4 {
		return 0, false
	}
	var hdr [8]byte
	pos := offset
	for pos+8 <= end {
		if _, err := r.Seek(pos, io.SeekStart); err != nil {
			return 0, false
		}
		if _, err := io.ReadFull(r, hdr[:]); err != nil {
			return 0, false
		}
		size := int64(binary.BigEndian.Uint32(hdr[0:4]))
		atomType := string(hdr[4:8])
		headerLen := int64(8)

		if size == 1 {
			var extSize [8]byte
			if _, err := io.ReadFull(r, extSize[:]); err != nil {
				return 0, false
			}
			size = int64(binary.BigEndian.Uint64(extSize[:]))
			headerLen = 16
		} else if size == 0 {
			size = end - pos
		}
		if size < headerLen || pos+size > end {
			return 0, false
		}

		if atomType == "moov" {
			return scanMP4Atoms(r, pos+headerLen, pos+size, depth+1)
		}
		if atomType == "mvhd" {
			payloadSize := size - headerLen
			if payloadSize < 20 {
				return 0, false
			}
			var buf [32]byte
			toRead := int64(len(buf))
			if payloadSize < toRead {
				toRead = payloadSize
			}
			if _, err := io.ReadFull(r, buf[:toRead]); err != nil {
				return 0, false
			}
			version := buf[0]
			if version == 0 && toRead >= 20 {
				timescale := binary.BigEndian.Uint32(buf[12:16])
				duration := binary.BigEndian.Uint32(buf[16:20])
				if timescale > 0 {
					return float64(duration) / float64(timescale), true
				}
			} else if version == 1 && toRead >= 32 {
				timescale := binary.BigEndian.Uint32(buf[20:24])
				duration := binary.BigEndian.Uint64(buf[24:32])
				if timescale > 0 {
					return float64(duration) / float64(timescale), true
				}
			}
			return 0, false
		}
		pos += size
	}
	return 0, false
}

// ListVideos returns a snapshot copy of all scanned videos.
func (s *Scanner) ListVideos() []VideoItem {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]VideoItem, len(s.videos))
	copy(out, s.videos)
	return out
}

// GetVideo looks up a video by ID.
func (s *Scanner) GetVideo(id string) (VideoItem, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	v, ok := s.byID[id]
	return v, ok
}

// GetSubtitle looks up a subtitle track by ID.
func (s *Scanner) GetSubtitle(id string) (SubtitleTrack, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	sub, ok := s.subByID[id]
	return sub, ok
}

// CleanTitle formats a raw filename into a clean, readable display title.
func CleanTitle(filename string) string {
	stem := strings.TrimSuffix(filename, filepath.Ext(filename))
	cleaned := bracketReleaseTagRe.ReplaceAllString(stem, " ")
	cleaned = strings.NewReplacer(".", " ", "_", " ").Replace(cleaned)
	cleaned = multiSpaceRe.ReplaceAllString(cleaned, " ")
	cleaned = strings.TrimSpace(cleaned)
	if cleaned == "" {
		return stem
	}
	return cleaned
}

func formatSubtitleMeta(suffix string) (label, lang string) {
	if suffix == "" {
		return "Subtitles", "en"
	}
	lower := strings.ToLower(suffix)
	if name, ok := langDisplayNames[lower]; ok {
		if len(lower) > 2 {
			return name, lower[:2]
		}
		return name, lower
	}
	return strings.ToUpper(suffix), lower
}

func stableID(key string) string {
	sum := sha1.Sum([]byte(key))
	return hex.EncodeToString(sum[:6])
}

// BrowseDirectories lists subdirectories for the host web folder-picker UI.
func BrowseDirectories(dir string) (current string, parent string, dirs []DirEntry, err error) {
	target := strings.TrimSpace(dir)
	if target == "" {
		home, homeErr := os.UserHomeDir()
		if homeErr == nil && home != "" {
			target = home
		} else {
			target, _ = os.Getwd()
		}
	}

	abs, err := filepath.Abs(target)
	if err != nil {
		return "", "", nil, err
	}

	entries, err := os.ReadDir(abs)
	if err != nil {
		return "", "", nil, err
	}

	dirs = make([]DirEntry, 0)
	for _, e := range entries {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		dirs = append(dirs, DirEntry{
			Name: e.Name(),
			Path: filepath.Join(abs, e.Name()),
		})
	}
	sort.Slice(dirs, func(i, j int) bool {
		return strings.ToLower(dirs[i].Name) < strings.ToLower(dirs[j].Name)
	})

	p := filepath.Dir(abs)
	if p == abs {
		p = ""
		// On Windows, offer drive letters when at root? Keeping parent empty is standard.
		if runtime.GOOS == "windows" {
			p = ""
		}
	}
	return abs, p, dirs, nil
}
