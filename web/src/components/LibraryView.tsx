import React, { useMemo, useState } from 'react';
import {
  Captions,
  FileVideo,
  Film,
  Folder,
  FolderOpen,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tv,
} from 'lucide-react';
import { Capabilities, VideoItem } from '../types';
import { formatBytes, formatDuration } from '../utils/format';

interface LibraryViewProps {
  videos: VideoItem[];
  capabilities: Capabilities;
  activeVideoId: string;
  queue: string[];
  canControl: boolean;
  isHost: boolean;
  onPlayNow: (videoId: string) => void;
  onAddToQueue: (videoId: string) => void;
  onOpenWatchRoom: () => void;
  onRescan: () => Promise<void>;
  onPickFolder: () => Promise<string | null>;
  onPickFile: () => Promise<{ videoId?: string; error?: string }>;
}

const POSTER_THEMES = [
  { c1: '#1e1b4b', c2: '#be123c', c3: '#fb923c', accent: '#fed7aa', shape: 'ring' },
  { c1: '#7c2d12', c2: '#ea580c', c3: '#1c1917', accent: '#fef3c7', shape: 'dune' },
  { c1: '#0f172a', c2: '#db2777', c3: '#0284c7', accent: '#7dd3fc', shape: 'prism' },
  { c1: '#064e3b', c2: '#0ea5e9', c3: '#09090d', accent: '#a5f3fc', shape: 'city' },
  { c1: '#1e293b', c2: '#3b82f6', c3: '#0f172a', accent: '#bfdbfe', shape: 'orbit' },
  { c1: '#450a0a', c2: '#dc2626', c3: '#f59e0b', accent: '#fde68a', shape: 'sun' },
] as const;

function themeForId(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return POSTER_THEMES[Math.abs(hash) % POSTER_THEMES.length];
}

const PosterArtwork: React.FC<{ id: string }> = ({ id }) => {
  const t = themeForId(id);
  const gradId = `pg-${id}`;
  return (
    <svg
      className="absolute inset-0 w-full h-full object-cover"
      viewBox="0 0 340 190"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={t.c1} />
          <stop offset="55%" stopColor={t.c2} />
          <stop offset="100%" stopColor={t.c3} />
        </linearGradient>
      </defs>
      <rect width="340" height="190" fill={`url(#${gradId})`} />
      {t.shape === 'ring' && (
        <>
          <circle cx="220" cy="78" r="40" fill="#060813" />
          <ellipse
            cx="220"
            cy="78"
            rx="86"
            ry="13"
            fill="none"
            stroke={t.accent}
            strokeWidth="2.5"
            transform="rotate(-14 220 78)"
          />
        </>
      )}
      {t.shape === 'dune' && (
        <>
          <circle cx="170" cy="68" r="36" fill={t.accent} opacity="0.82" />
          <path d="M0,132 Q110,96 210,132 T340,115 L340,190 L0,190 Z" fill="#1d0e07" opacity="0.92" />
        </>
      )}
      {t.shape === 'prism' && (
        <>
          <polygon points="88,190 175,38 262,190" fill="#080b16" opacity="0.8" />
          <circle cx="175" cy="70" r="24" fill={t.accent} opacity="0.6" />
        </>
      )}
      {t.shape === 'city' && (
        <>
          <rect x="65" y="58" width="38" height="132" fill="#040812" opacity="0.8" />
          <rect x="120" y="36" width="52" height="154" fill="#040812" opacity="0.9" />
          <rect x="195" y="72" width="44" height="118" fill="#040812" opacity="0.75" />
        </>
      )}
      {t.shape === 'orbit' && (
        <circle cx="170" cy="92" r="50" fill="none" stroke={t.accent} strokeWidth="2" opacity="0.55" />
      )}
      {t.shape === 'sun' && (
        <circle cx="170" cy="84" r="44" fill={t.accent} opacity="0.45" />
      )}
    </svg>
  );
};

export const LibraryView: React.FC<LibraryViewProps> = ({
  videos,
  capabilities,
  activeVideoId,
  queue,
  canControl,
  isHost,
  onPlayNow,
  onAddToQueue,
  onOpenWatchRoom,
  onRescan,
  onPickFolder,
  onPickFile,
}) => {
  const [search, setSearch] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('__all__');
  const [rescanning, setRescanning] = useState(false);
  const [picking, setPicking] = useState(false);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const v of videos) {
      if (v.folder) set.add(v.folder);
    }
    return Array.from(set).sort();
  }, [videos]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return videos.filter((v) => {
      if (selectedFolder !== '__all__' && v.folder !== selectedFolder) {
        return false;
      }
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        v.fileName.toLowerCase().includes(q) ||
        v.folder.toLowerCase().includes(q)
      );
    });
  }, [videos, search, selectedFolder]);

  const activeVideo = useMemo(
    () => videos.find((v) => v.id === activeVideoId),
    [videos, activeVideoId]
  );

  const handleRescan = async () => {
    setRescanning(true);
    try {
      await onRescan();
    } finally {
      setRescanning(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6 relative z-10">
      {/* Now Playing Liquid Glass Hero Banner */}
      {activeVideo && (
        <div className="liquid-glass rounded-[26px] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gradient-to-r from-rose-500/15 via-white/[0.04] to-sky-500/10">
          <div className="flex items-center gap-4">
            <div className="hidden sm:block relative w-28 h-16 rounded-xl overflow-hidden border border-white/25 shrink-0 shadow-lg">
              <PosterArtwork id={activeVideo.id} />
            </div>
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-rose-300">
                <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse shadow-[0_0_8px_#fb7185]" />
                Now Playing in Theater
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-white">{activeVideo.title}</h2>
              <p className="text-xs text-zinc-300/80">
                {activeVideo.ext.replace('.', '').toUpperCase()} • {formatBytes(activeVideo.sizeBytes)}
                {activeVideo.durationSec ? ` • ${formatDuration(activeVideo.durationSec)}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenWatchRoom}
            className="px-5 py-2.5 rounded-full liquid-cta text-sm font-bold inline-flex items-center justify-center gap-2 transition shrink-0"
          >
            <Tv className="w-4 h-4" />
            Return to Theater
          </button>
        </div>
      )}

      {/* Search & Filter Pills */}
      <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search movies, shows, or folders..."
            className="w-full liquid-pill rounded-full pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-zinc-400 focus:outline-none focus:border-rose-400/60"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {folders.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
              <button
                type="button"
                onClick={() => setSelectedFolder('__all__')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                  selectedFolder === '__all__'
                    ? 'bg-white text-black shadow-md'
                    : 'liquid-pill text-zinc-200 hover:bg-white/15'
                }`}
              >
                All ({videos.length})
              </button>
              {folders.map((folder) => (
                <button
                  key={folder}
                  type="button"
                  onClick={() => setSelectedFolder(folder)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition ${
                    selectedFolder === folder
                      ? 'bg-white text-black shadow-md'
                      : 'liquid-pill text-zinc-200 hover:bg-white/15'
                  }`}
                >
                  <Folder className="w-3 h-3" />
                  {folder}
                </button>
              ))}
            </div>
          )}

          {isHost && (
            <>
              <button
                type="button"
                disabled={picking}
                onClick={async () => {
                  setPicking(true);
                  await onPickFolder();
                  setPicking(false);
                }}
                className="px-3.5 py-2 rounded-full liquid-pill hover:bg-white/15 disabled:opacity-50 text-xs font-semibold text-zinc-100 inline-flex items-center gap-1.5 transition"
              >
                <FolderOpen className="w-3.5 h-3.5 text-rose-300" />
                {picking ? 'Explorer Open...' : 'Choose Folder'}
              </button>
              <button
                type="button"
                disabled={picking}
                onClick={async () => {
                  setPicking(true);
                  const res = await onPickFile();
                  setPicking(false);
                  if (res.videoId) {
                    onPlayNow(res.videoId);
                  }
                }}
                className="px-3.5 py-2 rounded-full liquid-pill hover:bg-white/15 disabled:opacity-50 text-xs font-semibold text-zinc-100 inline-flex items-center gap-1.5 transition"
              >
                <FileVideo className="w-3.5 h-3.5 text-sky-300" />
                Pick Movie
              </button>
              <button
                type="button"
                onClick={() => void handleRescan()}
                disabled={rescanning}
                className="px-3.5 py-2 rounded-full liquid-pill hover:bg-white/15 text-xs font-semibold text-zinc-100 inline-flex items-center gap-1.5 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${rescanning ? 'animate-spin' : ''}`} />
                Rescan
              </button>
            </>
          )}
        </div>
      </div>

      {/* Movie Grid */}
      {filtered.length === 0 ? (
        <div className="liquid-glass rounded-3xl py-16 px-6 text-center space-y-2">
          <Film className="w-10 h-10 text-zinc-500 mx-auto" />
          <h3 className="text-base font-semibold text-white">No Videos Found</h3>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            {videos.length === 0
              ? 'No supported video files (.mp4, .webm, .mkv, .mov, .m4v) were found in the selected folder.'
              : 'No videos match your current search filter.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {filtered.map((video) => {
            const isPlayingThis = video.id === activeVideoId;
            const queuedCount = queue.filter((id) => id === video.id).length;
            const extLabel = video.ext.replace('.', '').toUpperCase();
            const subs = video.subtitles ?? [];

            return (
              <div
                key={video.id}
                className={`group liquid-glass rounded-[22px] transition-all duration-200 flex flex-col justify-between overflow-hidden ${
                  isPlayingThis
                    ? 'ring-2 ring-rose-500/70'
                    : 'hover:-translate-y-1 hover:border-white/30'
                }`}
              >
                {/* Illustrated Cinema Poster Header */}
                <div className="relative h-40 p-3.5 flex flex-col justify-between overflow-hidden border-b border-white/10">
                  <PosterArtwork id={video.id} />
                  <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-[#090a12]/95 pointer-events-none" />

                  <div className="relative z-10 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-lg bg-black/50 backdrop-blur-md border border-white/20 text-[10px] font-bold tracking-wider text-white">
                        {extLabel}
                      </span>
                      {video.resolution && (
                        <span className="px-2 py-0.5 rounded-lg bg-rose-500/25 backdrop-blur-md border border-rose-400/35 text-[10px] font-semibold text-rose-200">
                          {video.resolution}
                        </span>
                      )}
                      {subs.length > 0 && (
                        <span
                          title={`${subs.length} subtitle track(s)`}
                          className="px-1.5 py-0.5 rounded-lg bg-sky-500/25 backdrop-blur-md border border-sky-400/35 text-[10px] font-semibold text-sky-200 inline-flex items-center gap-1"
                        >
                          <Captions className="w-3 h-3" />
                          {subs.length}
                        </span>
                      )}
                    </div>

                    {video.durationSec ? (
                      <span className="text-[11px] font-mono text-white bg-black/55 backdrop-blur-md border border-white/15 px-2 py-0.5 rounded-lg">
                        {formatDuration(video.durationSec)}
                      </span>
                    ) : null}
                  </div>

                  <div className="relative z-10 flex items-end justify-between gap-2">
                    {video.folder ? (
                      <span className="text-[11px] text-zinc-200/90 inline-flex items-center gap-1 truncate">
                        <Folder className="w-3 h-3 shrink-0" />
                        {video.folder}
                      </span>
                    ) : (
                      <span className="text-[11px] text-zinc-300/80">Root Library</span>
                    )}
                    <span className="text-[11px] text-zinc-200/90 shrink-0">
                      {formatBytes(video.sizeBytes)}
                    </span>
                  </div>
                </div>

                {/* Card Body & Liquid Buttons */}
                <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold text-white line-clamp-2 leading-snug">
                      {video.title}
                    </h3>
                    {video.needsTranscode && !capabilities.ffmpegAvailable && (
                      <p className="mt-1.5 text-[11px] text-amber-300/90 inline-flex items-center gap-1">
                        <Sparkles className="w-3 h-3 shrink-0" />
                        May need browser-compatible codec
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!canControl && !isPlayingThis}
                      onClick={() => (isPlayingThis ? onOpenWatchRoom() : onPlayNow(video.id))}
                      title={
                        !canControl && !isPlayingThis
                          ? 'Host-Only mode is active'
                          : 'Play for everyone'
                      }
                      className="flex-1 py-2 px-3 rounded-full liquid-cta disabled:opacity-45 disabled:cursor-not-allowed text-xs font-bold inline-flex items-center justify-center gap-1.5 transition"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      {isPlayingThis ? 'Watching' : 'Play Now'}
                    </button>
                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={() => onAddToQueue(video.id)}
                      title={!canControl ? 'Host-Only mode is active' : 'Add to Up Next queue'}
                      className="py-2 px-3 rounded-full liquid-pill hover:bg-white/15 disabled:opacity-45 disabled:cursor-not-allowed text-zinc-100 text-xs font-semibold inline-flex items-center gap-1 transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {queuedCount > 0 ? `Queued (${queuedCount})` : 'Queue'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
