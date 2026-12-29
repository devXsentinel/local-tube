# Local Tube

**A zero-install, single-binary offline synchronized watch-party and local media server with an Apple visionOS Liquid Glass UI.**

Point **Local Tube** at any folder of local movies (or pick one directly through Windows File Explorer), share the QR code or `http://local-tube.local:8080`, and watch together in frame-aligned sync from any phone, tablet, or laptop browser on the same Wi-Fi or hotspot — **no internet, no accounts, no client apps**.

![Local Tube Landing Page](docs/images/landing-page.png)

---

## Highlights & Features

- **Single Self-Contained Binary (`local-tube.exe`):** Go backend with the compiled React + Vite + TypeScript + Tailwind frontend embedded directly via `//go:embed`.
- **Liquid Glass Landing Page + Direct `.exe` Download:** Visit `/` (or `/landing`) for an Apple visionOS-inspired landing page with a live **Download `local-tube.exe`** button (`GET /api/download/local-tube.exe`) that serves the standalone binary straight from the app.
- **Native OS File Explorer Picker:** Launch without CLI arguments and use **Open File Explorer (Folder)** or **Pick a Movie File** (`POST /api/host/pick-folder`, `POST /api/host/pick-file`) to select media on Windows, macOS, or Linux.
- **Zero-Config LAN Discovery:** Prints your LAN IP and an ASCII QR code in the terminal, renders a high-contrast SVG QR code in the web UI (`/api/qr`), and advertises `http://local-tube.local:8080` via mDNS (`zeroconf`).
- **Smart Media & Subtitle Engine:**
  - Recursively scans `.mp4`, `.webm`, `.mkv`, `.mov`, and `.m4v` files with pure-Go MP4 `mvhd` duration parsing (plus `ffprobe` metadata when installed).
  - Auto-detects matching `.srt` and `.vtt` subtitles in the same folder and converts `.srt` → WebVTT on the fly.
  - Streams via **HTTP `206 Partial Content`** byte-range requests (`http.ServeContent`) for instant scrubbing without loading files into RAM.
  - Optional `ffmpeg` fallback compatibility transcoding endpoint (`/api/stream/{id}/transcode`) plus an inline codec notice when `ffmpeg` is absent.
- **Precision Multi-Device Sync Engine:**
  - **Buffer-Ready Barrier:** When 2+ viewers are connected, `select` and `seek` pause briefly while every device buffers (`player_ready`), then release playback simultaneously with a `150ms` pre-roll.
  - **Host Screen Anchor (`host_progress`):** Host reports its real rendered `video.currentTime` every `400ms` at exact `1.0x` playback rate (zero audio stretch).
  - **Monotonic Clock + Zero-Seek Catch-Up:** Uses `performance.now()` with a multi-ping lowest-RTT Cristian filter and smooth `playbackRate` nudging (`±10%` / `±25%`) so guests converge within `< 25ms` without keyframe seek stutters.
  - **Hardware Audio/Video Offset (`-500ms` to `+500ms`):** Click the `Synced • Xms` pill to calibrate speaker or Bluetooth delay per device.
  - **Duplicate-Tab Echo Guard:** Uses `BroadcastChannel` so multiple tabs on the same host machine never play double audio.
- **Cinema Social Layer & Host Moderation:**
  - Shared drag-and-drop **Up Next** queue with auto-advance.
  - Collapsible frosted-glass **Live Chat**, floating **3D emoji reaction orbs** (`😂`, `🔥`, `😱`, `❤️`, `👏`), and **Viewers** list with Host crown badges.
  - **Host-Only** vs **Everyone** control mode, optional `--pin` room password, **Room Lock**, and **Kick Viewer**.

---

## Screenshots (Final Build)

### Host Setup & Native File Explorer Picker
Pick a folder or choose a movie directly using Windows File Explorer (or macOS/Linux native dialogs), or join with a custom display name and optional PIN.

![Local Tube Setup & File Explorer](docs/images/setup-explorer.png)

### Liquid Glass Cinema Library
Searchable movie grid with procedural poster artwork, format/resolution/subtitle badges, folder filters, **Choose Folder** / **Pick Movie** host actions, and `+ Queue`.

![Local Tube Cinema Library](docs/images/library-grid.png)

### QR Invite & Host Controls Modal
Instant LAN IP & `local-tube.local` share links, crisp SVG QR code, Host-Only toggle, Room Lock, and quick Explorer folder switching.

![Local Tube QR Invite Modal](docs/images/qr-modal.png)

### Cinema Watch Room
Floating frosted-glass HUD, live sync pill (`Synced • Xms` + offset calibration popover), custom seek/speed/subtitle/PiP/fullscreen controls, inline codec fallback notice, floating reactions, and collapsible Chat / Queue / Viewers drawer.

![Local Tube Cinema Watch Room](docs/images/watch-room.png)

---

## Quick Start

### 1. Run with a movies folder
```bash
./local-tube ./movies
```

### 2. Run with no arguments (pick via File Explorer in the browser)
```bash
./local-tube
```

### 3. Run with a PIN and Host-Only mode on port 9000
```bash
./local-tube --dir ./movies --port 9000 --pin 1234 --host-only
```

---

## CLI Options

| Flag | Default | Description |
| --- | --- | --- |
| `--dir` | `""` | Path to local video folder (also accepted as the first positional argument) |
| `--port` | `8080` | HTTP server port |
| `--pin` | `""` | Optional access PIN required for guests joining over LAN/Wi-Fi |
| `--host-only` | `false` | Start in Host-Only mode (only the host can play, pause, seek, or edit the queue) |
| `--no-browser` | `false` | Do not automatically open `http://localhost:<port>` on startup |

---

## Project Structure

```text
cmd/local-tube/main.go               CLI entrypoint, terminal/SVG QR, mDNS, .exe download, HTTP & SPA routes
internal/media/
  ├── scanner.go                     Recursive media + subtitle scanner, MP4 duration parser, ffprobe
  ├── subtitle.go                    On-the-fly .srt -> WebVTT converter & subtitle handler
  ├── stream.go                      HTTP 206 Partial Content byte-range & optional ffmpeg transcode
  ├── picker.go                      Native OS File Explorer folder & movie file dialogs
  └── media_test.go                  Unit tests for SRT->VTT, scanner/subtitles, and 206 byte-ranges
internal/sync/
  ├── hub.go                         WebSocket hub, ready-barrier, host_progress anchor, queue, chat, reactions
  ├── types.go                       Sync protocol message & room state structs
  └── hub_test.go                    Unit tests for auth, permissions, queue auto-advance, and ready-barrier
internal/static/                     //go:embed wrapper for compiled frontend bundle
web/                                 Vite + React + TypeScript + Tailwind Liquid Glass frontend
docs/images/                         Screenshots of the final build
build.ps1 / build.sh / Makefile      Single-binary and cross-platform build scripts
```

---

## Building from Source

### Prerequisites
- **Go 1.22+**
- **Node.js 18+** & **npm**
- *(Optional)* **FFmpeg / FFprobe** on `PATH` for automatic fallback transcoding and rich codec metadata

### Windows (PowerShell)
```powershell
.\build.ps1
.\bin\local-tube.exe .\movies
```

### macOS / Linux
```bash
./build.sh
./bin/local-tube ./movies
```

### Cross-Compile All Platforms
```bash
make build-all
```

---

## License

[MIT](LICENSE)
