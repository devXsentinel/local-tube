package media

// SubtitleTrack represents an auto-detected subtitle file associated with a video.
type SubtitleTrack struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Language string `json:"language"`
	Format   string `json:"format"`
	FilePath string `json:"-"`
}

// VideoItem represents a discovered video file in the media library.
type VideoItem struct {
	ID             string          `json:"id"`
	Title          string          `json:"title"`
	FileName       string          `json:"fileName"`
	RelPath        string          `json:"relPath"`
	Folder         string          `json:"folder"`
	Ext            string          `json:"ext"`
	SizeBytes      int64           `json:"sizeBytes"`
	DurationSec    float64         `json:"durationSec,omitempty"`
	Width          int             `json:"width,omitempty"`
	Height         int             `json:"height,omitempty"`
	Resolution     string          `json:"resolution,omitempty"`
	VideoCodec     string          `json:"videoCodec,omitempty"`
	AudioCodec     string          `json:"audioCodec,omitempty"`
	NeedsTranscode bool            `json:"needsTranscode,omitempty"`
	Subtitles      []SubtitleTrack `json:"subtitles"`
	FilePath       string          `json:"-"`
}

// Capabilities describes optional host binary support (ffmpeg/ffprobe).
type Capabilities struct {
	FFmpegAvailable  bool `json:"ffmpegAvailable"`
	FFprobeAvailable bool `json:"ffprobeAvailable"`
}
