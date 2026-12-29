import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Crown,
  Download,
  Film,
  Play,
  QrCode,
  Radio,
  Send,
  Sparkles,
  Tv,
  Users,
  Zap,
} from 'lucide-react';
import { formatBytes } from '../utils/format';
import { AmbientBackdrop } from './AmbientBackdrop';

interface DownloadInfo {
  available: boolean;
  fileName: string;
  sizeBytes: number;
  os: string;
  arch: string;
}

interface LandingPageProps {
  viewerCount: number;
  joined: boolean;
  onEnterApp: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  viewerCount,
  joined,
  onEnterApp,
}) => {
  const [dlInfo, setDlInfo] = useState<DownloadInfo | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/download/info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: DownloadInfo | null) => {
        if (data) setDlInfo(data);
      })
      .catch(() => {});
  }, []);

  const fileName = dlInfo?.fileName || 'local-tube.exe';
  const sizeLabel =
    dlInfo?.sizeBytes && dlInfo.sizeBytes > 0
      ? formatBytes(dlInfo.sizeBytes)
      : '~8.8 MB';
  const platformLabel =
    dlInfo?.os === 'windows' || !dlInfo
      ? `Windows ${dlInfo?.arch === 'arm64' ? 'ARM64' : 'x64'}`
      : `${dlInfo.os} ${dlInfo.arch}`;

  const copyCommand = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(key);
      window.setTimeout(() => setCopiedCmd(null), 1800);
    } catch {
      // Ignore clipboard permission errors over non-HTTPS LAN origins
    }
  };

  return (
    <div className="min-h-screen bg-[#050509] text-zinc-100 relative overflow-x-hidden">
      <AmbientBackdrop />

      <div className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 pt-5 pb-16">
        {/* Floating Liquid Glass Pill Navbar */}
        <header className="liquid-pill rounded-full px-3 sm:px-4 py-2.5 flex items-center justify-between gap-3 mb-12 sm:mb-16 sticky top-4 z-40">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl liquid-cta flex items-center justify-center shrink-0">
              <Film className="w-4 h-4 text-white" />
            </div>
            <span className="font-bold tracking-tight text-white text-sm sm:text-lg whitespace-nowrap">
              Local Tube
            </span>
            <span className="hidden sm:inline-flex text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/35 text-rose-200">
              Offline Cinema
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-zinc-300">
            <a href="#features" className="hover:text-white transition">
              Features
            </a>
            <a href="#sync-engine" className="hover:text-white transition">
              Sync Engine
            </a>
            <a href="#cli" className="hover:text-white transition">
              Quick Start
            </a>
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onEnterApp}
              className="liquid-pill rounded-full px-3 sm:px-4 py-1.5 sm:py-2 text-xs font-semibold text-white hover:bg-white/15 transition inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-current shrink-0" />
              <span>{joined ? 'Back to App' : 'Open App'}</span>
            </button>
            <a
              href="/api/download/local-tube.exe"
              download={fileName}
              className="liquid-cta rounded-full px-3 sm:px-4 py-1.5 sm:py-2 text-xs font-bold transition inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Download .exe</span>
              <span className="sm:hidden">.exe</span>
            </a>
          </div>
        </header>

        {/* Hero Section */}
        <section className="text-center max-w-3xl mx-auto mb-12 sm:mb-14">
          <div className="inline-flex items-center gap-2 liquid-pill rounded-full px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-rose-200 mb-6">
            <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_10px_#34d399] animate-pulse" />
            Single Binary • Zero Install • Offline Wi-Fi Sync
          </div>

          <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight leading-[1.04] bg-gradient-to-b from-white via-white to-zinc-400 bg-clip-text text-transparent mb-5">
            Cinema Together.
            <br />
            Zero Internet Needed.
          </h1>

          <p className="text-sm sm:text-lg text-zinc-300/85 leading-relaxed max-w-2xl mx-auto mb-8">
            Run one lightweight executable on your laptop, scan the QR code from any phone on the same Wi-Fi or hotspot, and stream local movies in sub-25ms sync with live chat and floating reactions.
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5">
            <a
              href="/api/download/local-tube.exe"
              download={fileName}
              className="w-full sm:w-auto liquid-cta rounded-full px-5 sm:px-7 py-3.5 text-sm font-bold inline-flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5 transition transform hover:scale-[1.02]"
            >
              <span className="inline-flex items-center gap-2 whitespace-nowrap">
                <Download className="w-4 h-4 shrink-0" />
                <span>Download {fileName}</span>
              </span>
              <span className="text-[11px] font-medium opacity-90 sm:pl-2.5 sm:border-l sm:border-white/30 whitespace-nowrap">
                {platformLabel} • {sizeLabel}
              </span>
            </a>

            <button
              type="button"
              onClick={onEnterApp}
              className="w-full sm:w-auto liquid-pill rounded-full px-6 py-3.5 text-sm font-semibold text-white hover:bg-white/15 inline-flex items-center justify-center gap-2 transition"
            >
              <Tv className="w-4 h-4 text-rose-300" />
              <span>{joined ? 'Return to Watch Party' : 'Enter Watch Party'}</span>
              {viewerCount > 0 && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-300">
                  {viewerCount} online
                </span>
              )}
            </button>
          </div>
        </section>

        {/* visionOS Spatial Theater Showcase */}
        <section id="sync-engine" className="liquid-glass rounded-[28px] p-3 sm:p-4 mb-16">
          <div className="rounded-[20px] overflow-hidden border border-white/15 bg-[#070912]/80 grid grid-cols-1 lg:grid-cols-[1fr_300px]">
            {/* Cosmic Theater Frame */}
            <div className="relative min-h-[300px] sm:min-h-[410px] p-4 sm:p-5 flex flex-col justify-between overflow-hidden">
              <svg
                className="absolute inset-0 w-full h-full object-cover"
                viewBox="0 0 1000 560"
                preserveAspectRatio="xMidYMid slice"
                aria-hidden="true"
              >
                <defs>
                  <radialGradient id="ltSpaceGlow" cx="58%" cy="44%" r="48%">
                    <stop offset="0%" stopColor="#fb7185" stopOpacity="0.65" />
                    <stop offset="35%" stopColor="#9f1239" stopOpacity="0.4" />
                    <stop offset="70%" stopColor="#1e1b4b" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#050711" stopOpacity="0" />
                  </radialGradient>
                  <radialGradient id="ltRingGlow" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#fff7ed" />
                    <stop offset="30%" stopColor="#fb923c" />
                    <stop offset="68%" stopColor="#f43f5e" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="transparent" />
                  </radialGradient>
                </defs>
                <rect width="1000" height="560" fill="#050711" />
                <rect width="1000" height="560" fill="url(#ltSpaceGlow)" />
                <g fill="#ffffff" opacity="0.7">
                  <circle cx="130" cy="84" r="1.4" />
                  <circle cx="260" cy="64" r="1.1" />
                  <circle cx="385" cy="118" r="1.6" />
                  <circle cx="815" cy="88" r="1.5" />
                  <circle cx="910" cy="175" r="1.3" />
                  <circle cx="170" cy="240" r="1.1" />
                  <circle cx="740" cy="54" r="1.3" />
                  <circle cx="875" cy="310" r="1.5" />
                </g>
                <ellipse
                  cx="550"
                  cy="245"
                  rx="275"
                  ry="36"
                  fill="url(#ltRingGlow)"
                  opacity="0.9"
                  transform="rotate(-11 550 245)"
                />
                <circle
                  cx="550"
                  cy="245"
                  r="80"
                  fill="#030409"
                  stroke="#fda4af"
                  strokeWidth="2"
                  strokeOpacity="0.6"
                />
                <ellipse
                  cx="550"
                  cy="245"
                  rx="185"
                  ry="17"
                  fill="none"
                  stroke="#fed7aa"
                  strokeWidth="2.5"
                  opacity="0.75"
                  transform="rotate(-11 550 245)"
                />
                <path
                  d="M0,458 Q250,398 485,442 T1000,418 L1000,560 L0,560 Z"
                  fill="#070913"
                  opacity="0.95"
                />
              </svg>
              <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-transparent to-black/85 pointer-events-none" />

              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="liquid-pill rounded-full px-3.5 py-1.5 text-xs font-semibold text-white">
                  Interstellar (2014) • 1080p
                </span>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 backdrop-blur-xl">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                    Synced • 12ms
                  </span>
                  <span className="hidden sm:inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/15 border border-amber-400/35 text-amber-200 backdrop-blur-xl">
                    <Crown className="w-3 h-3" /> Host
                  </span>
                </div>
              </div>

              {/* Floating 3D Liquid Reaction Orbs */}
              <div className="relative z-10 flex flex-col items-end gap-2 my-6 pr-2">
                <div className="liquid-orb rounded-full px-3 py-1 text-xs font-semibold flex items-center gap-1.5 -translate-x-4">
                  <span className="text-base">🔥</span> Maya
                </div>
                <div className="liquid-orb rounded-full px-3 py-1 text-xs font-semibold flex items-center gap-1.5">
                  <span className="text-base">😂</span> Arjun
                </div>
                <div className="liquid-orb rounded-full px-3 py-1 text-xs font-semibold flex items-center gap-1.5 -translate-x-2">
                  <span className="text-base">❤️</span> Sam
                </div>
              </div>

              {/* Frosted Glass Transport Bar */}
              <div className="relative z-10 liquid-glass rounded-2xl p-3.5 space-y-2.5">
                <div className="h-1.5 rounded-full bg-white/20 relative overflow-hidden">
                  <div className="h-full w-[72%] bg-white/25 rounded-full absolute inset-y-0 left-0" />
                  <div className="h-full w-[48%] bg-gradient-to-r from-rose-500 to-red-400 rounded-full relative shadow-[0_0_14px_rgba(244,63,94,0.85)]" />
                </div>
                <div className="flex items-center justify-between text-xs font-medium text-zinc-200">
                  <span>1:14:22 / 2:49:04</span>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-white/10 font-mono">1.0x</span>
                    <span className="px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/35 text-sky-200">
                      CC English
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Frosted Live Chat Preview Drawer */}
            <aside className="border-t lg:border-t-0 lg:border-l border-white/10 bg-white/[0.03] p-4 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-black/35 border border-white/10 text-[11px] font-semibold text-center">
                  <div className="py-1.5 rounded-lg bg-white/15 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]">
                    Chat
                  </div>
                  <div className="py-1.5 text-zinc-400">Up Next (3)</div>
                  <div className="py-1.5 text-zinc-400">Viewers (4)</div>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="text-center text-[11px] text-zinc-500">
                    Maya joined via QR code
                  </div>
                  <div className="p-2.5 rounded-xl bg-white/[0.06] border border-white/10">
                    <strong className="text-amber-300">Ravi (Host):</strong> Docking scene coming up!
                  </div>
                  <div className="p-2.5 rounded-xl bg-white/[0.06] border border-white/10">
                    <strong className="text-white">Maya:</strong> Zero lag on Wi-Fi 🔥
                  </div>
                  <div className="p-2.5 rounded-xl bg-white/[0.06] border border-white/10">
                    <strong className="text-white">Arjun:</strong> Subtitles look crisp!
                  </div>
                </div>
              </div>

              <div className="liquid-input rounded-xl px-3 py-2 flex items-center justify-between text-xs text-zinc-500">
                <span>Message the room...</span>
                <span className="w-6 h-6 rounded-lg liquid-cta flex items-center justify-center">
                  <Send className="w-3 h-3 text-white" />
                </span>
              </div>
            </aside>
          </div>
        </section>

        {/* Bento Feature Cards */}
        <section id="features" className="mb-16">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-center mb-8">
            Built for Effortless Offline Watch Parties
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="liquid-glass rounded-3xl p-6 space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-rose-500/20 border border-rose-400/35 flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]">
                <QrCode className="w-5 h-5 text-rose-300" />
              </div>
              <h3 className="text-lg font-bold text-white">Zero-Lag LAN Discovery</h3>
              <p className="text-sm text-zinc-300/80 leading-relaxed">
                Friends scan the terminal or web QR code—or visit{' '}
                <code className="text-rose-200">local-tube.local:8080</code>—with zero apps or signups.
              </p>
            </div>

            <div className="liquid-glass rounded-3xl p-6 space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-sky-500/20 border border-sky-400/35 flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]">
                <Zap className="w-5 h-5 text-sky-300" />
              </div>
              <h3 className="text-lg font-bold text-white">Ready-Barrier + Drift Lock</h3>
              <p className="text-sm text-zinc-300/80 leading-relaxed">
                Devices pre-buffer before starting, smoothly stay within{' '}
                <strong className="text-white">&lt;25ms</strong>, and offer a ±500ms hardware offset slider.
              </p>
            </div>

            <div className="liquid-glass rounded-3xl p-6 space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-violet-500/20 border border-violet-400/35 flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]">
                <Cpu className="w-5 h-5 text-violet-300" />
              </div>
              <h3 className="text-lg font-bold text-white">Local Media Engine</h3>
              <p className="text-sm text-zinc-300/80 leading-relaxed">
                HTTP <code className="text-violet-200">206</code> byte-range seeking straight from disk, live{' '}
                <code className="text-violet-200">.srt → .vtt</code> subtitles, and optional FFmpeg fallback.
              </p>
            </div>
          </div>
        </section>

        {/* Bottom Download + CLI Quick Start */}
        <section
          id="cli"
          className="liquid-glass rounded-3xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-[1.1fr_1fr] gap-6 items-center"
        >
          <div className="space-y-4">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-300">
              <Sparkles className="w-3.5 h-3.5" /> Single Self-Contained Binary
            </div>
            <h3 className="text-2xl font-bold text-white tracking-tight">
              Download Once. Host Anywhere.
            </h3>
            <p className="text-sm text-zinc-300/80 leading-relaxed">
              Grab <code className="text-white">{fileName}</code> directly from this server—everything (Go streaming backend + React Liquid Glass UI) is embedded inside one file.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <a
                href="/api/download/local-tube.exe"
                download={fileName}
                className="liquid-cta rounded-full px-6 py-2.5 text-sm font-bold inline-flex items-center gap-2 transition"
              >
                <Download className="w-4 h-4" />
                Download {fileName}
              </a>
              <span className="text-xs text-zinc-400 inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-emerald-400" />
                <Radio className="w-3.5 h-3.5 text-rose-400" />
                MIT Open Source
              </span>
            </div>
          </div>

          <div className="liquid-input rounded-2xl p-4 sm:p-5 font-mono text-xs sm:text-sm space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-zinc-500 text-xs"># Point at any movies folder</div>
                <div className="text-zinc-100">
                  <span className="text-rose-300">./local-tube.exe</span> ./movies
                </div>
              </div>
              <button
                type="button"
                onClick={() => void copyCommand('c1', './local-tube.exe ./movies')}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 shrink-0"
                title="Copy command"
              >
                {copiedCmd === 'c1' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <div className="flex items-start justify-between gap-2 pt-2 border-t border-white/10">
              <div>
                <div className="text-zinc-500 text-xs"># Optional PIN + Host-Only mode</div>
                <div className="text-zinc-100 break-all">
                  <span className="text-rose-300">./local-tube.exe</span> --dir ./movies --pin 1234 --host-only
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  void copyCommand(
                    'c2',
                    './local-tube.exe --dir ./movies --pin 1234 --host-only'
                  )
                }
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 shrink-0"
                title="Copy command"
              >
                {copiedCmd === 'c2' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>
        </section>

        <footer className="mt-10 text-center text-xs text-zinc-500">
          Local Tube • Zero-Install Offline Watch Party • MIT License
        </footer>
      </div>
    </div>
  );
};
