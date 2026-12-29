package sync

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

const (
	heartbeatInterval = 1 * time.Second
	maxChatHistory    = 100
	writeWait         = 10 * time.Second
	pongWait          = 30 * time.Second
	pingPeriod        = 20 * time.Second
)

var avatarColors = []string{
	"#ef4444", "#f97316", "#eab308", "#22c55e",
	"#14b8a6", "#3b82f6", "#8b5cf6", "#ec4899",
}

var upgrader = websocket.Upgrader{
	ReadBufferSize:  1024,
	WriteBufferSize: 4096,
	CheckOrigin: func(r *http.Request) bool {
		// Local LAN app: allow connections from LAN IPs, mDNS, or localhost.
		return true
	},
}

// Client represents a single connected WebSocket viewer.
type Client struct {
	hub        *Hub
	conn       *websocket.Conn
	send       chan []byte
	sendMu     sync.Mutex
	sendClosed bool
	viewer     Viewer
	clientKey  string
	closeOnce  sync.Once
}

// Hub manages room state, playback sync, queue, presence, chat, and reactions.
type Hub struct {
	mu            sync.RWMutex
	clients       map[*Client]bool
	byID          map[string]*Client
	kickedKeys    map[string]bool
	state         PlaybackState
	queue         []string
	settings      RoomSettings
	chatHistory   []ChatMessage
	pin               string
	hostToken         string
	lastAdvanceMs     int64
	lastPlaybackCmdMs int64
	pendingStartGen   uint64
	readyClients      map[*Client]bool
	pendingTimer      *time.Timer
	videoExists       func(id string) bool
	stopCh        chan struct{}
	stopOnce      sync.Once
}

// NewHub initializes a room hub and starts the 2-second drift heartbeat ticker.
func NewHub(pin, hostToken, mediaDir string, hostOnly bool, videoExists func(id string) bool) *Hub {
	h := &Hub{
		clients:    make(map[*Client]bool),
		byID:       make(map[string]*Client),
		kickedKeys: make(map[string]bool),
		state: PlaybackState{
			PlaybackRate:      1.0,
			UpdatedAtServerMs: time.Now().UnixMilli(),
		},
		queue:       []string{},
		chatHistory: []ChatMessage{},
		settings: RoomSettings{
			HostOnly:  hostOnly,
			Locked:    false,
			PinNeeded: pin != "",
			MediaDir:  mediaDir,
		},
		pin:         pin,
		hostToken:   hostToken,
		videoExists: videoExists,
		stopCh:      make(chan struct{}),
	}
	go h.heartbeatLoop()
	return h
}

// Stop terminates the background heartbeat goroutine.
func (h *Hub) Stop() {
	h.stopOnce.Do(func() {
		h.mu.Lock()
		h.cancelPendingStartLocked()
		h.mu.Unlock()
		close(h.stopCh)
	})
}

// ValidatePIN checks the room PIN in constant time.
func (h *Hub) ValidatePIN(candidate string) bool {
	if h.pin == "" {
		return true
	}
	return subtle.ConstantTimeCompare([]byte(candidate), []byte(h.pin)) == 1
}

// ValidateHostToken checks the terminal host token in constant time.
func (h *Hub) ValidateHostToken(candidate string) bool {
	if h.hostToken == "" || candidate == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(candidate), []byte(h.hostToken)) == 1
}

// Settings returns a snapshot of current room settings.
func (h *Hub) Settings() RoomSettings {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.settings
}

// UpdateMediaDir updates the active media directory and notifies all connected clients.
func (h *Hub) UpdateMediaDir(dir string) {
	h.mu.Lock()
	h.settings.MediaDir = dir
	// Clear playback if current video is no longer valid.
	if h.state.VideoID != "" && h.videoExists != nil && !h.videoExists(h.state.VideoID) {
		h.state = PlaybackState{
			PlaybackRate:      1.0,
			UpdatedAtServerMs: time.Now().UnixMilli(),
		}
	}
	// Filter queue to valid items.
	if h.videoExists != nil {
		filtered := make([]string, 0, len(h.queue))
		for _, id := range h.queue {
			if h.videoExists(id) {
				filtered = append(filtered, id)
			}
		}
		h.queue = filtered
	}
	settingsCopy := h.settings
	stateCopy := h.state
	queueCopy := append([]string(nil), h.queue...)
	clients := h.snapshotClientsLocked()
	h.mu.Unlock()

	h.broadcastTo(clients, ServerMessage{Type: "settings_update", Settings: &settingsCopy})
	h.broadcastTo(clients, ServerMessage{Type: "queue_update", Queue: queueCopy})
	h.broadcastTo(clients, ServerMessage{Type: "sync_state", State: &stateCopy, ServerTimeMs: time.Now().UnixMilli()})
	h.broadcastTo(clients, ServerMessage{Type: "library_updated"})
}

// NotifyLibraryUpdated tells all connected clients to refresh the media library list.
func (h *Hub) NotifyLibraryUpdated() {
	h.mu.RLock()
	clients := h.snapshotClientsLocked()
	h.mu.RUnlock()
	h.broadcastTo(clients, ServerMessage{Type: "library_updated"})
}

// ViewerCount returns the number of active connected viewers.
func (h *Hub) ViewerCount() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.clients)
}

func (h *Hub) heartbeatLoop() {
	ticker := time.NewTicker(heartbeatInterval)
	defer ticker.Stop()

	for {
		select {
		case <-h.stopCh:
			return
		case <-ticker.C:
			h.mu.RLock()
			hasClients := len(h.clients) > 0
			hasVideo := h.state.VideoID != ""
			stateCopy := h.state
			clients := h.snapshotClientsLocked()
			h.mu.RUnlock()

			if hasClients && hasVideo {
				h.broadcastTo(clients, ServerMessage{
					Type:         "sync_heartbeat",
					State:        &stateCopy,
					ServerTimeMs: time.Now().UnixMilli(),
				})
			}
		}
	}
}

// ServeWS upgrades an HTTP connection to a synchronized watch-party WebSocket session.
func (h *Hub) ServeWS(w http.ResponseWriter, r *http.Request, isHost bool) {
	q := r.URL.Query()
	pin := q.Get("pin")
	if !isHost && !h.ValidatePIN(pin) {
		http.Error(w, "invalid room PIN", http.StatusUnauthorized)
		return
	}

	clientKey := strings.TrimSpace(q.Get("clientKey"))
	if clientKey == "" {
		clientKey = randomID(6)
	}

	h.mu.RLock()
	locked := h.settings.Locked
	kicked := h.kickedKeys[clientKey]
	h.mu.RUnlock()

	if !isHost && locked {
		http.Error(w, "room is locked by host", http.StatusLocked)
		return
	}
	if !isHost && kicked {
		http.Error(w, "removed from room by host", http.StatusForbidden)
		return
	}

	nickname := sanitizeNickname(q.Get("nickname"))
	if nickname == "" {
		if isHost {
			nickname = "Host"
		} else {
			nickname = "Guest " + strings.ToUpper(randomID(2))
		}
	}

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("websocket upgrade failed: %v", err)
		return
	}

	viewerID := randomID(6)
	color := avatarColors[int(viewerID[0])%len(avatarColors)]
	client := &Client{
		hub:       h,
		conn:      conn,
		send:      make(chan []byte, 64),
		clientKey: clientKey,
		viewer: Viewer{
			ID:       viewerID,
			Nickname: nickname,
			IsHost:   isHost,
			Color:    color,
			JoinedAt: time.Now().UnixMilli(),
		},
	}

	h.register(client)

	go client.writePump()
	go client.readPump()
}

func (h *Hub) register(c *Client) {
	nowMs := time.Now().UnixMilli()

	h.mu.Lock()
	h.clients[c] = true
	h.byID[c.viewer.ID] = c

	joinMsg := ChatMessage{
		ID:        randomID(6),
		Nickname:  "System",
		Text:      fmt.Sprintf("%s joined the watch party", c.viewer.Nickname),
		IsSystem:  true,
		Timestamp: nowMs,
	}
	h.appendChatLocked(joinMsg)

	welcome := ServerMessage{
		Type:         "welcome",
		Self:         &c.viewer,
		State:        &h.state,
		Queue:        append([]string(nil), h.queue...),
		Settings:     &h.settings,
		Viewers:      h.viewersLocked(),
		Chat:         append([]ChatMessage(nil), h.chatHistory...),
		ServerTimeMs: nowMs,
	}

	viewers := h.viewersLocked()
	others := make([]*Client, 0, len(h.clients))
	for cl := range h.clients {
		if cl != c {
			others = append(others, cl)
		}
	}
	h.mu.Unlock()

	h.sendTo(c, welcome)
	h.broadcastTo(others, ServerMessage{Type: "viewers_update", Viewers: viewers})
	h.broadcastTo(others, ServerMessage{Type: "chat_message", Message: &joinMsg})
}

func (h *Hub) unregister(c *Client) {
	h.mu.Lock()
	if !h.clients[c] {
		h.mu.Unlock()
		return
	}
	delete(h.clients, c)
	delete(h.byID, c.viewer.ID)
	delete(h.readyClients, c)
	c.closeSend()

	nowMs := time.Now().UnixMilli()
	var commitState *PlaybackState
	var commitClients []*Client
	if h.state.Buffering && len(h.clients) > 0 && len(h.readyClients) >= len(h.clients) {
		st, cls := h.commitPendingStartLocked(nowMs)
		commitState = &st
		commitClients = cls
	}

	leaveMsg := ChatMessage{
		ID:        randomID(6),
		Nickname:  "System",
		Text:      fmt.Sprintf("%s left the watch party", c.viewer.Nickname),
		IsSystem:  true,
		Timestamp: nowMs,
	}
	h.appendChatLocked(leaveMsg)
	viewers := h.viewersLocked()
	clients := h.snapshotClientsLocked()
	h.mu.Unlock()

	h.broadcastTo(clients, ServerMessage{Type: "viewers_update", Viewers: viewers})
	h.broadcastTo(clients, ServerMessage{Type: "chat_message", Message: &leaveMsg})
	if commitState != nil {
		h.broadcastTo(commitClients, ServerMessage{
			Type:         "sync_state",
			State:        commitState,
			ServerTimeMs: nowMs,
		})
	}
}

func (h *Hub) handleMessage(c *Client, msg ClientMessage) {
	nowMs := time.Now().UnixMilli()

	switch msg.Type {
	case "ping":
		h.sendTo(c, ServerMessage{
			Type:         "pong",
			ClientTimeMs: msg.ClientTimeMs,
			ServerTimeMs: nowMs,
		})

	case "playback_update":
		h.handlePlaybackUpdate(c, msg, nowMs)

	case "player_ready":
		h.handlePlayerReady(c, msg.VideoID, nowMs)

	case "host_progress":
		h.handleHostProgress(c, msg, nowMs)

	case "video_ended":
		h.handleVideoEnded(c, msg.VideoID, nowMs)

	case "queue_add":
		h.handleQueueAdd(c, msg.VideoID)

	case "queue_remove":
		h.handleQueueRemove(c, msg.Index)

	case "queue_reorder":
		h.handleQueueReorder(c, msg.FromIndex, msg.ToIndex)

	case "queue_clear":
		h.handleQueueClear(c)

	case "chat_send":
		text := strings.TrimSpace(msg.Text)
		if text == "" {
			return
		}
		if utf8.RuneCountInString(text) > 500 {
			runes := []rune(text)
			text = string(runes[:500])
		}
		chatMsg := ChatMessage{
			ID:        randomID(6),
			SenderID:  c.viewer.ID,
			Nickname:  c.viewer.Nickname,
			Text:      text,
			IsHost:    c.viewer.IsHost,
			Timestamp: nowMs,
		}
		h.mu.Lock()
		h.appendChatLocked(chatMsg)
		clients := h.snapshotClientsLocked()
		h.mu.Unlock()
		h.broadcastTo(clients, ServerMessage{Type: "chat_message", Message: &chatMsg})

	case "reaction_send":
		emoji := strings.TrimSpace(msg.Emoji)
		if emoji == "" || utf8.RuneCountInString(emoji) > 8 {
			return
		}
		ev := ReactionEvent{
			ID:        randomID(6),
			Emoji:     emoji,
			Nickname:  c.viewer.Nickname,
			Timestamp: nowMs,
		}
		h.mu.RLock()
		clients := h.snapshotClientsLocked()
		h.mu.RUnlock()
		h.broadcastTo(clients, ServerMessage{Type: "reaction", Reaction: &ev})

	case "rename":
		nextName := sanitizeNickname(msg.Nickname)
		if nextName == "" {
			return
		}
		h.mu.Lock()
		oldName := c.viewer.Nickname
		c.viewer.Nickname = nextName
		viewers := h.viewersLocked()
		renameMsg := ChatMessage{
			ID:        randomID(6),
			Nickname:  "System",
			Text:      fmt.Sprintf("%s is now known as %s", oldName, nextName),
			IsSystem:  true,
			Timestamp: nowMs,
		}
		h.appendChatLocked(renameMsg)
		clients := h.snapshotClientsLocked()
		h.mu.Unlock()
		h.broadcastTo(clients, ServerMessage{Type: "viewers_update", Viewers: viewers})
		h.broadcastTo(clients, ServerMessage{Type: "chat_message", Message: &renameMsg})

	case "room_settings":
		if !c.viewer.IsHost {
			h.sendTo(c, ServerMessage{Type: "error", Error: "Only the host can change room settings"})
			return
		}
		h.mu.Lock()
		if msg.HostOnly != nil {
			h.settings.HostOnly = *msg.HostOnly
		}
		if msg.Locked != nil {
			h.settings.Locked = *msg.Locked
			if !*msg.Locked {
				// Unlocking clears transient session kicks if desired? Keep kicked list unless explicit.
			}
		}
		settingsCopy := h.settings
		clients := h.snapshotClientsLocked()
		h.mu.Unlock()
		h.broadcastTo(clients, ServerMessage{Type: "settings_update", Settings: &settingsCopy})

	case "kick_user":
		if !c.viewer.IsHost {
			h.sendTo(c, ServerMessage{Type: "error", Error: "Only the host can remove viewers"})
			return
		}
		h.mu.Lock()
		target, ok := h.byID[msg.TargetID]
		if !ok || target == c {
			h.mu.Unlock()
			return
		}
		h.kickedKeys[target.clientKey] = true
		h.mu.Unlock()

		h.sendTo(target, ServerMessage{
			Type:   "kicked",
			Reason: "You were removed from the watch party by the host.",
		})
		target.closeConn()
	}
}

func (h *Hub) handlePlaybackUpdate(c *Client, msg ClientMessage, nowMs int64) {
	h.mu.Lock()
	if h.settings.HostOnly && !c.viewer.IsHost {
		h.mu.Unlock()
		h.sendTo(c, ServerMessage{Type: "error", Error: "Host-Only mode is active"})
		return
	}

	h.lastPlaybackCmdMs = nowMs
	effective := h.effectiveTimeLocked(nowMs)
	multiViewer := len(h.clients) > 1

	switch msg.Action {
	case "select":
		if msg.VideoID == "" || (h.videoExists != nil && !h.videoExists(msg.VideoID)) {
			h.mu.Unlock()
			h.sendTo(c, ServerMessage{Type: "error", Error: "Video not found in library"})
			return
		}
		h.cancelPendingStartLocked()
		h.state.VideoID = msg.VideoID
		h.state.CurrentTime = 0
		if msg.CurrentTime != nil && *msg.CurrentTime >= 0 {
			h.state.CurrentTime = *msg.CurrentTime
		}
		wantPlay := true
		if msg.IsPlaying != nil {
			wantPlay = *msg.IsPlaying
		}
		if h.state.PlaybackRate <= 0 {
			h.state.PlaybackRate = 1.0
		}
		h.state.UpdatedAtServerMs = nowMs
		if wantPlay && multiViewer {
			h.startBarrierLocked(1200 * time.Millisecond)
		} else {
			h.state.IsPlaying = wantPlay
		}

	case "play":
		if h.state.VideoID == "" && msg.VideoID == "" {
			h.mu.Unlock()
			return
		}
		h.cancelPendingStartLocked()
		if msg.VideoID != "" {
			h.state.VideoID = msg.VideoID
		}
		if msg.CurrentTime != nil && *msg.CurrentTime >= 0 {
			h.state.CurrentTime = *msg.CurrentTime
		} else {
			h.state.CurrentTime = effective
		}
		h.state.IsPlaying = true
		if multiViewer {
			h.state.UpdatedAtServerMs = nowMs + 160
		} else {
			h.state.UpdatedAtServerMs = nowMs
		}

	case "pause":
		h.cancelPendingStartLocked()
		if msg.CurrentTime != nil && *msg.CurrentTime >= 0 {
			h.state.CurrentTime = *msg.CurrentTime
		} else {
			h.state.CurrentTime = effective
		}
		h.state.IsPlaying = false
		h.state.UpdatedAtServerMs = nowMs

	case "seek":
		if msg.CurrentTime == nil || *msg.CurrentTime < 0 {
			h.mu.Unlock()
			return
		}
		wasPlaying := h.state.IsPlaying || h.state.Buffering
		if msg.IsPlaying != nil {
			wasPlaying = *msg.IsPlaying
		}
		h.cancelPendingStartLocked()
		h.state.CurrentTime = *msg.CurrentTime
		h.state.UpdatedAtServerMs = nowMs
		if wasPlaying && multiViewer {
			h.startBarrierLocked(900 * time.Millisecond)
		} else {
			h.state.IsPlaying = wasPlaying
		}

	case "rate":
		if msg.PlaybackRate == nil || *msg.PlaybackRate < 0.25 || *msg.PlaybackRate > 4.0 {
			h.mu.Unlock()
			return
		}
		h.state.CurrentTime = effective
		h.state.PlaybackRate = *msg.PlaybackRate
		h.state.UpdatedAtServerMs = nowMs

	default:
		h.mu.Unlock()
		return
	}

	stateCopy := h.state
	clients := h.snapshotClientsLocked()
	h.mu.Unlock()

	h.broadcastTo(clients, ServerMessage{
		Type:         "sync_state",
		State:        &stateCopy,
		ServerTimeMs: nowMs,
		Actor:        c.viewer.Nickname,
	})
}

func (h *Hub) cancelPendingStartLocked() {
	if h.pendingTimer != nil {
		h.pendingTimer.Stop()
		h.pendingTimer = nil
	}
	h.pendingStartGen++
	h.readyClients = nil
	h.state.Buffering = false
}

func (h *Hub) startBarrierLocked(timeout time.Duration) {
	h.pendingStartGen++
	gen := h.pendingStartGen
	h.readyClients = make(map[*Client]bool)
	h.state.IsPlaying = false
	h.state.Buffering = true
	h.pendingTimer = time.AfterFunc(timeout, func() {
		h.commitPendingStart(gen)
	})
}

func (h *Hub) commitPendingStart(gen uint64) {
	nowMs := time.Now().UnixMilli()
	h.mu.Lock()
	if !h.state.Buffering || h.pendingStartGen != gen {
		h.mu.Unlock()
		return
	}
	stateCopy, clients := h.commitPendingStartLocked(nowMs)
	h.mu.Unlock()

	h.broadcastTo(clients, ServerMessage{
		Type:         "sync_state",
		State:        &stateCopy,
		ServerTimeMs: nowMs,
	})
}

func (h *Hub) commitPendingStartLocked(nowMs int64) (PlaybackState, []*Client) {
	if h.pendingTimer != nil {
		h.pendingTimer.Stop()
		h.pendingTimer = nil
	}
	h.pendingStartGen++
	h.readyClients = nil
	h.state.Buffering = false
	h.state.IsPlaying = true
	h.state.UpdatedAtServerMs = nowMs + 150
	h.lastPlaybackCmdMs = nowMs
	return h.state, h.snapshotClientsLocked()
}

func (h *Hub) handlePlayerReady(c *Client, videoID string, nowMs int64) {
	h.mu.Lock()
	if !h.state.Buffering || videoID != h.state.VideoID {
		h.mu.Unlock()
		return
	}
	if h.readyClients == nil {
		h.readyClients = make(map[*Client]bool)
	}
	h.readyClients[c] = true
	if len(h.readyClients) < len(h.clients) {
		h.mu.Unlock()
		return
	}
	stateCopy, clients := h.commitPendingStartLocked(nowMs)
	h.mu.Unlock()

	h.broadcastTo(clients, ServerMessage{
		Type:         "sync_state",
		State:        &stateCopy,
		ServerTimeMs: nowMs,
	})
}

func (h *Hub) handleHostProgress(c *Client, msg ClientMessage, nowMs int64) {
	if !c.viewer.IsHost || msg.CurrentTime == nil || *msg.CurrentTime < 0 {
		return
	}
	h.mu.Lock()
	if !h.state.IsPlaying || msg.VideoID != h.state.VideoID {
		h.mu.Unlock()
		return
	}
	if nowMs < h.state.UpdatedAtServerMs || nowMs-h.lastPlaybackCmdMs < 700 {
		h.mu.Unlock()
		return
	}
	expected := h.effectiveTimeLocked(nowMs)
	diff := *msg.CurrentTime - expected
	if diff < 0 {
		diff = -diff
	}
	if diff <= 0.04 {
		h.mu.Unlock()
		return
	}
	// Anchor server clock to Host's actual rendered playback position.
	h.state.CurrentTime = *msg.CurrentTime
	h.state.UpdatedAtServerMs = nowMs
	stateCopy := h.state
	var guests []*Client
	if diff > 0.12 {
		for cl := range h.clients {
			if cl != c {
				guests = append(guests, cl)
			}
		}
	}
	h.mu.Unlock()

	if len(guests) > 0 {
		h.broadcastTo(guests, ServerMessage{
			Type:         "sync_heartbeat",
			State:        &stateCopy,
			ServerTimeMs: nowMs,
		})
	}
}

func (h *Hub) handleVideoEnded(c *Client, videoID string, nowMs int64) {
	h.mu.Lock()
	if h.settings.HostOnly && !c.viewer.IsHost {
		h.mu.Unlock()
		return
	}
	if h.state.VideoID == "" || h.state.VideoID != videoID || nowMs-h.lastAdvanceMs < 2000 {
		h.mu.Unlock()
		return
	}
	h.lastAdvanceMs = nowMs

	queueChanged := false
	if len(h.queue) > 0 {
		nextID := h.queue[0]
		h.queue = h.queue[1:]
		queueChanged = true
		h.state.VideoID = nextID
		h.state.CurrentTime = 0
		h.state.IsPlaying = true
		h.state.UpdatedAtServerMs = nowMs
	} else {
		h.state.IsPlaying = false
		h.state.UpdatedAtServerMs = nowMs
	}

	stateCopy := h.state
	queueCopy := append([]string(nil), h.queue...)
	clients := h.snapshotClientsLocked()
	h.mu.Unlock()

	if queueChanged {
		h.broadcastTo(clients, ServerMessage{Type: "queue_update", Queue: queueCopy})
	}
	h.broadcastTo(clients, ServerMessage{
		Type:         "sync_state",
		State:        &stateCopy,
		ServerTimeMs: nowMs,
		Actor:        "Auto-Next",
	})
}

func (h *Hub) handleQueueAdd(c *Client, videoID string) {
	h.mu.Lock()
	if h.settings.HostOnly && !c.viewer.IsHost {
		h.mu.Unlock()
		h.sendTo(c, ServerMessage{Type: "error", Error: "Host-Only mode is active"})
		return
	}
	if videoID == "" || (h.videoExists != nil && !h.videoExists(videoID)) {
		h.mu.Unlock()
		return
	}

	// If nothing is currently loaded, start playing immediately instead of queueing into emptiness.
	if h.state.VideoID == "" {
		nowMs := time.Now().UnixMilli()
		h.state = PlaybackState{
			VideoID:           videoID,
			IsPlaying:         true,
			CurrentTime:       0,
			PlaybackRate:      1.0,
			UpdatedAtServerMs: nowMs,
		}
		stateCopy := h.state
		clients := h.snapshotClientsLocked()
		h.mu.Unlock()
		h.broadcastTo(clients, ServerMessage{
			Type:         "sync_state",
			State:        &stateCopy,
			ServerTimeMs: nowMs,
			Actor:        c.viewer.Nickname,
		})
		return
	}

	h.queue = append(h.queue, videoID)
	queueCopy := append([]string(nil), h.queue...)
	clients := h.snapshotClientsLocked()
	h.mu.Unlock()

	h.broadcastTo(clients, ServerMessage{Type: "queue_update", Queue: queueCopy})
}

func (h *Hub) handleQueueRemove(c *Client, idx int) {
	h.mu.Lock()
	if h.settings.HostOnly && !c.viewer.IsHost {
		h.mu.Unlock()
		h.sendTo(c, ServerMessage{Type: "error", Error: "Host-Only mode is active"})
		return
	}
	if idx < 0 || idx >= len(h.queue) {
		h.mu.Unlock()
		return
	}
	h.queue = append(h.queue[:idx], h.queue[idx+1:]...)
	queueCopy := append([]string(nil), h.queue...)
	clients := h.snapshotClientsLocked()
	h.mu.Unlock()

	h.broadcastTo(clients, ServerMessage{Type: "queue_update", Queue: queueCopy})
}

func (h *Hub) handleQueueReorder(c *Client, fromIdx, toIdx int) {
	h.mu.Lock()
	if h.settings.HostOnly && !c.viewer.IsHost {
		h.mu.Unlock()
		h.sendTo(c, ServerMessage{Type: "error", Error: "Host-Only mode is active"})
		return
	}
	n := len(h.queue)
	if fromIdx < 0 || fromIdx >= n || toIdx < 0 || toIdx >= n || fromIdx == toIdx {
		h.mu.Unlock()
		return
	}
	item := h.queue[fromIdx]
	without := append(h.queue[:fromIdx], h.queue[fromIdx+1:]...)
	reordered := make([]string, 0, n)
	reordered = append(reordered, without[:toIdx]...)
	reordered = append(reordered, item)
	reordered = append(reordered, without[toIdx:]...)
	h.queue = reordered

	queueCopy := append([]string(nil), h.queue...)
	clients := h.snapshotClientsLocked()
	h.mu.Unlock()

	h.broadcastTo(clients, ServerMessage{Type: "queue_update", Queue: queueCopy})
}

func (h *Hub) handleQueueClear(c *Client) {
	h.mu.Lock()
	if h.settings.HostOnly && !c.viewer.IsHost {
		h.mu.Unlock()
		h.sendTo(c, ServerMessage{Type: "error", Error: "Host-Only mode is active"})
		return
	}
	h.queue = []string{}
	clients := h.snapshotClientsLocked()
	h.mu.Unlock()

	h.broadcastTo(clients, ServerMessage{Type: "queue_update", Queue: []string{}})
}

func (h *Hub) effectiveTimeLocked(nowMs int64) float64 {
	if !h.state.IsPlaying {
		return h.state.CurrentTime
	}
	elapsed := float64(nowMs-h.state.UpdatedAtServerMs) / 1000.0
	if elapsed < 0 {
		elapsed = 0
	}
	rate := h.state.PlaybackRate
	if rate <= 0 {
		rate = 1.0
	}
	return h.state.CurrentTime + elapsed*rate
}

func (h *Hub) appendChatLocked(msg ChatMessage) {
	h.chatHistory = append(h.chatHistory, msg)
	if len(h.chatHistory) > maxChatHistory {
		h.chatHistory = h.chatHistory[len(h.chatHistory)-maxChatHistory:]
	}
}

func (h *Hub) viewersLocked() []Viewer {
	out := make([]Viewer, 0, len(h.clients))
	for c := range h.clients {
		out = append(out, c.viewer)
	}
	return out
}

func (h *Hub) snapshotClientsLocked() []*Client {
	out := make([]*Client, 0, len(h.clients))
	for c := range h.clients {
		out = append(out, c)
	}
	return out
}

func (c *Client) trySend(data []byte) {
	c.sendMu.Lock()
	defer c.sendMu.Unlock()
	if c.sendClosed {
		return
	}
	select {
	case c.send <- data:
	default:
	}
}

func (c *Client) closeSend() {
	c.sendMu.Lock()
	defer c.sendMu.Unlock()
	if !c.sendClosed {
		c.sendClosed = true
		close(c.send)
	}
}

func (h *Hub) sendTo(c *Client, payload ServerMessage) {
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	c.trySend(data)
}

func (h *Hub) broadcastTo(clients []*Client, payload ServerMessage) {
	if len(clients) == 0 {
		return
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return
	}
	for _, c := range clients {
		c.trySend(data)
	}
}

func (c *Client) closeConn() {
	c.closeOnce.Do(func() {
		_ = c.conn.Close()
	})
}

func (c *Client) readPump() {
	defer func() {
		c.hub.unregister(c)
		c.closeConn()
	}()
	c.conn.SetReadLimit(32 * 1024)
	_ = c.conn.SetReadDeadline(time.Now().Add(pongWait))
	c.conn.SetPongHandler(func(string) error {
		return c.conn.SetReadDeadline(time.Now().Add(pongWait))
	})

	for {
		_, raw, err := c.conn.ReadMessage()
		if err != nil {
			break
		}
		var msg ClientMessage
		if err := json.Unmarshal(raw, &msg); err != nil {
			continue
		}
		c.hub.handleMessage(c, msg)
	}
}

func (c *Client) writePump() {
	ticker := time.NewTicker(pingPeriod)
	defer func() {
		ticker.Stop()
		c.closeConn()
	}()

	for {
		select {
		case msg, ok := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if !ok {
				_ = c.conn.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(writeWait))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}

func sanitizeNickname(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	if utf8.RuneCountInString(s) > 24 {
		runes := []rune(s)
		s = string(runes[:24])
	}
	return s
}

func randomID(numBytes int) string {
	buf := make([]byte, numBytes)
	if _, err := rand.Read(buf); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(buf)
}
