import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChatMessage,
  FloatingReaction,
  PlaybackState,
  RoomSettings,
  Viewer,
  WsServerMessage,
} from '../types';
import { getOrCreateClientKey } from '../utils/format';

interface UseWatchPartyOptions {
  enabled: boolean;
  nickname: string;
  pin: string;
  hostToken: string;
  onLibraryUpdated: () => void;
}

export function useWatchParty({
  enabled,
  nickname,
  pin,
  hostToken,
  onLibraryUpdated,
}: UseWatchPartyOptions) {
  const [connected, setConnected] = useState(false);
  const [self, setSelf] = useState<Viewer | null>(null);
  const [playbackState, setPlaybackState] = useState<PlaybackState>({
    videoId: '',
    isPlaying: false,
    currentTime: 0,
    playbackRate: 1,
    updatedAtServerMs: Date.now(),
  });
  const [queue, setQueue] = useState<string[]>([]);
  const [settings, setSettings] = useState<RoomSettings>({
    hostOnly: false,
    locked: false,
    pinNeeded: false,
    mediaDir: '',
  });
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const [kickedReason, setKickedReason] = useState<string | null>(null);
  const [syncSignal, setSyncSignal] = useState<number>(0);

  const wsRef = useRef<WebSocket | null>(null);
  const onLibraryUpdatedRef = useRef(onLibraryUpdated);
  onLibraryUpdatedRef.current = onLibraryUpdated;
  const shouldReconnectRef = useRef(true);
  const clockSamplesRef = useRef<Array<{ rtt: number; serverMs: number; perfNow: number }>>([]);
  const pendingPingsRef = useRef<Map<number, number>>(new Map());
  const pingSeqRef = useRef(0);
  const serverAnchorRef = useRef<{ serverMs: number; perfNow: number }>({
    serverMs: Date.now(),
    perfNow: performance.now(),
  });

  const getServerNowMs = useCallback(() => {
    const a = serverAnchorRef.current;
    return a.serverMs + (performance.now() - a.perfNow);
  }, []);

  const showToast = useCallback((msg: string) => {
    setErrorToast(msg);
    window.setTimeout(() => {
      setErrorToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    shouldReconnectRef.current = true;
    let reconnectTimer: number | undefined;
    let pingTimer: number | undefined;
    let attempt = 0;

    const connect = () => {
      if (!shouldReconnectRef.current) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams();
      params.set('nickname', nickname || 'Guest');
      params.set('clientKey', getOrCreateClientKey());
      if (pin) params.set('pin', pin);
      if (hostToken) params.set('hostToken', hostToken);

      const ws = new WebSocket(`${proto}//${window.location.host}/ws?${params.toString()}`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        clockSamplesRef.current = [];
        pendingPingsRef.current.clear();
        setConnected(true);
        // Burst 4 rapid pings to lock onto the lowest-jitter LAN clock offset quickly.
        const sendPing = () => {
          if (ws.readyState === WebSocket.OPEN) {
            pingSeqRef.current += 1;
            const id = pingSeqRef.current;
            pendingPingsRef.current.set(id, performance.now());
            ws.send(JSON.stringify({ type: 'ping', clientTimeMs: id }));
          }
        };
        sendPing();
        window.setTimeout(sendPing, 150);
        window.setTimeout(sendPing, 350);
        window.setTimeout(sendPing, 700);
        pingTimer = window.setInterval(sendPing, 4000);
      };

      ws.onmessage = (event) => {
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(event.data) as WsServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'welcome':
            if (msg.self) setSelf(msg.self);
            if (msg.state) {
              setPlaybackState(msg.state);
              setSyncSignal((n) => n + 1);
            }
            if (msg.queue) setQueue(msg.queue);
            if (msg.settings) setSettings(msg.settings);
            if (msg.viewers) setViewers(msg.viewers);
            if (msg.chat) setChat(msg.chat);
            if (msg.serverTimeMs) {
              const nowPerf = performance.now();
              serverAnchorRef.current = { serverMs: msg.serverTimeMs, perfNow: nowPerf };
              setClockOffsetMs(msg.serverTimeMs - Date.now());
            }
            break;

          case 'sync_state':
          case 'sync_heartbeat':
            if (msg.state) {
              setPlaybackState(msg.state);
              setSyncSignal((n) => n + 1);
            }
            break;

          case 'queue_update':
            setQueue(msg.queue ?? []);
            break;

          case 'settings_update':
            if (msg.settings) setSettings(msg.settings);
            break;

          case 'viewers_update':
            if (msg.viewers) {
              setViewers(msg.viewers);
              setSelf((prev) => {
                if (!prev) return prev;
                const updated = msg.viewers?.find((v) => v.id === prev.id);
                return updated ?? prev;
              });
            }
            break;

          case 'chat_message':
            if (msg.message) {
              const incoming = msg.message;
              setChat((prev) => [...prev.slice(-99), incoming]);
            }
            break;

          case 'reaction':
            if (msg.reaction) {
              const item: FloatingReaction = {
                ...msg.reaction,
                leftPct: 12 + Math.random() * 76,
              };
              setReactions((prev) => [...prev.slice(-24), item]);
              window.setTimeout(() => {
                setReactions((prev) => prev.filter((r) => r.id !== item.id));
              }, 2700);
            }
            break;

          case 'library_updated':
            onLibraryUpdatedRef.current();
            break;

          case 'pong':
            if (msg.clientTimeMs && msg.serverTimeMs) {
              const nowPerf = performance.now();
              const sentPerf = pendingPingsRef.current.get(msg.clientTimeMs);
              pendingPingsRef.current.delete(msg.clientTimeMs);
              if (sentPerf !== undefined) {
                const rtt = Math.max(0, nowPerf - sentPerf);
                const oneWay = rtt / 2;
                const serverMsAtRecv = msg.serverTimeMs + oneWay;
                const samples = [
                  ...clockSamplesRef.current.slice(-7),
                  { rtt, serverMs: serverMsAtRecv, perfNow: nowPerf },
                ];
                clockSamplesRef.current = samples;
                // Choose the lowest-RTT sample (immune to transient Wi-Fi spikes).
                const best = samples.reduce((a, b) => (b.rtt < a.rtt ? b : a), samples[0]);
                serverAnchorRef.current = { serverMs: best.serverMs, perfNow: best.perfNow };
                setLatencyMs(Math.round(best.rtt / 2));
                setClockOffsetMs(best.serverMs + (nowPerf - best.perfNow) - Date.now());
              }
            }
            break;

          case 'kicked':
            shouldReconnectRef.current = false;
            setKickedReason(msg.reason || 'You were removed by the host.');
            ws.close();
            break;

          case 'error':
            if (msg.error) showToast(msg.error);
            break;
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (pingTimer) window.clearInterval(pingTimer);
        if (shouldReconnectRef.current) {
          attempt += 1;
          const delay = Math.min(1000 * Math.pow(1.5, attempt), 8000);
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };
    };

    connect();

    return () => {
      shouldReconnectRef.current = false;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [enabled, nickname, pin, hostToken, showToast]);

  const sendRaw = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const sendPlayback = useCallback(
    (
      action: 'play' | 'pause' | 'seek' | 'rate' | 'select',
      opts?: { videoId?: string; currentTime?: number; playbackRate?: number; isPlaying?: boolean }
    ) => {
      sendRaw({
        type: 'playback_update',
        action,
        ...opts,
      });
    },
    [sendRaw]
  );

  const sendVideoEnded = useCallback(
    (videoId: string) => sendRaw({ type: 'video_ended', videoId }),
    [sendRaw]
  );

  const sendHostProgress = useCallback(
    (videoId: string, currentTime: number) =>
      sendRaw({ type: 'host_progress', videoId, currentTime }),
    [sendRaw]
  );

  const sendPlayerReady = useCallback(
    (videoId: string) => sendRaw({ type: 'player_ready', videoId }),
    [sendRaw]
  );

  const addToQueue = useCallback(
    (videoId: string) => sendRaw({ type: 'queue_add', videoId }),
    [sendRaw]
  );

  const removeFromQueue = useCallback(
    (index: number) => sendRaw({ type: 'queue_remove', index }),
    [sendRaw]
  );

  const reorderQueue = useCallback(
    (fromIndex: number, toIndex: number) =>
      sendRaw({ type: 'queue_reorder', fromIndex, toIndex }),
    [sendRaw]
  );

  const clearQueue = useCallback(() => sendRaw({ type: 'queue_clear' }), [sendRaw]);

  const sendChat = useCallback(
    (text: string) => sendRaw({ type: 'chat_send', text }),
    [sendRaw]
  );

  const sendReaction = useCallback(
    (emoji: string) => sendRaw({ type: 'reaction_send', emoji }),
    [sendRaw]
  );

  const updateRoomSettings = useCallback(
    (patch: { hostOnly?: boolean; locked?: boolean }) =>
      sendRaw({ type: 'room_settings', ...patch }),
    [sendRaw]
  );

  const kickUser = useCallback(
    (targetId: string) => sendRaw({ type: 'kick_user', targetId }),
    [sendRaw]
  );

  const renameSelf = useCallback(
    (nextName: string) => sendRaw({ type: 'rename', nickname: nextName }),
    [sendRaw]
  );

  return {
    connected,
    self,
    playbackState,
    queue,
    settings,
    viewers,
    chat,
    reactions,
    latencyMs,
    clockOffsetMs,
    getServerNowMs,
    syncSignal,
    errorToast,
    kickedReason,
    sendPlayback,
    sendVideoEnded,
    sendHostProgress,
    sendPlayerReady,
    addToQueue,
    removeFromQueue,
    reorderQueue,
    clearQueue,
    sendChat,
    sendReaction,
    updateRoomSettings,
    kickUser,
    renameSelf,
    showToast,
  };
}
