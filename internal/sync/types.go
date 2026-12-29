package sync

// PlaybackState is the server-authoritative state of the active watch party.
type PlaybackState struct {
	VideoID           string  `json:"videoId"`
	IsPlaying         bool    `json:"isPlaying"`
	Buffering         bool    `json:"buffering,omitempty"`
	CurrentTime       float64 `json:"currentTime"`
	PlaybackRate      float64 `json:"playbackRate"`
	UpdatedAtServerMs int64   `json:"updatedAtServerMs"`
}

// RoomSettings controls host-only permissions, room lock, and directory state.
type RoomSettings struct {
	HostOnly  bool   `json:"hostOnly"`
	Locked    bool   `json:"locked"`
	PinNeeded bool   `json:"pinNeeded"`
	MediaDir  string `json:"mediaDir"`
}

// Viewer represents a connected participant in the room.
type Viewer struct {
	ID       string `json:"id"`
	Nickname string `json:"nickname"`
	IsHost   bool   `json:"isHost"`
	Color    string `json:"color"`
	JoinedAt int64  `json:"joinedAt"`
}

// ChatMessage represents a user chat message or system join/leave notification.
type ChatMessage struct {
	ID        string `json:"id"`
	SenderID  string `json:"senderId,omitempty"`
	Nickname  string `json:"nickname"`
	Text      string `json:"text"`
	IsHost    bool   `json:"isHost,omitempty"`
	IsSystem  bool   `json:"isSystem,omitempty"`
	Timestamp int64  `json:"timestamp"`
}

// ReactionEvent represents a floating emoji reaction sent by a viewer.
type ReactionEvent struct {
	ID        string `json:"id"`
	Emoji     string `json:"emoji"`
	Nickname  string `json:"nickname"`
	Timestamp int64  `json:"timestamp"`
}

// ClientMessage is an inbound WebSocket message from a browser client.
type ClientMessage struct {
	Type         string  `json:"type"`
	Action       string  `json:"action,omitempty"`
	VideoID      string  `json:"videoId,omitempty"`
	IsPlaying    *bool   `json:"isPlaying,omitempty"`
	CurrentTime  *float64 `json:"currentTime,omitempty"`
	PlaybackRate *float64 `json:"playbackRate,omitempty"`
	Index        int     `json:"index,omitempty"`
	FromIndex    int     `json:"fromIndex,omitempty"`
	ToIndex      int     `json:"toIndex,omitempty"`
	Text         string  `json:"text,omitempty"`
	Emoji        string  `json:"emoji,omitempty"`
	HostOnly     *bool   `json:"hostOnly,omitempty"`
	Locked       *bool   `json:"locked,omitempty"`
	TargetID     string  `json:"targetId,omitempty"`
	Nickname     string  `json:"nickname,omitempty"`
	ClientTimeMs int64   `json:"clientTimeMs,omitempty"`
}

// ServerMessage is an outbound WebSocket payload sent to clients.
type ServerMessage struct {
	Type         string         `json:"type"`
	Self         *Viewer        `json:"self,omitempty"`
	State        *PlaybackState `json:"state,omitempty"`
	Queue        []string       `json:"queue,omitempty"`
	Settings     *RoomSettings  `json:"settings,omitempty"`
	Viewers      []Viewer       `json:"viewers,omitempty"`
	Chat         []ChatMessage  `json:"chat,omitempty"`
	Message      *ChatMessage   `json:"message,omitempty"`
	Reaction     *ReactionEvent `json:"reaction,omitempty"`
	ServerTimeMs int64          `json:"serverTimeMs,omitempty"`
	ClientTimeMs int64          `json:"clientTimeMs,omitempty"`
	Actor        string         `json:"actor,omitempty"`
	Reason       string         `json:"reason,omitempty"`
	Error        string         `json:"error,omitempty"`
}
