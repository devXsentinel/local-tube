import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crown,
  Download,
  Film,
  Home,
  Library,
  QrCode,
  Shield,
  Tv,
  Users,
  WifiOff,
} from 'lucide-react';
import { AmbientBackdrop } from './components/AmbientBackdrop';
import { LandingPage } from './components/LandingPage';
import { LibraryView } from './components/LibraryView';
import { QRModal } from './components/QRModal';
import { SetupJoinScreen } from './components/SetupJoinScreen';
import { WatchRoom } from './components/WatchRoom';
import { useWatchParty } from './hooks/useWatchParty';
import { Capabilities, ServerInfo, VideoItem } from './types';

export function App() {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showLanding, setShowLanding] = useState<boolean>(() => {
    const p = window.location.pathname;
    return p === '/' || p === '/landing';
  });
  const [joined, setJoined] = useState(false);
  const [nickname, setNickname] = useState(
    () => localStorage.getItem('local_tube_nickname') || ''
  );
  const [pin, setPin] = useState('');
  const [hostToken, setHostToken] = useState(
    () => localStorage.getItem('local_tube_host_token') || ''
  );
  const [isHost, setIsHost] = useState(false);

  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [capabilities, setCapabilities] = useState<Capabilities>({
    ffmpegAvailable: false,
    ffprobeAvailable: false,
  });
  const [view, setView] = useState<'library' | 'watch'>('library');
  const [qrOpen, setQrOpen] = useState(false);
  const prevVideoIdRef = useRef('');
  const pendingPickedVideoRef = useRef<string | null>(null);

  const fetchInfo = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (hostToken) headers['X-Host-Token'] = hostToken;
      const res = await fetch('/api/info', { headers });
      if (!res.ok) throw new Error('Failed to load server info');
      const data = (await res.json()) as ServerInfo;
      setInfo(data);
      setCapabilities(data.capabilities);
      if (data.isHost) setIsHost(true);
      setLoadError(null);
    } catch {
      setLoadError('Unable to reach Local Tube server');
    }
  }, [hostToken]);

  const fetchLibrary = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (pin) headers['X-Room-Pin'] = pin;
      if (hostToken) headers['X-Host-Token'] = hostToken;
      const res = await fetch('/api/library', { headers });
      if (!res.ok) return;
      const data = await res.json();
      setVideos(data.videos || []);
      if (data.capabilities) setCapabilities(data.capabilities);
    } catch {
      // Ignore transient network errors; WS reconnect will refresh.
    }
  }, [pin, hostToken]);

  useEffect(() => {
    void fetchInfo();
  }, [fetchInfo]);

  useEffect(() => {
    if (info?.mediaReady) return;
    const timer = window.setInterval(() => {
      void fetchInfo();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [info?.mediaReady, fetchInfo]);

  const handleLibraryUpdated = useCallback(() => {
    void fetchInfo();
    void fetchLibrary();
  }, [fetchInfo, fetchLibrary]);

  const party = useWatchParty({
    enabled: joined,
    nickname,
    pin,
    hostToken,
    onLibraryUpdated: handleLibraryUpdated,
  });

  useEffect(() => {
    if (joined) {
      void fetchLibrary();
    }
  }, [joined, fetchLibrary]);

  useEffect(() => {
    const vid = party.playbackState.videoId;
    if (joined && vid && prevVideoIdRef.current !== vid) {
      prevVideoIdRef.current = vid;
      setView('watch');
    }
  }, [joined, party.playbackState.videoId]);

  useEffect(() => {
    if (joined && party.connected && pendingPickedVideoRef.current) {
      const targetId = pendingPickedVideoRef.current;
      pendingPickedVideoRef.current = null;
      party.sendPlayback('select', { videoId: targetId, currentTime: 0, isPlaying: true });
      setView('watch');
    }
  }, [joined, party.connected, party.sendPlayback]);

  const effectiveIsHost = isHost || Boolean(party.self?.isHost);
  const canControl = effectiveIsHost || !party.settings.hostOnly;

  const handleRescan = async () => {
    const headers: Record<string, string> = {};
    if (hostToken) headers['X-Host-Token'] = hostToken;
    await fetch('/api/host/rescan', { method: 'POST', headers });
    await fetchLibrary();
  };

  const handleChangeFolder = async (newPath: string): Promise<string | null> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (hostToken) headers['X-Host-Token'] = hostToken;
    const res = await fetch('/api/host/dir', {
      method: 'POST',
      headers,
      body: JSON.stringify({ path: newPath }),
    });
    const data = await res.json();
    if (!res.ok) {
      return data.error || 'Failed to update folder';
    }
    await fetchInfo();
    await fetchLibrary();
    return null;
  };

  const handlePickFolder = async (): Promise<string | null> => {
    const headers: Record<string, string> = {};
    if (hostToken) headers['X-Host-Token'] = hostToken;
    try {
      const res = await fetch('/api/host/pick-folder', { method: 'POST', headers });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Could not open File Explorer';
        if (joined) party.showToast(msg);
        return msg;
      }
      if (data.cancelled) return null;
      await fetchInfo();
      await fetchLibrary();
      if (joined) party.showToast(`Folder updated (${data.count ?? 0} videos)`);
      return null;
    } catch {
      return 'Failed to launch File Explorer';
    }
  };

  const handlePickFile = async (): Promise<{ videoId?: string; error?: string }> => {
    const headers: Record<string, string> = {};
    if (hostToken) headers['X-Host-Token'] = hostToken;
    try {
      const res = await fetch('/api/host/pick-file', { method: 'POST', headers });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Could not open File Explorer';
        if (joined) party.showToast(msg);
        return { error: msg };
      }
      if (data.cancelled) return {};
      await fetchInfo();
      await fetchLibrary();
      return { videoId: data.videoId };
    } catch {
      return { error: 'Failed to launch File Explorer' };
    }
  };

  if (showLanding) {
    return (
      <LandingPage
        viewerCount={joined ? party.viewers.length : info?.viewerCount ?? 0}
        joined={joined}
        onEnterApp={() => {
          setShowLanding(false);
        }}
      />
    );
  }

  if (loadError && !info) {
    return (
      <div className="min-h-screen bg-[#050509] text-zinc-200 flex items-center justify-center p-6 relative">
        <AmbientBackdrop />
        <div className="relative z-10 liquid-glass-elevated rounded-3xl p-8 text-center space-y-3 max-w-sm">
          <WifiOff className="w-10 h-10 text-rose-400 mx-auto" />
          <h1 className="text-lg font-semibold">Connection Lost</h1>
          <p className="text-sm text-zinc-400">{loadError}</p>
          <button
            type="button"
            onClick={() => void fetchInfo()}
            className="px-5 py-2 rounded-full liquid-cta text-sm font-semibold"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!info) {
    return (
      <div className="min-h-screen bg-[#050509] flex items-center justify-center text-zinc-300 text-sm relative">
        <AmbientBackdrop />
        <span className="relative z-10 liquid-pill rounded-full px-5 py-2.5">
          Connecting to Local Tube...
        </span>
      </div>
    );
  }

  if (party.kickedReason) {
    return (
      <div className="min-h-screen bg-[#050509] text-zinc-200 flex items-center justify-center p-6 relative">
        <AmbientBackdrop />
        <div className="relative z-10 max-w-sm text-center space-y-3 liquid-glass-elevated rounded-3xl p-7">
          <Shield className="w-10 h-10 text-rose-400 mx-auto" />
          <h1 className="text-lg font-semibold text-white">Removed from Watch Party</h1>
          <p className="text-sm text-zinc-400">{party.kickedReason}</p>
        </div>
      </div>
    );
  }

  if (!joined) {
    return (
      <SetupJoinScreen
        info={info}
        initialNickname={nickname}
        initialHostToken={hostToken}
        onBackToLanding={() => setShowLanding(true)}
        onMediaDirChanged={fetchInfo}
        onPickFolder={handlePickFolder}
        onPickFile={handlePickFile}
        onQueuePickedMovie={(vid) => {
          pendingPickedVideoRef.current = vid;
        }}
        onJoin={({ nickname: n, pin: p, hostToken: t, isHost: h }) => {
          setNickname(n);
          setPin(p);
          setHostToken(t);
          setIsHost(h);
          setJoined(true);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#050509] text-zinc-100 flex flex-col relative">
      <AmbientBackdrop />

      {/* Floating Apple visionOS Liquid Glass Top Navbar */}
      <div className="sticky top-0 z-40 px-2.5 sm:px-5 pt-2.5 pb-1">
        <header className="h-13 sm:h-14 liquid-pill rounded-full px-2.5 sm:px-4 py-1.5 flex items-center justify-between gap-1.5 sm:gap-3">
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setView('library')}
              className="flex items-center gap-2 shrink-0"
              aria-label="Local Tube Home"
            >
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl liquid-cta flex items-center justify-center">
                <Film className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-white" />
              </div>
              <span className="font-bold tracking-tight text-white hidden sm:inline">
                Local Tube
              </span>
            </button>

            <nav className="flex items-center bg-black/35 border border-white/10 rounded-full p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setView('library')}
                className={`px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap transition ${
                  view === 'library'
                    ? 'bg-white text-black shadow-sm'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                <Library className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span>Library</span>
              </button>
              <button
                type="button"
                onClick={() => setView('watch')}
                className={`px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-semibold inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap transition ${
                  view === 'watch'
                    ? 'liquid-cta'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                <Tv className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span>Theater</span>
                {party.playbackState.videoId && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                )}
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {effectiveIsHost && (
              <span className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/18 border border-amber-400/35 text-amber-200 text-xs font-semibold whitespace-nowrap">
                <Crown className="w-3.5 h-3.5" /> Host
              </span>
            )}

            <div className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/12 text-xs text-zinc-200 whitespace-nowrap">
              <Users className="w-3.5 h-3.5 text-emerald-400" />
              {party.viewers.length}
            </div>

            <button
              type="button"
              onClick={() => setShowLanding(true)}
              title="Landing Page & Download .exe"
              className="p-1.5 sm:px-3 sm:py-1.5 rounded-full bg-white/[0.06] hover:bg-white/15 border border-white/12 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 shrink-0 transition"
            >
              <Home className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Home</span>
            </button>

            <a
              href="/api/download/local-tube.exe"
              download="local-tube.exe"
              title="Download local-tube.exe"
              className="hidden xl:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.06] hover:bg-white/15 border border-white/12 text-xs font-medium text-zinc-200 transition"
            >
              <Download className="w-3.5 h-3.5 text-rose-300" />
              <span>.exe</span>
            </a>

            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="px-2.5 sm:px-3.5 py-1.5 rounded-full liquid-cta text-[11px] sm:text-xs font-bold inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 transition"
            >
              <QrCode className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">{effectiveIsHost ? 'Share' : 'Invite'}</span>
              <span className="hidden sm:inline">{effectiveIsHost ? 'Share / Host' : 'Invite'}</span>
            </button>
          </div>
        </header>
      </div>

      {/* Toast Notification */}
      {party.errorToast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-full liquid-glass-elevated border-rose-400/40 text-xs font-semibold text-white">
          {party.errorToast}
        </div>
      )}

      {/* Active View */}
      <main className="flex-1 relative z-10">
        {view === 'library' ? (
          <LibraryView
            videos={videos}
            capabilities={capabilities}
            activeVideoId={party.playbackState.videoId}
            queue={party.queue}
            canControl={canControl}
            isHost={effectiveIsHost}
            onPlayNow={(videoId) => {
              party.sendPlayback('select', { videoId, currentTime: 0, isPlaying: true });
              setView('watch');
            }}
            onAddToQueue={(videoId) => {
              party.addToQueue(videoId);
              party.showToast('Added to Up Next queue');
            }}
            onOpenWatchRoom={() => setView('watch')}
            onRescan={handleRescan}
            onPickFolder={handlePickFolder}
            onPickFile={handlePickFile}
          />
        ) : (
          <WatchRoom
            videos={videos}
            capabilities={capabilities}
            playbackState={party.playbackState}
            syncSignal={party.syncSignal}
            getServerNowMs={party.getServerNowMs}
            latencyMs={party.latencyMs}
            connected={party.connected}
            queue={party.queue}
            settings={party.settings}
            viewers={party.viewers}
            chat={party.chat}
            reactions={party.reactions}
            self={party.self}
            isHost={effectiveIsHost}
            pin={pin}
            hostToken={hostToken}
            onBackToLibrary={() => setView('library')}
            onSendPlayback={party.sendPlayback}
            onVideoEnded={party.sendVideoEnded}
            onSendHostProgress={party.sendHostProgress}
            onSendPlayerReady={party.sendPlayerReady}
            onRemoveFromQueue={party.removeFromQueue}
            onReorderQueue={party.reorderQueue}
            onClearQueue={party.clearQueue}
            onSendChat={party.sendChat}
            onSendReaction={party.sendReaction}
            onUpdateSettings={party.updateRoomSettings}
            onKickUser={party.kickUser}
            onRenameSelf={(name) => {
              localStorage.setItem('local_tube_nickname', name);
              setNickname(name);
              party.renameSelf(name);
            }}
          />
        )}
      </main>

      <QRModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        info={info}
        settings={party.settings}
        isHost={effectiveIsHost}
        hostToken={hostToken}
        viewerCount={party.viewers.length}
        onUpdateSettings={party.updateRoomSettings}
        onRescan={handleRescan}
        onChangeFolder={handleChangeFolder}
        onPickFolder={handlePickFolder}
      />
    </div>
  );
}

export default App;
