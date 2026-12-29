import React, { useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  FolderOpen,
  Lock,
  RefreshCw,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { RoomSettings, ServerInfo } from '../types';

interface QRModalProps {
  open: boolean;
  onClose: () => void;
  info: ServerInfo;
  settings: RoomSettings;
  isHost: boolean;
  hostToken: string;
  viewerCount: number;
  onUpdateSettings: (patch: { hostOnly?: boolean; locked?: boolean }) => void;
  onRescan: () => Promise<void>;
  onChangeFolder: (newPath: string) => Promise<string | null>;
  onPickFolder: () => Promise<string | null>;
}

export const QRModal: React.FC<QRModalProps> = ({
  open,
  onClose,
  info,
  settings,
  isHost,
  viewerCount,
  onUpdateSettings,
  onRescan,
  onChangeFolder,
  onPickFolder,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [rescanning, setRescanning] = useState(false);
  const [picking, setPicking] = useState(false);
  const [folderDraft, setFolderDraft] = useState(settings.mediaDir || info.mediaDir || '');
  const [folderErr, setFolderErr] = useState<string | null>(null);

  if (!open) return null;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard might be blocked over plain HTTP on some browsers
    }
  };

  const handleRescan = async () => {
    setRescanning(true);
    try {
      await onRescan();
    } finally {
      setRescanning(false);
    }
  };

  const handleFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFolderErr(null);
    const err = await onChangeFolder(folderDraft);
    if (err) setFolderErr(err);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md liquid-glass-elevated rounded-[28px] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div>
            <h2 className="text-base font-bold text-white">Invite Friends Nearby</h2>
            <p className="text-xs text-zinc-400">Same Wi-Fi or Hotspot • Zero Install</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-zinc-200 flex items-center justify-center transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          <div className="flex flex-col items-center">
            <div className="p-3.5 bg-white rounded-3xl shadow-[0_18px_48px_rgba(0,0,0,0.6)] ring-4 ring-white/20">
              <img
                src="/api/qr"
                alt="Local Tube Join QR Code"
                className="w-44 h-44 object-contain"
              />
            </div>
            <span className="mt-3 liquid-pill rounded-full px-3 py-1 text-xs text-zinc-200 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-emerald-400" />
              {viewerCount} {viewerCount === 1 ? 'viewer' : 'viewers'} connected
            </span>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between bg-white/[0.06] border border-white/12 rounded-2xl px-4 py-2.5">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wider text-zinc-400">LAN IP URL</div>
                <div className="text-sm font-mono text-white truncate">{info.lanUrl}</div>
              </div>
              <button
                type="button"
                onClick={() => void copyText('lan', info.lanUrl)}
                className="ml-2 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-medium text-white inline-flex items-center gap-1 shrink-0 transition"
              >
                {copiedKey === 'lan' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'lan' ? 'Copied' : 'Copy'}
              </button>
            </div>

            <div className="flex items-center justify-between bg-white/[0.06] border border-white/12 rounded-2xl px-4 py-2.5">
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wider text-zinc-400">mDNS Discovery</div>
                <div className="text-sm font-mono text-white truncate">{info.mdnsUrl}</div>
              </div>
              <button
                type="button"
                onClick={() => void copyText('mdns', info.mdnsUrl)}
                className="ml-2 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-medium text-white inline-flex items-center gap-1 shrink-0 transition"
              >
                {copiedKey === 'mdns' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'mdns' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          {isHost && (
            <div className="pt-4 border-t border-white/10 space-y-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
                <Crown className="w-3.5 h-3.5" /> Host Controls
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ hostOnly: !settings.hostOnly })}
                  className={`p-3 rounded-2xl border text-left transition ${
                    settings.hostOnly
                      ? 'bg-amber-500/18 border-amber-400/45 text-amber-200'
                      : 'bg-white/[0.06] border-white/12 text-zinc-200 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Shield className="w-3.5 h-3.5" />
                    Host-Only
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-1">
                    {settings.hostOnly ? 'Only host controls' : 'Everyone controls'}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onUpdateSettings({ locked: !settings.locked })}
                  className={`p-3 rounded-2xl border text-left transition ${
                    settings.locked
                      ? 'bg-rose-500/20 border-rose-400/45 text-rose-200'
                      : 'bg-white/[0.06] border-white/12 text-zinc-200 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <Lock className="w-3.5 h-3.5" />
                    Room Lock
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-1">
                    {settings.locked ? 'Locked (no new joins)' : 'Open to network'}
                  </div>
                </button>
              </div>

              <form onSubmit={handleFolderSubmit} className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs text-zinc-300">Media Folder</label>
                  <button
                    type="button"
                    disabled={picking}
                    onClick={async () => {
                      setFolderErr(null);
                      setPicking(true);
                      const err = await onPickFolder();
                      setPicking(false);
                      if (err) setFolderErr(err);
                    }}
                    className="text-xs text-rose-300 hover:text-rose-200 font-semibold inline-flex items-center gap-1"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {picking ? 'Explorer Open...' : 'Open File Explorer'}
                  </button>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={folderDraft}
                    onChange={(e) => setFolderDraft(e.target.value)}
                    className="flex-1 liquid-input rounded-xl px-3 py-1.5 text-xs text-white font-mono"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-semibold text-white inline-flex items-center gap-1 transition"
                  >
                    <FolderOpen className="w-3.5 h-3.5" /> Set
                  </button>
                </div>
                {folderErr && <p className="text-xs text-rose-400">{folderErr}</p>}
              </form>

              <button
                type="button"
                onClick={() => void handleRescan()}
                disabled={rescanning}
                className="w-full py-2.5 rounded-full liquid-pill hover:bg-white/15 text-xs font-semibold text-white flex items-center justify-center gap-2 transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${rescanning ? 'animate-spin' : ''}`} />
                {rescanning ? 'Rescanning Folder...' : 'Rescan Media Library'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
