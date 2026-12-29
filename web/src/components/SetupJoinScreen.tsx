import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  FileVideo,
  Film,
  FolderOpen,
  FolderUp,
  KeyRound,
  Lock,
  Play,
  Sparkles,
  User,
} from 'lucide-react';
import { DirEntry, ServerInfo } from '../types';
import { AmbientBackdrop } from './AmbientBackdrop';

interface SetupJoinScreenProps {
  info: ServerInfo;
  initialNickname: string;
  initialHostToken: string;
  onBackToLanding: () => void;
  onJoin: (opts: { nickname: string; pin: string; hostToken: string; isHost: boolean }) => void;
  onMediaDirChanged: () => Promise<void>;
  onPickFolder: () => Promise<string | null>;
  onPickFile: () => Promise<{ videoId?: string; error?: string }>;
  onQueuePickedMovie: (videoId: string) => void;
}

export const SetupJoinScreen: React.FC<SetupJoinScreenProps> = ({
  info,
  initialNickname,
  initialHostToken,
  onBackToLanding,
  onJoin,
  onMediaDirChanged,
  onPickFolder,
  onPickFile,
  onQueuePickedMovie,
}) => {
  const [nickname, setNickname] = useState(
    initialNickname || (info.isHost ? 'Host' : '')
  );
  const [pin, setPin] = useState('');
  const [hostToken, setHostToken] = useState(initialHostToken);
  const [showHostClaim, setShowHostClaim] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const [dirInput, setDirInput] = useState(info.mediaDir || '');
  const [browsing, setBrowsing] = useState(false);
  const [browseCurrent, setBrowseCurrent] = useState('');
  const [browseParent, setBrowseParent] = useState('');
  const [browseDirs, setBrowseDirs] = useState<DirEntry[]>([]);
  const [dirError, setDirError] = useState<string | null>(null);
  const [savingDir, setSavingDir] = useState(false);
  const [pickingExplorer, setPickingExplorer] = useState(false);
  const [pickedNotice, setPickedNotice] = useState<string | null>(null);

  const effectiveIsHost = info.isHost;

  const loadBrowse = async (path?: string) => {
    setDirError(null);
    try {
      const headers: Record<string, string> = {};
      if (hostToken) headers['X-Host-Token'] = hostToken;
      const qs = path ? `?path=${encodeURIComponent(path)}` : '';
      const res = await fetch(`/api/host/browse${qs}`, { headers });
      const data = await res.json();
      if (!res.ok) {
        setDirError(data.error || 'Could not browse folder');
        return;
      }
      setBrowseCurrent(data.current || '');
      setBrowseParent(data.parent || '');
      setBrowseDirs(data.dirs || []);
      setDirInput(data.current || '');
      setBrowsing(true);
    } catch {
      setDirError('Failed to browse host directories');
    }
  };

  useEffect(() => {
    if (!info.mediaReady && effectiveIsHost) {
      void loadBrowse();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.mediaReady, effectiveIsHost]);

  const handleSetDirectory = async (pathToSet: string) => {
    if (!pathToSet.trim()) {
      setDirError('Please enter or select a folder path');
      return;
    }
    setSavingDir(true);
    setDirError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (hostToken) headers['X-Host-Token'] = hostToken;
      const res = await fetch('/api/host/dir', {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: pathToSet.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDirError(data.error || 'Invalid directory');
        return;
      }
      await onMediaDirChanged();
      setBrowsing(false);
    } catch {
      setDirError('Failed to set media folder');
    } finally {
      setSavingDir(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = nickname.trim() || (effectiveIsHost ? 'Host' : 'Movie Fan');
    setAuthError(null);
    setJoining(true);

    try {
      const res = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pin.trim(), hostToken: hostToken.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setAuthError(data.error || 'Verification failed');
        return;
      }
      localStorage.setItem('local_tube_nickname', trimmedName);
      if (hostToken.trim()) {
        localStorage.setItem('local_tube_host_token', hostToken.trim());
      }
      onJoin({
        nickname: trimmedName,
        pin: pin.trim(),
        hostToken: hostToken.trim(),
        isHost: Boolean(data.isHost),
      });
    } catch {
      setAuthError('Could not connect to Local Tube server');
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#050509] text-zinc-100 flex flex-col items-center justify-center p-4 relative overflow-hidden">
      <AmbientBackdrop />

      <div className="w-full max-w-lg relative z-10 space-y-4">
        <button
          type="button"
          onClick={onBackToLanding}
          className="liquid-pill rounded-full px-3.5 py-1.5 text-xs font-medium text-zinc-300 hover:text-white inline-flex items-center gap-1.5 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Landing &amp; Download .exe
        </button>

        <div className="liquid-glass-elevated rounded-[28px] p-6 sm:p-8">
          <div className="flex items-center gap-3.5 mb-6">
            <div className="w-12 h-12 rounded-2xl liquid-cta flex items-center justify-center shrink-0">
              <Film className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white">Local Tube</h1>
              <p className="text-xs text-zinc-400">Spatial LAN Watch Party • Zero Install</p>
            </div>
            {effectiveIsHost && (
              <span className="ml-auto inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/35">
                <Crown className="w-3.5 h-3.5" /> Host
              </span>
            )}
          </div>

          {!info.mediaReady ? (
            <div className="mb-6 p-4 rounded-2xl bg-white/[0.05] border border-white/15">
              {effectiveIsHost ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <FolderOpen className="w-4 h-4 text-rose-400" />
                    Select Your Movie Folder
                  </div>
                  <p className="text-xs text-zinc-400">
                    Open Windows File Explorer to pick a movie folder or choose a specific movie file directly.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      disabled={pickingExplorer}
                      onClick={async () => {
                        setDirError(null);
                        setPickedNotice(null);
                        setPickingExplorer(true);
                        const err = await onPickFolder();
                        setPickingExplorer(false);
                        if (err) setDirError(err);
                      }}
                      className="px-4 py-2.5 rounded-xl liquid-cta disabled:opacity-50 text-xs font-bold inline-flex items-center justify-center gap-2 transition"
                    >
                      <FolderOpen className="w-4 h-4" />
                      {pickingExplorer ? 'Waiting for Explorer...' : 'Open File Explorer (Folder)'}
                    </button>
                    <button
                      type="button"
                      disabled={pickingExplorer}
                      onClick={async () => {
                        setDirError(null);
                        setPickedNotice(null);
                        setPickingExplorer(true);
                        const res = await onPickFile();
                        setPickingExplorer(false);
                        if (res.error) setDirError(res.error);
                        else if (res.videoId) {
                          onQueuePickedMovie(res.videoId);
                          setPickedNotice('Movie selected! Click Enter Watch Party to start.');
                        }
                      }}
                      className="px-4 py-2.5 rounded-xl liquid-pill hover:bg-white/15 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center justify-center gap-2 transition"
                    >
                      <FileVideo className="w-4 h-4 text-rose-300" />
                      Pick a Movie File
                    </button>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={dirInput}
                      onChange={(e) => setDirInput(e.target.value)}
                      placeholder="Or paste folder path, e.g. D:\Movies"
                      className="flex-1 liquid-input rounded-xl px-3.5 py-2 text-sm text-white placeholder:text-zinc-500"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSetDirectory(dirInput)}
                      disabled={savingDir}
                      className="px-4 py-2 rounded-xl bg-white/12 hover:bg-white/20 disabled:opacity-50 text-xs font-semibold text-white transition"
                    >
                      {savingDir ? 'Scanning...' : 'Set'}
                    </button>
                  </div>

                  {dirError && <p className="text-xs text-rose-400">{dirError}</p>}
                  {pickedNotice && <p className="text-xs text-emerald-300">{pickedNotice}</p>}

                  {browsing && (
                    <div className="border border-white/12 rounded-xl bg-black/40 overflow-hidden">
                      <div className="flex items-center justify-between px-3 py-2 bg-white/[0.05] border-b border-white/10 text-xs">
                        <span className="truncate text-zinc-300 font-mono">{browseCurrent}</span>
                        {browseParent && (
                          <button
                            type="button"
                            onClick={() => void loadBrowse(browseParent)}
                            className="inline-flex items-center gap-1 text-zinc-300 hover:text-white shrink-0 ml-2"
                          >
                            <FolderUp className="w-3.5 h-3.5" /> Up
                          </button>
                        )}
                      </div>
                      <div className="max-h-40 overflow-y-auto divide-y divide-white/5">
                        {browseDirs.length === 0 ? (
                          <div className="px-3 py-3 text-xs text-zinc-500">No subfolders here</div>
                        ) : (
                          browseDirs.map((d) => (
                            <button
                              key={d.path}
                              type="button"
                              onClick={() => void loadBrowse(d.path)}
                              className="w-full text-left px-3 py-2 text-xs text-zinc-200 hover:bg-white/[0.06] flex items-center gap-2 transition"
                            >
                              <FolderOpen className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                              <span className="truncate">{d.name}</span>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center py-3 space-y-1">
                  <Sparkles className="w-5 h-5 text-amber-300 mx-auto" />
                  <p className="text-sm font-medium text-white">Waiting for Host Setup</p>
                  <p className="text-xs text-zinc-400">
                    The host is choosing a media folder. Enter your name below to join.
                  </p>
                </div>
              )}
            </div>
          ) : effectiveIsHost ? (
            <div className="mb-5 p-3.5 rounded-2xl bg-white/[0.04] border border-white/12 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-400 truncate font-mono" title={info.mediaDir}>
                  Folder: <strong className="text-zinc-200">{info.mediaDir}</strong>
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={pickingExplorer}
                  onClick={async () => {
                    setDirError(null);
                    setPickedNotice(null);
                    setPickingExplorer(true);
                    const err = await onPickFolder();
                    setPickingExplorer(false);
                    if (err) setDirError(err);
                  }}
                  className="flex-1 px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/15 border border-white/12 text-[11px] font-semibold text-white inline-flex items-center justify-center gap-1.5 transition"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-rose-300" />
                  {pickingExplorer ? 'Waiting...' : 'Change Folder (Explorer)'}
                </button>
                <button
                  type="button"
                  disabled={pickingExplorer}
                  onClick={async () => {
                    setDirError(null);
                    setPickedNotice(null);
                    setPickingExplorer(true);
                    const res = await onPickFile();
                    setPickingExplorer(false);
                    if (res.error) setDirError(res.error);
                    else if (res.videoId) {
                      onQueuePickedMovie(res.videoId);
                      setPickedNotice('Movie selected! Click Enter Watch Party to start.');
                    }
                  }}
                  className="flex-1 px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/15 border border-white/12 text-[11px] font-semibold text-white inline-flex items-center justify-center gap-1.5 transition"
                >
                  <FileVideo className="w-3.5 h-3.5 text-sky-300" />
                  Pick Movie File
                </button>
              </div>
              {dirError && <p className="text-xs text-rose-400">{dirError}</p>}
              {pickedNotice && <p className="text-xs text-emerald-300">{pickedNotice}</p>}
            </div>
          ) : null}

          <form onSubmit={handleJoinSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Your Display Name
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  maxLength={24}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="e.g. Alex"
                  className="w-full liquid-input rounded-2xl pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-zinc-500"
                />
              </div>
            </div>

            {info.settings.pinNeeded && !effectiveIsHost && (
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Room Access PIN
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="Enter PIN from host"
                    className="w-full liquid-input rounded-2xl pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-zinc-500"
                  />
                </div>
              </div>
            )}

            {!effectiveIsHost && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowHostClaim((v) => !v)}
                  className="text-xs text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1.5 transition"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {showHostClaim ? 'Hide host token' : 'Are you the host on another device?'}
                </button>
                {showHostClaim && (
                  <input
                    type="text"
                    value={hostToken}
                    onChange={(e) => setHostToken(e.target.value)}
                    placeholder="Enter 6-character Host Token from terminal"
                    className="mt-2 w-full liquid-input rounded-2xl px-3.5 py-2 text-sm text-white placeholder:text-zinc-500 font-mono uppercase"
                  />
                )}
              </div>
            )}

            {authError && (
              <div className="text-xs text-rose-300 bg-rose-500/15 border border-rose-400/30 rounded-xl px-3.5 py-2">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={joining || (!info.mediaReady && effectiveIsHost)}
              className="w-full py-3 rounded-full liquid-cta disabled:opacity-45 disabled:cursor-not-allowed font-bold text-sm flex items-center justify-center gap-2 transition"
            >
              <Play className="w-4 h-4 fill-current" />
              {joining ? 'Joining...' : 'Enter Watch Party'}
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-white/10 flex items-center justify-between text-xs text-zinc-400">
            <span>{info.viewerCount} online now</span>
            <span className="font-mono truncate max-w-[220px]">{info.lanUrl}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
