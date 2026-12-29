import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Captions,
  Check,
  Crown,
  GripVertical,
  Lock,
  Maximize,
  MessageSquare,
  Minimize,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PictureInPicture2,
  Play,
  Send,
  Shield,
  SkipForward,
  Sparkles,
  Trash2,
  UserX,
  Users,
  Volume2,
  VolumeX,
  AlertTriangle,
  ListVideo,
  Pencil,
} from 'lucide-react';
import {
  Capabilities,
  ChatMessage,
  FloatingReaction,
  PlaybackState,
  RoomSettings,
  VideoItem,
  Viewer,
} from '../types';
import { buildMediaAuthQuery, formatDuration, getInitials } from '../utils/format';

const REACTION_EMOJIS = ['😂', '🔥', '😱', '❤️', '👏'];
const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

interface WatchRoomProps {
  videos: VideoItem[];
  capabilities: Capabilities;
  playbackState: PlaybackState;
  syncSignal: number;
  getServerNowMs: () => number;
  latencyMs: number;
  connected: boolean;
  queue: string[];
  settings: RoomSettings;
  viewers: Viewer[];
  chat: ChatMessage[];
  reactions: FloatingReaction[];
  self: Viewer | null;
  isHost: boolean;
  pin: string;
  hostToken: string;
  onBackToLibrary: () => void;
  onSendPlayback: (
    action: 'play' | 'pause' | 'seek' | 'rate' | 'select',
    opts?: { videoId?: string; currentTime?: number; playbackRate?: number; isPlaying?: boolean }
  ) => void;
  onVideoEnded: (videoId: string) => void;
  onSendHostProgress: (videoId: string, currentTime: number) => void;
  onSendPlayerReady: (videoId: string) => void;
  onRemoveFromQueue: (index: number) => void;
  onReorderQueue: (fromIndex: number, toIndex: number) => void;
  onClearQueue: () => void;
  onSendChat: (text: string) => void;
  onSendReaction: (emoji: string) => void;
  onUpdateSettings: (patch: { hostOnly?: boolean; locked?: boolean }) => void;
  onKickUser: (targetId: string) => void;
  onRenameSelf: (nickname: string) => void;
}

export const WatchRoom: React.FC<WatchRoomProps> = ({
  videos,
  capabilities,
  playbackState,
  syncSignal,
  getServerNowMs,
  latencyMs,
  connected,
  queue,
  settings,
  viewers,
  chat,
  reactions,
  self,
  isHost,
  pin,
  hostToken,
  onBackToLibrary,
  onSendPlayback,
  onVideoEnded,
  onSendHostProgress,
  onSendPlayerReady,
  onRemoveFromQueue,
  onReorderQueue,
  onClearQueue,
  onSendChat,
  onSendReaction,
  onUpdateSettings,
  onKickUser,
  onRenameSelf,
}) => {
  const canControl = isHost || !settings.hostOnly;
  const authQuery = useMemo(() => buildMediaAuthQuery(pin, hostToken), [pin, hostToken]);

  const activeVideo = useMemo(
    () => videos.find((v) => v.id === playbackState.videoId),
    [videos, playbackState.videoId]
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<'chat' | 'queue' | 'viewers'>('chat');

  // Local player UI state
  const [localTime, setLocalTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [duplicateTabMuted, setDuplicateTabMuted] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [codecError, setCodecError] = useState(false);
  const [transcodeMode, setTranscodeMode] = useState(false);
  const [transcodeOffset, setTranscodeOffset] = useState(0);
  const [syncingNow, setSyncingNow] = useState(false);
  const [liveDriftMs, setLiveDriftMs] = useState(0);
  const [showSyncPopover, setShowSyncPopover] = useState(false);
  const [syncOffsetMs, setSyncOffsetMs] = useState<number>(() => {
    const raw = Number(localStorage.getItem('local_tube_sync_offset_ms'));
    return Number.isFinite(raw) ? Math.max(-500, Math.min(500, raw)) : 0;
  });
  const [isSeekingLocal, setIsSeekingLocal] = useState(false);
  const [hoverTime, setHoverTime] = useState<{ time: number; pct: number } | null>(null);

  // Subtitles & Speed dropdowns
  const [selectedSubId, setSelectedSubId] = useState<string>('off');
  const [showSubMenu, setShowSubMenu] = useState(false);
  const [showRateMenu, setShowRateMenu] = useState(false);

  // Chat & Nickname edit
  const [chatInput, setChatInput] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(self?.nickname || '');
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const hideControlsTimer = useRef<number | undefined>();
  const preRollTimerRef = useRef<number | undefined>();
  const latestStateRef = useRef(playbackState);
  latestStateRef.current = playbackState;
  const syncOffsetRef = useRef(syncOffsetMs);
  syncOffsetRef.current = syncOffsetMs;
  const needsInitialSnapRef = useRef(true);
  const readySentRef = useRef(false);
  const seekStartPerfRef = useRef<number | null>(null);
  const seekLatencySecRef = useRef<number>(0.08);
  const tabIdRef = useRef<string>(Math.random().toString(36).slice(2, 10));
  const audioChannelRef = useRef<BroadcastChannel | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const computeSyncTarget = useCallback(
    (st: PlaybackState) => {
      if (!st.isPlaying) {
        return { expected: st.currentTime, waitMs: 0 };
      }
      const nowServerMs = getServerNowMs() + syncOffsetRef.current;
      const rawElapsedMs = nowServerMs - st.updatedAtServerMs;
      if (rawElapsedMs < 0) {
        return { expected: st.currentTime, waitMs: -rawElapsedMs };
      }
      const rate = st.playbackRate > 0 ? st.playbackRate : 1;
      return { expected: st.currentTime + (rawElapsedMs / 1000) * rate, waitMs: 0 };
    },
    [getServerNowMs]
  );

  const computeExpectedTime = useCallback(
    (st: PlaybackState) => computeSyncTarget(st).expected,
    [computeSyncTarget]
  );

  const startHardSeek = useCallback((video: HTMLVideoElement, targetTime: number) => {
    seekStartPerfRef.current = performance.now();
    video.currentTime = targetTime;
    setLocalTime(targetTime);
  }, []);

  const reconcilePlayback = useCallback(
    (forceHardSnap = false) => {
      const video = videoRef.current;
      const st = latestStateRef.current;
      if (!video || !st.videoId || isSeekingLocal || transcodeMode) return;
      if (video.readyState < 1 || video.seeking) return;

      const { expected, waitMs } = computeSyncTarget(st);
      const baseRate = st.playbackRate > 0 ? st.playbackRate : 1;
      const effectiveDur =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
      const clampedExpected = Math.min(Math.max(0, expected), effectiveDur);

      // Inside scheduled pre-roll window: hold at exact start frame until T_start arrives
      if (st.isPlaying && waitMs > 5) {
        if (Math.abs(video.currentTime - clampedExpected) > 0.04) {
          startHardSeek(video, clampedExpected);
        }
        if (!video.paused) video.pause();
        return;
      }

      const diff = clampedExpected - video.currentTime;
      const absDiff = Math.abs(diff);
      setLiveDriftMs(Math.round(diff * 1000));

      if (forceHardSnap || !st.isPlaying) {
        if (absDiff > (forceHardSnap ? 0.04 : 0.1)) {
          setSyncingNow(true);
          const compensated = st.isPlaying
            ? Math.min(clampedExpected + seekLatencySecRef.current, effectiveDur)
            : clampedExpected;
          startHardSeek(video, compensated);
          window.setTimeout(() => setSyncingNow(false), 450);
        }
        if (Math.abs(video.playbackRate - baseRate) > 0.005) {
          video.playbackRate = baseRate;
        }
        return;
      }

      // Host is the reference clock: keep exact playbackRate (zero WSOLA audio echo/warble)
      // and only intervene on large drift (>1.5s) or explicit snaps.
      if (isHost) {
        if (Math.abs(video.playbackRate - baseRate) > 0.005) {
          video.playbackRate = baseRate;
        }
        if (absDiff > 1.5) {
          setSyncingNow(true);
          const compensated = Math.min(clampedExpected + seekLatencySecRef.current, effectiveDur);
          startHardSeek(video, compensated);
          window.setTimeout(() => setSyncingNow(false), 450);
        }
        return;
      }

      // Guests: tiered catch-up without hard-seek stutter loops.
      // Only hard-snap huge jumps (>2.0s); smoothly speed-catch-up for 35ms..2.0s!
      if (absDiff > 2.0) {
        setSyncingNow(true);
        const compensated = Math.min(clampedExpected + seekLatencySecRef.current, effectiveDur);
        startHardSeek(video, compensated);
        video.playbackRate = baseRate;
        window.setTimeout(() => setSyncingNow(false), 450);
      } else if (absDiff > 0.45) {
        const fastNudge = diff > 0 ? 0.25 : -0.25;
        const targetRate = Number((baseRate * (1 + fastNudge)).toFixed(3));
        if (Math.abs(video.playbackRate - targetRate) > 0.005) {
          video.playbackRate = targetRate;
        }
      } else if (absDiff > 0.035) {
        const nudge = Math.max(-0.1, Math.min(0.1, diff * 0.3));
        const targetRate = Number((baseRate * (1 + nudge)).toFixed(3));
        if (Math.abs(video.playbackRate - targetRate) > 0.005) {
          video.playbackRate = targetRate;
        }
      } else if (absDiff <= 0.02 && Math.abs(video.playbackRate - baseRate) > 0.005) {
        video.playbackRate = baseRate;
      }
    },
    [computeSyncTarget, isSeekingLocal, transcodeMode, startHardSeek, isHost]
  );

  const maybeSendPlayerReady = useCallback(() => {
    const video = videoRef.current;
    const st = latestStateRef.current;
    if (!video || !st.buffering || !st.videoId || readySentRef.current) return;
    if (video.readyState >= 3 && !video.seeking && Math.abs(video.currentTime - st.currentTime) <= 0.15) {
      readySentRef.current = true;
      onSendPlayerReady(st.videoId);
    }
  }, [onSendPlayerReady]);

  // Prevent double-audio echo when multiple tabs of Local Tube are open on the same device
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('local_tube_tab_audio');
    audioChannelRef.current = ch;
    const myId = tabIdRef.current;

    ch.onmessage = (ev) => {
      const data = ev.data as { type?: string; tabId?: string };
      if (!data || data.tabId === myId) return;
      if (data.type === 'who_has_audio' && !mutedRef.current) {
        ch.postMessage({ type: 'audio_active', tabId: myId });
      } else if (data.type === 'audio_active' || data.type === 'claim_audio') {
        setMuted(true);
        setDuplicateTabMuted(true);
      }
    };

    ch.postMessage({ type: 'who_has_audio', tabId: myId });

    return () => {
      ch.close();
      audioChannelRef.current = null;
    };
  }, []);

  // Reset ready-barrier flag whenever a new buffering barrier starts
  useEffect(() => {
    if (playbackState.buffering) {
      readySentRef.current = false;
    }
  }, [playbackState.buffering, playbackState.videoId, playbackState.currentTime]);

  // Reset per-video state when videoId changes
  useEffect(() => {
    needsInitialSnapRef.current = true;
    setCodecError(false);
    setTranscodeMode(false);
    setTranscodeOffset(0);
    setAutoplayBlocked(false);
    setSelectedSubId('off');
    setLocalTime(0);
    setLiveDriftMs(0);
    setDuration(activeVideo?.durationSec || 0);
  }, [playbackState.videoId, activeVideo?.durationSec]);

  // Apply authoritative sync updates, scheduled pre-roll, & play/pause transitions
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playbackState.videoId) return;

    if (preRollTimerRef.current) {
      window.clearTimeout(preRollTimerRef.current);
      preRollTimerRef.current = undefined;
    }

    const { waitMs } = computeSyncTarget(playbackState);
    reconcilePlayback(false);
    if (playbackState.buffering) {
      maybeSendPlayerReady();
    }

    if (playbackState.isPlaying) {
      if (waitMs > 5) {
        preRollTimerRef.current = window.setTimeout(() => {
          const v = videoRef.current;
          if (!v || !latestStateRef.current.isPlaying) return;
          reconcilePlayback(true);
          v.play()
            .then(() => setAutoplayBlocked(false))
            .catch((err: unknown) => {
              if (err instanceof DOMException && err.name === 'NotAllowedError') {
                setAutoplayBlocked(true);
              }
            });
        }, waitMs);
      } else if (video.paused) {
        video
          .play()
          .then(() => setAutoplayBlocked(false))
          .catch((err: unknown) => {
            if (err instanceof DOMException && err.name === 'NotAllowedError') {
              setAutoplayBlocked(true);
            }
          });
      }
    } else {
      if (!video.paused) {
        video.pause();
      }
      setAutoplayBlocked(false);
    }

    return () => {
      if (preRollTimerRef.current) {
        window.clearTimeout(preRollTimerRef.current);
        preRollTimerRef.current = undefined;
      }
    };
  }, [syncSignal, playbackState, computeSyncTarget, reconcilePlayback]);

  // Tight 150ms drift monitor while playing so screens converge to <25ms
  useEffect(() => {
    if (!playbackState.isPlaying || !playbackState.videoId) return;
    const timer = window.setInterval(() => {
      reconcilePlayback(false);
    }, 150);
    return () => window.clearInterval(timer);
  }, [playbackState.isPlaying, playbackState.videoId, reconcilePlayback]);

  // Host reports actual rendered video.currentTime every 400ms so guests match host's real playback
  useEffect(() => {
    if (!isHost || !playbackState.isPlaying || !playbackState.videoId || transcodeMode) return;
    const timer = window.setInterval(() => {
      const v = videoRef.current;
      if (v && !v.paused && !v.seeking && v.readyState >= 2) {
        onSendHostProgress(playbackState.videoId, v.currentTime);
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [isHost, playbackState.isPlaying, playbackState.videoId, transcodeMode, onSendHostProgress]);

  // Sync subtitle track selection onto <video> textTracks
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      const subId = activeVideo?.subtitles?.[i]?.id;
      t.mode = selectedSubId !== 'off' && subId === selectedSubId ? 'showing' : 'disabled';
    }
  }, [selectedSubId, activeVideo]);

  // Auto-scroll chat
  useEffect(() => {
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chat, activeTab]);

  // Track fullscreen changes
  useEffect(() => {
    const onFS = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFS);
    return () => document.removeEventListener('fullscreenchange', onFS);
  }, []);

  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimer.current) window.clearTimeout(hideControlsTimer.current);
    hideControlsTimer.current = window.setTimeout(() => {
      if (playbackState.isPlaying) {
        setControlsVisible(false);
        setShowSubMenu(false);
        setShowRateMenu(false);
      }
    }, 3000);
  }, [playbackState.isPlaying]);

  const togglePlayPause = useCallback(() => {
    if (!canControl || !activeVideo) return;
    const video = videoRef.current;
    const current = transcodeMode
      ? transcodeOffset + (video?.currentTime || 0)
      : video?.currentTime || 0;
    if (playbackState.isPlaying) {
      onSendPlayback('pause', { currentTime: current });
    } else {
      onSendPlayback('play', { currentTime: current });
    }
  }, [canControl, activeVideo, playbackState.isPlaying, onSendPlayback, transcodeMode, transcodeOffset]);

  const handleSeekTo = useCallback(
    (targetSec: number) => {
      if (!canControl || !activeVideo) return;
      const clamped = Math.max(0, targetSec);
      if (transcodeMode) {
        setTranscodeOffset(clamped);
      } else if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
      setLocalTime(clamped);
      onSendPlayback('seek', { currentTime: clamped });
    },
    [canControl, activeVideo, onSendPlayback, transcodeMode]
  );

  const toggleFullscreen = useCallback(async () => {
    if (!stageRef.current) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await stageRef.current.requestFullscreen();
    }
  }, []);

  const togglePiP = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else {
      await video.requestPictureInPicture();
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setMuted((prev) => !prev);
      } else if (e.key === 'ArrowRight' && canControl) {
        e.preventDefault();
        handleSeekTo(localTime + 10);
      } else if (e.key === 'ArrowLeft' && canControl) {
        e.preventDefault();
        handleSeekTo(localTime - 10);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlayPause, toggleFullscreen, canControl, handleSeekTo, localTime]);

  const effectiveDuration = useMemo(() => {
    if (duration > 0 && Number.isFinite(duration)) return duration;
    if (activeVideo?.durationSec && activeVideo.durationSec > 0) return activeVideo.durationSec;
    return 0;
  }, [duration, activeVideo]);

  const displayTime = transcodeMode ? transcodeOffset + localTime : localTime;
  const progressPct = effectiveDuration > 0 ? Math.min(100, (displayTime / effectiveDuration) * 100) : 0;

  const videoSrc = useMemo(() => {
    if (!activeVideo) return '';
    if (transcodeMode) {
      const sep = authQuery ? '&' : '?';
      return `/api/stream/${activeVideo.id}/transcode${authQuery}${sep}t=${transcodeOffset.toFixed(2)}`;
    }
    return `/api/stream/${activeVideo.id}${authQuery}`;
  }, [activeVideo, authQuery, transcodeMode, transcodeOffset]);

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    onSendChat(text);
    setChatInput('');
  };

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (nameDraft.trim()) {
      onRenameSelf(nameDraft.trim());
    }
    setEditingName(false);
  };

  const queuedVideos = useMemo(
    () =>
      queue.map((id, idx) => ({
        idx,
        id,
        item: videos.find((v) => v.id === id),
      })),
    [queue, videos]
  );

  return (
    <div className="flex flex-col lg:flex-row min-h-[calc(100dvh-4.25rem)] lg:h-[calc(100dvh-4.25rem)] bg-transparent lg:overflow-hidden relative z-10 p-2 sm:p-3 gap-3">
      {/* Main Theater Stage */}
      <div className="flex-1 flex flex-col min-w-0 lg:overflow-hidden liquid-glass rounded-[22px] sm:rounded-[26px] overflow-hidden">
        {/* Video Container */}
        <div
          ref={stageRef}
          onMouseMove={bumpControls}
          onTouchStart={bumpControls}
          className="relative bg-black/90 lg:flex-1 min-h-[260px] sm:min-h-[340px] flex items-center justify-center group select-none overflow-hidden"
        >
          {activeVideo ? (
            <video
              key={`${activeVideo.id}-${transcodeMode ? 'tx' : 'nat'}-${transcodeOffset}`}
              ref={videoRef}
              src={videoSrc}
              playsInline
              muted={muted}
              crossOrigin="anonymous"
              onClick={togglePlayPause}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (Number.isFinite(v.duration) && v.duration > 0) {
                  setDuration(v.duration);
                }
                v.volume = volume;
                if (!transcodeMode) {
                  reconcilePlayback(!latestStateRef.current.buffering);
                  maybeSendPlayerReady();
                }
                if (latestStateRef.current.isPlaying && v.paused) {
                  v.play().catch((err: unknown) => {
                    if (err instanceof DOMException && err.name === 'NotAllowedError') {
                      setAutoplayBlocked(true);
                    }
                  });
                }
              }}
              onCanPlay={() => {
                if (latestStateRef.current.buffering) {
                  maybeSendPlayerReady();
                } else if (needsInitialSnapRef.current && !transcodeMode) {
                  needsInitialSnapRef.current = false;
                  reconcilePlayback(true);
                }
              }}
              onPlaying={() => {
                needsInitialSnapRef.current = false;
                reconcilePlayback(false);
              }}
              onSeeked={() => {
                if (seekStartPerfRef.current !== null) {
                  const elapsedSec = (performance.now() - seekStartPerfRef.current) / 1000;
                  seekStartPerfRef.current = null;
                  if (elapsedSec >= 0 && elapsedSec <= 0.45) {
                    seekLatencySecRef.current = seekLatencySecRef.current * 0.5 + elapsedSec * 0.5;
                  }
                }
                maybeSendPlayerReady();
              }}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (!isSeekingLocal) {
                  setLocalTime(v.currentTime);
                }
                if (v.buffered.length > 0 && effectiveDuration > 0) {
                  const end = v.buffered.end(v.buffered.length - 1);
                  setBufferedPct(Math.min(100, (end / effectiveDuration) * 100));
                }
              }}
              onEnded={() => {
                if (activeVideo && canControl) {
                  onVideoEnded(activeVideo.id);
                }
              }}
              onError={() => {
                if (!transcodeMode) {
                  setCodecError(true);
                }
              }}
              className="w-full h-full max-h-full object-contain"
            >
              {(activeVideo.subtitles ?? []).map((sub) => (
                <track
                  key={sub.id}
                  kind="subtitles"
                  label={sub.label}
                  srcLang={sub.language}
                  src={`/api/subtitles/${sub.id}${authQuery}`}
                />
              ))}
            </video>
          ) : (
            <div className="text-center px-6 py-12 space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto">
                <Play className="w-7 h-7 text-zinc-500" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-white">Theater is Ready</h2>
                <p className="text-sm text-zinc-400 max-w-sm mx-auto">
                  Pick any movie from the Library to start watching together in sync.
                </p>
              </div>
              <button
                type="button"
                onClick={onBackToLibrary}
                className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition"
              >
                <ArrowLeft className="w-4 h-4" /> Browse Library
              </button>
            </div>
          )}

          {/* Floating Emoji Reactions Overlay */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden z-20">
            {reactions.map((r) => (
              <div
                key={r.id}
                style={{ left: `${r.leftPct}%` }}
                className="absolute bottom-24 flex items-center gap-1.5 liquid-orb rounded-full px-3 py-1 animate-floatUp"
              >
                <span className="text-2xl sm:text-3xl drop-shadow-[0_4px_12px_rgba(0,0,0,0.8)]">
                  {r.emoji}
                </span>
                <span className="text-[11px] font-semibold text-white">
                  {r.nickname}
                </span>
              </div>
            ))}
          </div>

          {/* Browser Autoplay Gesture Prompt */}
          {autoplayBlocked && activeVideo && (
            <div className="absolute inset-0 z-30 bg-black/55 backdrop-blur-md flex items-center justify-center p-4">
              <button
                type="button"
                onClick={() => {
                  const v = videoRef.current;
                  if (!v) return;
                  const expected = computeExpectedTime(playbackState);
                  if (!transcodeMode && Number.isFinite(expected)) {
                    v.currentTime = expected;
                  }
                  v.play()
                    .then(() => setAutoplayBlocked(false))
                    .catch(() => { });
                }}
                className="px-7 py-3.5 rounded-full liquid-cta font-bold text-sm flex items-center gap-2.5 transition transform hover:scale-105"
              >
                <Play className="w-5 h-5 fill-current" />
                Click to Sync &amp; Play
              </button>
            </div>
          )}

          {/* Unsupported Codec Inline Warning */}
          {codecError && activeVideo && (
            <div className="absolute inset-x-4 top-16 z-30 max-w-xl mx-auto liquid-glass-elevated border-amber-400/40 rounded-2xl p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-2 text-xs">
                  <div className="font-semibold text-white text-sm">
                    Browser cannot play this video codec natively
                  </div>
                  <p className="text-zinc-300 leading-relaxed">
                    {capabilities.ffmpegAvailable
                      ? 'This file uses a container or audio/video codec (e.g. MKV/HEVC/AC3) unsupported by your browser. Enable FFmpeg Compatibility Mode to stream it cleanly.'
                      : 'Install FFmpeg on the host machine to enable automatic fallback transcoding, or choose an H.264/AAC .mp4 or .webm file.'}
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    {capabilities.ffmpegAvailable && (
                      <button
                        type="button"
                        onClick={() => {
                          setCodecError(false);
                          setTranscodeOffset(displayTime);
                          setTranscodeMode(true);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold transition"
                      >
                        Enable FFmpeg Compatibility Stream
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCodecError(false)}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-200"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Duplicate-Tab Echo Guard Notice */}
          {duplicateTabMuted && muted && activeVideo && (
            <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 liquid-glass-elevated border-sky-400/40 rounded-full px-4 py-1.5 flex items-center gap-2.5 text-xs">
              <span className="text-zinc-100">Muted to prevent echo (playing in another tab)</span>
              <button
                type="button"
                onClick={() => {
                  setMuted(false);
                  setDuplicateTabMuted(false);
                  audioChannelRef.current?.postMessage({
                    type: 'claim_audio',
                    tabId: tabIdRef.current,
                  });
                }}
                className="px-3 py-0.5 rounded-full bg-sky-400 hover:bg-sky-300 text-black font-bold transition"
              >
                Play Audio Here
              </button>
            </div>
          )}

          {/* Top Overlay Bar (Title, Sync Status Pill, Drawer Toggle) */}
          <div
            className={`absolute inset-x-0 top-0 z-30 px-4 py-3 bg-gradient-to-b from-black/75 via-black/30 to-transparent flex items-center justify-between gap-3 transition-opacity duration-200 ${controlsVisible || !playbackState.isPlaying || showSyncPopover || showRateMenu || showSubMenu ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={onBackToLibrary}
                className="p-2 rounded-full liquid-pill hover:bg-white/20 text-white transition shrink-0"
                title="Back to Library"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div className="min-w-0 liquid-pill rounded-full px-3.5 py-1">
                <h1 className="text-xs sm:text-sm font-semibold text-white truncate">
                  {activeVideo ? activeVideo.title : 'Watch Room'}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 relative">
              {/* Interactive Sync Status Pill */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowSyncPopover((v) => !v)}
                  title="Sync diagnostics & fine-tuning"
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold border backdrop-blur-xl transition hover:brightness-110 ${!connected
                    ? 'bg-rose-500/20 border-rose-400/40 text-rose-200'
                    : syncingNow || Math.abs(liveDriftMs) > 80
                      ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                      : 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                    }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${!connected
                      ? 'bg-rose-400'
                      : syncingNow || Math.abs(liveDriftMs) > 80
                        ? 'bg-amber-400 animate-ping'
                        : 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                      }`}
                  />
                  {!connected
                    ? 'Reconnecting'
                    : playbackState.buffering
                      ? 'Buffering Sync...'
                      : syncingNow
                        ? 'Syncing...'
                        : `Synced • ${latencyMs}ms`}
                </button>

                {showSyncPopover && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-0 top-10 w-64 liquid-glass-elevated rounded-2xl p-4 z-50 space-y-3 text-xs"
                  >
                    <div className="flex items-center justify-between text-zinc-300">
                      <span>Network RTT/2</span>
                      <span className="font-mono text-white font-semibold">{latencyMs} ms</span>
                    </div>
                    <div className="flex items-center justify-between text-zinc-300">
                      <span>Current Drift</span>
                      <span
                        className={`font-mono font-semibold ${Math.abs(liveDriftMs) <= 40 ? 'text-emerald-300' : 'text-amber-300'
                          }`}
                      >
                        {liveDriftMs >= 0 ? `+${liveDriftMs}` : liveDriftMs} ms
                      </span>
                    </div>

                    <div className="pt-2.5 border-t border-white/10 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-zinc-200">Audio/Video Offset</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSyncOffsetMs(0);
                            localStorage.setItem('local_tube_sync_offset_ms', '0');
                          }}
                          className="text-[11px] text-rose-300 hover:text-white"
                        >
                          {syncOffsetMs >= 0 ? `+${syncOffsetMs}` : syncOffsetMs} ms (Reset)
                        </button>
                      </div>
                      <input
                        type="range"
                        min={-500}
                        max={500}
                        step={25}
                        value={syncOffsetMs}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setSyncOffsetMs(val);
                          localStorage.setItem('local_tube_sync_offset_ms', String(val));
                        }}
                        className="w-full accent-rose-500 cursor-pointer"
                      />
                      <p className="text-[10px] text-zinc-400 leading-tight">
                        Nudge if this device&apos;s speaker or Bluetooth lags behind another screen.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        reconcilePlayback(true);
                        setShowSyncPopover(false);
                      }}
                      className="w-full py-2 rounded-full liquid-cta text-xs font-bold transition"
                    >
                      Snap to Sync Now
                    </button>
                  </div>
                )}
              </div>

              {settings.hostOnly && (
                <div className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-500/20 border border-amber-400/35 text-amber-200 backdrop-blur-xl">
                  <Lock className="w-3 h-3" /> Host Only
                </div>
              )}

              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                className="p-2 rounded-full liquid-pill hover:bg-white/20 text-white transition hidden lg:inline-flex"
                title={drawerOpen ? 'Collapse chat drawer' : 'Open chat drawer'}
              >
                {drawerOpen ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Floating Bottom Custom Player Controls */}
          {activeVideo && (
            <div
              className={`absolute inset-x-3 sm:inset-x-4 bottom-3 z-20 liquid-glass rounded-2xl px-4 py-3 space-y-2.5 transition-opacity duration-200 ${controlsVisible || !playbackState.isPlaying || showSyncPopover || showRateMenu || showSubMenu ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
            >
              {/* Seek Bar */}
              <div
                className={`relative h-4 flex items-center group/seek ${canControl ? 'cursor-pointer' : 'cursor-not-allowed opacity-75'
                  }`}
                onMouseMove={(e) => {
                  if (effectiveDuration <= 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                  setHoverTime({ time: pct * effectiveDuration, pct: pct * 100 });
                }}
                onMouseLeave={() => setHoverTime(null)}
                onClick={(e) => {
                  if (!canControl || effectiveDuration <= 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pct = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                  handleSeekTo(pct * effectiveDuration);
                }}
              >
                {hoverTime && (
                  <div
                    style={{ left: `${hoverTime.pct}%` }}
                    className="absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded bg-black/90 border border-white/15 text-[11px] font-mono text-white pointer-events-none"
                  >
                    {formatDuration(hoverTime.time)}
                  </div>
                )}
                <div className="w-full h-1.5 group-hover/seek:h-2 transition-all rounded-full bg-white/20 relative overflow-hidden">
                  <div
                    style={{ width: `${bufferedPct}%` }}
                    className="absolute inset-y-0 left-0 bg-white/30 rounded-full"
                  />
                  <div
                    style={{ width: `${progressPct}%` }}
                    className="absolute inset-y-0 left-0 bg-gradient-to-r from-rose-500 to-red-400 rounded-full shadow-[0_0_12px_rgba(244,63,94,0.8)]"
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={effectiveDuration || 100}
                  step={0.1}
                  value={displayTime}
                  disabled={!canControl}
                  onMouseDown={() => setIsSeekingLocal(true)}
                  onTouchStart={() => setIsSeekingLocal(true)}
                  onChange={(e) => setLocalTime(Number(e.target.value))}
                  onMouseUp={(e) => {
                    setIsSeekingLocal(false);
                    handleSeekTo(Number(e.currentTarget.value));
                  }}
                  onTouchEnd={(e) => {
                    setIsSeekingLocal(false);
                    handleSeekTo(Number(e.currentTarget.value));
                  }}
                  aria-label="Seek video"
                  className="absolute inset-0 w-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                />
              </div>

              {/* Control Buttons Row */}
              <div className="flex items-center justify-between gap-2 text-white">
                <div className="flex items-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    disabled={!canControl}
                    title={!canControl ? 'Host-Only mode is active' : playbackState.isPlaying ? 'Pause' : 'Play'}
                    className="p-1.5 rounded-lg hover:bg-white/15 disabled:opacity-45 disabled:cursor-not-allowed transition"
                  >
                    {playbackState.isPlaying ? (
                      <Pause className="w-5 h-5 fill-current" />
                    ) : (
                      <Play className="w-5 h-5 fill-current" />
                    )}
                  </button>

                  {queue.length > 0 && (
                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={() => onVideoEnded(activeVideo.id)}
                      title="Skip to next in queue"
                      className="p-1.5 rounded-lg hover:bg-white/15 disabled:opacity-45 disabled:cursor-not-allowed transition"
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>
                  )}

                  {/* Volume */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const nextMuted = !muted;
                        setMuted(nextMuted);
                        if (!nextMuted) {
                          setDuplicateTabMuted(false);
                          audioChannelRef.current?.postMessage({
                            type: 'claim_audio',
                            tabId: tabIdRef.current,
                          });
                        }
                      }}
                      className="p-1.5 rounded-lg hover:bg-white/15 transition"
                      title={muted ? 'Unmute' : 'Mute'}
                    >
                      {muted || volume === 0 ? (
                        <VolumeX className="w-4 h-4 text-zinc-400" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={muted ? 0 : volume}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setVolume(val);
                        setMuted(val === 0);
                        if (videoRef.current) videoRef.current.volume = val;
                      }}
                      aria-label="Volume"
                      className="hidden sm:block w-16 accent-red-600 cursor-pointer"
                    />
                  </div>

                  <span className="text-xs font-mono text-zinc-300 tabular-nums">
                    {formatDuration(displayTime)}
                    {effectiveDuration > 0 ? ` / ${formatDuration(effectiveDuration)}` : ''}
                  </span>
                </div>

                {/* Right Controls: FFmpeg toggle, Speed, Subtitles, PiP, Fullscreen */}
                <div className="flex items-center gap-1 sm:gap-1.5 relative">
                  {capabilities.ffmpegAvailable && (
                    <button
                      type="button"
                      onClick={() => {
                        if (transcodeMode) {
                          setTranscodeMode(false);
                          setTranscodeOffset(0);
                        } else {
                          setTranscodeOffset(displayTime);
                          setTranscodeMode(true);
                        }
                      }}
                      title="Toggle FFmpeg Compatibility Transcode"
                      className={`px-2 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 transition ${transcodeMode
                        ? 'bg-amber-500 text-black'
                        : 'hover:bg-white/15 text-zinc-300'
                        }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span className="hidden md:inline">{transcodeMode ? 'FFmpeg On' : 'Transcode'}</span>
                    </button>
                  )}

                  {/* Playback Speed */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setShowRateMenu((v) => !v);
                        setShowSubMenu(false);
                      }}
                      disabled={!canControl}
                      className="px-2 py-1 rounded-lg hover:bg-white/15 disabled:opacity-45 text-xs font-mono text-zinc-200 transition"
                    >
                      {playbackState.playbackRate}x
                    </button>
                    {showRateMenu && (
                      <div className="absolute right-0 bottom-9 w-24 bg-[#15151e] border border-white/15 rounded-xl py-1 shadow-2xl z-40">
                        {PLAYBACK_RATES.map((rate) => (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => {
                              onSendPlayback('rate', { playbackRate: rate });
                              setShowRateMenu(false);
                            }}
                            className="w-full px-3 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between"
                          >
                            <span>{rate}x</span>
                            {playbackState.playbackRate === rate && <Check className="w-3 h-3 text-red-400" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Subtitles */}
                  {(activeVideo.subtitles ?? []).length > 0 && (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => {
                          setShowSubMenu((v) => !v);
                          setShowRateMenu(false);
                        }}
                        className={`p-1.5 rounded-lg hover:bg-white/15 transition ${selectedSubId !== 'off' ? 'text-sky-400' : 'text-zinc-200'
                          }`}
                        title="Subtitles"
                      >
                        <Captions className="w-4 h-4" />
                      </button>
                      {showSubMenu && (
                        <div className="absolute right-0 bottom-9 w-44 bg-[#15151e] border border-white/15 rounded-xl py-1 shadow-2xl z-40">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSubId('off');
                              setShowSubMenu(false);
                            }}
                            className="w-full px-3 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between"
                          >
                            <span>Off</span>
                            {selectedSubId === 'off' && <Check className="w-3 h-3 text-red-400" />}
                          </button>
                          {(activeVideo.subtitles ?? []).map((sub) => (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => {
                                setSelectedSubId(sub.id);
                                setShowSubMenu(false);
                              }}
                              className="w-full px-3 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between"
                            >
                              <span className="truncate">{sub.label}</span>
                              {selectedSubId === 'off' ? null : selectedSubId === sub.id && <Check className="w-3 h-3 text-red-400" />}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {document.pictureInPictureEnabled && (
                    <button
                      type="button"
                      onClick={() => void togglePiP()}
                      className="p-1.5 rounded-lg hover:bg-white/15 transition hidden sm:inline-flex"
                      title="Picture-in-Picture"
                    >
                      <PictureInPicture2 className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void toggleFullscreen()}
                    className="p-1.5 rounded-lg hover:bg-white/15 transition"
                    title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                  >
                    {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Reaction Bar Below Player */}
        <div className="bg-white/[0.04] border-t border-white/10 px-4 py-2.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-zinc-400 mr-1 hidden sm:inline">React:</span>
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => onSendReaction(emoji)}
                className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/20 active:scale-90 border border-white/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] text-lg flex items-center justify-center transition"
              >
                {emoji}
              </button>
            ))}
          </div>

          <div className="text-xs text-zinc-300/80 truncate hidden sm:block">
            {activeVideo ? (
              <span>
                {activeVideo.fileName}
                {(activeVideo.subtitles ?? []).length > 0
                  ? ` • ${(activeVideo.subtitles ?? []).length} CC`
                  : ''}
              </span>
            ) : (
              'Select a video to begin'
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Liquid Glass Side Drawer (Chat / Up Next / Viewers) */}
      {drawerOpen && (
        <aside className="w-full lg:w-96 h-80 lg:h-full liquid-glass rounded-[26px] flex flex-col shrink-0 overflow-hidden">
          {/* Tabs */}
          <div className="flex p-1.5 gap-1 m-2.5 mb-0 rounded-2xl bg-black/35 border border-white/10">
            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`flex-1 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${activeTab === 'chat' ? 'bg-white/15 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]' : 'text-zinc-400 hover:text-zinc-200'
                }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Chat
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              className={`flex-1 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${activeTab === 'queue' ? 'bg-white/15 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]' : 'text-zinc-400 hover:text-zinc-200'
                }`}
            >
              <ListVideo className="w-3.5 h-3.5" />
              Up Next ({queue.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('viewers')}
              className={`flex-1 py-2 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${activeTab === 'viewers' ? 'bg-white/15 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]' : 'text-zinc-400 hover:text-zinc-200'
                }`}
            >
              <Users className="w-3.5 h-3.5" />
              Viewers ({viewers.length})
            </button>
          </div>

          {/* Chat Tab */}
          {activeTab === 'chat' && (
            <>
              <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
                {chat.length === 0 ? (
                  <div className="text-center text-xs text-zinc-400 py-8">
                    No messages yet. Say hello to the room!
                  </div>
                ) : (
                  chat.map((m) =>
                    m.isSystem ? (
                      <div key={m.id} className="text-center text-[11px] text-zinc-400 py-0.5">
                        {m.text}
                      </div>
                    ) : (
                      <div key={m.id} className="p-2.5 rounded-2xl bg-white/[0.06] border border-white/10 text-sm leading-snug break-words">
                        <span className="inline-flex items-center gap-1 font-semibold text-xs mr-1.5 text-zinc-100">
                          {m.isHost && <Crown className="w-3 h-3 text-amber-300" />}
                          {m.nickname}:
                        </span>
                        <span className="text-zinc-200 text-[13px]">{m.text}</span>
                      </div>
                    )
                  )
                )}
                <div ref={chatEndRef} />
              </div>

              <form onSubmit={handleChatSubmit} className="p-3 border-t border-white/10 flex gap-2">
                <input
                  type="text"
                  maxLength={500}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Send a message..."
                  className="flex-1 liquid-input rounded-full px-4 py-2 text-xs text-white placeholder:text-zinc-500"
                />
                <button
                  type="submit"
                  className="w-9 h-9 rounded-full liquid-cta flex items-center justify-center shrink-0 transition"
                  aria-label="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          )}

          {/* Up Next Queue Tab */}
          {activeTab === 'queue' && (
            <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] text-zinc-400">
                  Auto-plays when current video finishes
                </span>
                {queue.length > 0 && canControl && (
                  <button
                    type="button"
                    onClick={onClearQueue}
                    className="text-[11px] text-rose-300 hover:text-rose-200"
                  >
                    Clear
                  </button>
                )}
              </div>

              {queuedVideos.length === 0 ? (
                <div className="text-center py-10 space-y-2">
                  <p className="text-xs text-zinc-400">Queue is empty.</p>
                  <button
                    type="button"
                    onClick={onBackToLibrary}
                    className="text-xs text-rose-300 hover:text-rose-200 font-semibold"
                  >
                    + Add videos from Library
                  </button>
                </div>
              ) : (
                queuedVideos.map(({ idx, id, item }) => (
                  <div
                    key={`${id}-${idx}`}
                    draggable={canControl}
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragIdx !== null && dragIdx !== idx && canControl) {
                        onReorderQueue(dragIdx, idx);
                      }
                      setDragIdx(null);
                    }}
                    className="flex items-center gap-2 p-2.5 rounded-2xl bg-white/[0.06] border border-white/12"
                  >
                    {canControl && <GripVertical className="w-4 h-4 text-zinc-500 cursor-grab shrink-0" />}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-white truncate">
                        {item ? item.title : id}
                      </div>
                      {item?.durationSec ? (
                        <div className="text-[11px] text-zinc-400">
                          {formatDuration(item.durationSec)}
                        </div>
                      ) : null}
                    </div>

                    {canControl && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onReorderQueue(idx, idx - 1)}
                          className="p-1 rounded hover:bg-white/10 disabled:opacity-30 text-zinc-300"
                          title="Move up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === queuedVideos.length - 1}
                          onClick={() => onReorderQueue(idx, idx + 1)}
                          className="p-1 rounded hover:bg-white/10 disabled:opacity-30 text-zinc-300"
                          title="Move down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveFromQueue(idx)}
                          className="p-1 rounded hover:bg-red-500/20 text-zinc-400 hover:text-red-400"
                          title="Remove from queue"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* Viewers & Host Controls Tab */}
          {activeTab === 'viewers' && (
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {/* Nickname editor */}
              <div className="p-2.5 rounded-2xl bg-white/[0.06] border border-white/12">
                {editingName ? (
                  <form onSubmit={handleRenameSubmit} className="flex gap-1.5">
                    <input
                      type="text"
                      maxLength={24}
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      className="flex-1 liquid-input rounded-xl px-2.5 py-1 text-xs text-white"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1 rounded-full liquid-cta text-xs font-semibold"
                    >
                      Save
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-300">
                      Signed in as <strong className="text-white">{self?.nickname}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setNameDraft(self?.nickname || '');
                        setEditingName(true);
                      }}
                      className="text-zinc-300 hover:text-white inline-flex items-center gap-1"
                    >
                      <Pencil className="w-3 h-3" /> Rename
                    </button>
                  </div>
                )}
              </div>

              {isHost && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ hostOnly: !settings.hostOnly })}
                    className={`px-2.5 py-2 rounded-2xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${settings.hostOnly
                      ? 'bg-amber-500/18 border-amber-400/45 text-amber-200'
                      : 'bg-white/[0.06] border-white/12 text-zinc-200'
                      }`}
                  >
                    <Shield className="w-3.5 h-3.5" />
                    {settings.hostOnly ? 'Host-Only On' : 'Everyone'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ locked: !settings.locked })}
                    className={`px-2.5 py-2 rounded-2xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${settings.locked
                      ? 'bg-rose-500/20 border-rose-400/45 text-rose-200'
                      : 'bg-white/[0.06] border-white/12 text-zinc-200'
                      }`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    {settings.locked ? 'Room Locked' : 'Unlocked'}
                  </button>
                </div>
              )}

              <div className="space-y-1.5">
                {viewers.map((v) => (
                  <div
                    key={v.id}
                    className="flex items-center justify-between px-3 py-2 rounded-2xl bg-white/[0.06] border border-white/10"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        style={{ backgroundColor: v.color }}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold text-white shrink-0"
                      >
                        {getInitials(v.nickname)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white flex items-center gap-1 truncate">
                          {v.nickname}
                          {v.id === self?.id && (
                            <span className="text-[10px] text-zinc-400">(you)</span>
                          )}
                          {v.isHost && (
                            <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          )}
                        </div>
                      </div>
                    </div>

                    {isHost && !v.isHost && v.id !== self?.id && (
                      <button
                        type="button"
                        onClick={() => onKickUser(v.id)}
                        className="p-1.5 rounded-lg hover:bg-red-500/20 text-zinc-400 hover:text-red-400 transition"
                        title={`Remove ${v.nickname}`}
                      >
                        <UserX className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      )}
    </div>
  );
};
