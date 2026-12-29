export interface SubtitleTrack {
  id: string;
  label: string;
  language: string;
  format: string;
}

export interface VideoItem {
  id: string;
  title: string;
  fileName: string;
  relPath: string;
  folder: string;
  ext: string;
  sizeBytes: number;
  durationSec?: number;
  width?: number;
  height?: number;
  resolution?: string;
  videoCodec?: string;
  audioCodec?: string;
  needsTranscode?: boolean;
  subtitles: SubtitleTrack[];
}

export interface Capabilities {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
}

export interface RoomSettings {
  hostOnly: boolean;
  locked: boolean;
  pinNeeded: boolean;
  mediaDir: string;
}

export interface ServerInfo {
  localUrl: string;
  lanUrl: string;
  mdnsUrl: string;
  mediaDir: string;
  mediaReady: boolean;
  capabilities: Capabilities;
  settings: RoomSettings;
  isHost: boolean;
  viewerCount: number;
}

export interface PlaybackState {
  videoId: string;
  isPlaying: boolean;
  buffering?: boolean;
  currentTime: number;
  playbackRate: number;
  updatedAtServerMs: number;
}

export interface Viewer {
  id: string;
  nickname: string;
  isHost: boolean;
  color: string;
  joinedAt: number;
}

export interface ChatMessage {
  id: string;
  senderId?: string;
  nickname: string;
  text: string;
  isHost?: boolean;
  isSystem?: boolean;
  timestamp: number;
}

export interface ReactionEvent {
  id: string;
  emoji: string;
  nickname: string;
  timestamp: number;
}

export interface FloatingReaction extends ReactionEvent {
  leftPct: number;
}

export interface WsServerMessage {
  type:
    | 'welcome'
    | 'sync_state'
    | 'sync_heartbeat'
    | 'queue_update'
    | 'settings_update'
    | 'viewers_update'
    | 'chat_message'
    | 'reaction'
    | 'library_updated'
    | 'kicked'
    | 'pong'
    | 'error';
  self?: Viewer;
  state?: PlaybackState;
  queue?: string[];
  settings?: RoomSettings;
  viewers?: Viewer[];
  chat?: ChatMessage[];
  message?: ChatMessage;
  reaction?: ReactionEvent;
  serverTimeMs?: number;
  clientTimeMs?: number;
  actor?: string;
  reason?: string;
  error?: string;
}

export interface DirEntry {
  name: string;
  path: string;
}
