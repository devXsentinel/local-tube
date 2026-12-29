package sync

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestHubSyncAndPermissions(t *testing.T) {
	hub := NewHub("1234", "host-secret", "/movies", true, func(id string) bool {
		return id == "vid1" || id == "vid2"
	})
	defer hub.Stop()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		isHost := r.URL.Query().Get("host") == "1"
		hub.ServeWS(w, r, isHost)
	}))
	defer srv.Close()

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")

	// Guest with wrong PIN must be rejected.
	_, resp, err := websocket.DefaultDialer.Dial(wsURL+"?nickname=Alice&pin=0000", nil)
	if err == nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong pin, got err=%v resp=%v", err, resp)
	}

	// Host connects.
	hostConn, _, err := websocket.DefaultDialer.Dial(wsURL+"?nickname=Ravi&host=1", nil)
	if err != nil {
		t.Fatalf("host dial failed: %v", err)
	}
	defer hostConn.Close()

	var welcome ServerMessage
	if err := hostConn.ReadJSON(&welcome); err != nil || welcome.Type != "welcome" {
		t.Fatalf("expected welcome, got %+v err=%v", welcome, err)
	}

	// Guest connects with valid PIN.
	guestConn, _, err := websocket.DefaultDialer.Dial(wsURL+"?nickname=Alice&pin=1234", nil)
	if err != nil {
		t.Fatalf("guest dial failed: %v", err)
	}
	defer guestConn.Close()

	var guestWelcome ServerMessage
	if err := guestConn.ReadJSON(&guestWelcome); err != nil || guestWelcome.Type != "welcome" {
		t.Fatalf("expected guest welcome, got %+v err=%v", guestWelcome, err)
	}

	// Guest tries to play in Host-Only mode -> receives error.
	if err := guestConn.WriteJSON(ClientMessage{Type: "playback_update", Action: "select", VideoID: "vid1"}); err != nil {
		t.Fatal(err)
	}
	_ = guestConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	gotErr := false
	for i := 0; i < 4; i++ {
		var msg ServerMessage
		if err := guestConn.ReadJSON(&msg); err != nil {
			break
		}
		if msg.Type == "error" {
			gotErr = true
			break
		}
	}
	if !gotErr {
		t.Fatalf("expected error message when guest tried playback in Host-Only mode")
	}

	// Host selects vid1 and queues vid2.
	if err := hostConn.WriteJSON(ClientMessage{Type: "playback_update", Action: "select", VideoID: "vid1"}); err != nil {
		t.Fatal(err)
	}
	if err := hostConn.WriteJSON(ClientMessage{Type: "queue_add", VideoID: "vid2"}); err != nil {
		t.Fatal(err)
	}

	// Wait for guest to receive sync_state for vid1.
	_ = guestConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	syncedVid1 := false
	for i := 0; i < 8; i++ {
		_, raw, err := guestConn.ReadMessage()
		if err != nil {
			break
		}
		var m ServerMessage
		if json.Unmarshal(raw, &m) == nil && m.Type == "sync_state" && m.State != nil && m.State.VideoID == "vid1" {
			syncedVid1 = true
			break
		}
	}
	if !syncedVid1 {
		t.Fatalf("guest did not receive sync_state for vid1")
	}

	// Host triggers video_ended -> auto-advances to vid2.
	if err := hostConn.WriteJSON(ClientMessage{Type: "video_ended", VideoID: "vid1"}); err != nil {
		t.Fatal(err)
	}
	advanced := false
	for i := 0; i < 8; i++ {
		var m ServerMessage
		if err := guestConn.ReadJSON(&m); err != nil {
			break
		}
		if m.Type == "sync_state" && m.State != nil && m.State.VideoID == "vid2" {
			advanced = true
			break
		}
	}
	if !advanced {
		t.Fatalf("expected auto-advance to vid2")
	}
}

func TestHubReadyBarrierAndHostProgress(t *testing.T) {
	hub := NewHub("", "host-secret", "/movies", false, func(id string) bool {
		return id == "vid1"
	})
	defer hub.Stop()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		isHost := r.URL.Query().Get("host") == "1"
		hub.ServeWS(w, r, isHost)
	}))
	defer srv.Close()

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")

	hostConn, _, err := websocket.DefaultDialer.Dial(wsURL+"?nickname=Host&host=1", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer hostConn.Close()
	var w1 ServerMessage
	if err := hostConn.ReadJSON(&w1); err != nil {
		t.Fatal(err)
	}

	guestConn, _, err := websocket.DefaultDialer.Dial(wsURL+"?nickname=Guest", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer guestConn.Close()
	var w2 ServerMessage
	if err := guestConn.ReadJSON(&w2); err != nil {
		t.Fatal(err)
	}

	// Host selects vid1 -> with 2 viewers, hub should enter Buffering barrier first.
	if err := hostConn.WriteJSON(ClientMessage{Type: "playback_update", Action: "select", VideoID: "vid1"}); err != nil {
		t.Fatal(err)
	}

	_ = guestConn.SetReadDeadline(time.Now().Add(2 * time.Second))
	gotBuffering := false
	for i := 0; i < 6; i++ {
		var m ServerMessage
		if err := guestConn.ReadJSON(&m); err != nil {
			break
		}
		if m.Type == "sync_state" && m.State != nil && m.State.VideoID == "vid1" && m.State.Buffering && !m.State.IsPlaying {
			gotBuffering = true
			break
		}
	}
	if !gotBuffering {
		t.Fatalf("expected buffering sync_state before players report ready")
	}

	// Both players send player_ready -> hub immediately releases barrier to IsPlaying=true.
	if err := hostConn.WriteJSON(ClientMessage{Type: "player_ready", VideoID: "vid1"}); err != nil {
		t.Fatal(err)
	}
	if err := guestConn.WriteJSON(ClientMessage{Type: "player_ready", VideoID: "vid1"}); err != nil {
		t.Fatal(err)
	}

	gotPlaying := false
	for i := 0; i < 6; i++ {
		var m ServerMessage
		if err := guestConn.ReadJSON(&m); err != nil {
			break
		}
		if m.Type == "sync_state" && m.State != nil && m.State.VideoID == "vid1" && !m.State.Buffering && m.State.IsPlaying {
			gotPlaying = true
			break
		}
	}
	if !gotPlaying {
		t.Fatalf("expected playing sync_state once all viewers reported ready")
	}
}
