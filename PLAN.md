# Drone Stream Relay – Claude Code Instructions

## Project Overview

Build a Raspberry Pi application that receives an RTMP video stream from a DJI RC Pro controller and does two things:

1. **Local HTTP preview** – Serves a web page with a live video player (HLS or WebRTC) accessible on the local network
2. **Remote relay** – Re-streams the incoming RTMP feed to a remote VPS server (configurable via `.env`)

The DJI RC Pro pushes RTMP to the Pi. The Pi acts as a relay/hub.

## Architecture

```
DJI Mavic 3 Pro
      │ (OcuSync 3+)
      ▼
DJI RC Pro ──RTMP──▶ Raspberry Pi (this project)
                         ├──▶ Local HTTP preview (HLS player on :8080)
                         └──▶ RTMP relay to remote VPS (from .env)
```

## Tech Stack

- **MediaMTX** (formerly rtsp-simple-server) – Lightweight RTMP/RTSP/HLS/WebRTC server, single Go binary, no dependencies
- **Node.js** with **Express** – Serves the local web preview page
- **ffmpeg** – Used by MediaMTX internally; also available for any custom processing
- **dotenv** – Configuration management
- **Docker Compose** (optional) – For easy deployment on the Pi

## Project Structure

```
drone-stream-relay/
├── .env                    # Configuration (relay target, stream key, ports)
├── .env.example            # Template with documentation
├── docker-compose.yml      # Optional: containerized deployment
├── mediamtx.yml            # MediaMTX configuration (generated from .env)
├── install.sh              # Setup script for Raspberry Pi (installs deps, downloads MediaMTX ARM64 binary)
├── start.sh                # Start all services
├── stop.sh                 # Stop all services
├── web/
│   ├── server.js           # Express server for local preview
│   ├── package.json
│   └── public/
│       └── index.html      # Video player page (HLS.js or native HLS)
└── README.md               # User documentation
```

## Configuration (.env)

```env
# Stream settings
STREAM_KEY=drone                    # Stream name/key for RTMP ingest
RTMP_PORT=1935                      # Local RTMP listen port
HLS_PORT=8888                       # MediaMTX HLS port
WEB_PORT=8080                       # Local web preview port

# Remote relay target (VPS)
RELAY_ENABLED=true
RELAY_URL=rtmp://your-vps.example.com:1935/live/streamkey

# Optional: authentication for ingest
# PUBLISH_USER=
# PUBLISH_PASS=
```

## Key Requirements

### 1. MediaMTX Setup
- Download the **ARM64 Linux** binary of MediaMTX (for Raspberry Pi 4/5 running 64-bit OS)
- Generate `mediamtx.yml` from `.env` values at startup
- Configure it to:
  - Listen for RTMP on port `$RTMP_PORT`
  - Serve HLS on port `$HLS_PORT`
  - When `RELAY_ENABLED=true`, use the `runOnReady` hook to launch an ffmpeg process that pushes the stream to `$RELAY_URL`
  - The ffmpeg relay command: `ffmpeg -i rtsp://localhost:8554/$STREAM_KEY -c copy -f flv $RELAY_URL`

### 2. Local Web Preview
- Express server on `$WEB_PORT`
- Serves a single HTML page with an HLS.js player pointing at `http://<pi-ip>:$HLS_PORT/$STREAM_KEY/`
- Show stream status (waiting / live / offline)
- Auto-detect the Pi's local IP and display the RTMP ingest URL for easy copy: `rtmp://<pi-ip>:1935/$STREAM_KEY`
- Keep it simple – single page, no framework, minimal styling (dark theme suits outdoor/field use)

### 3. Remote Relay
- Only active when `RELAY_ENABLED=true`
- Uses ffmpeg with `-c copy` (no transcoding) to keep CPU usage low on the Pi
- Should auto-reconnect if the relay connection drops
- Log relay status to stdout

### 4. Install Script (install.sh)
- Detect Pi architecture (arm64 vs armhf)
- Download correct MediaMTX release from GitHub
- Install ffmpeg if not present (`sudo apt install -y ffmpeg`)
- Install Node.js if not present (use NodeSource or apt)
- Run `npm install` in `web/`
- Copy `.env.example` to `.env` if `.env` doesn't exist
- Make scripts executable

### 5. Start/Stop Scripts
- `start.sh`: Read `.env`, generate mediamtx.yml, start MediaMTX in background, start web server, show status with ingest URL
- `stop.sh`: Kill MediaMTX and web server processes cleanly

## DJI RC Pro Connection Instructions (for README)

Include these steps in the README:

1. Connect the RC Pro to the same WiFi network as the Raspberry Pi
2. Power on drone and RC Pro, enter camera view
3. Tap ⋯ (three dots) → Transmission → Live Streaming Platforms → RTMP
4. Enter: `rtmp://<pi-ip>:1935/drone` (or whatever STREAM_KEY is set to)
5. Select 1080p resolution, 3 or 5 Mbps bitrate
6. **Important**: From DJI Fly v1.16.0+, a microphone must be plugged into the RC Pro to start streaming
7. Tap Start – the preview should appear on `http://<pi-ip>:8080` within a few seconds

## Notes

- Target platform: Raspberry Pi 4 or 5 running Raspberry Pi OS (64-bit)
- Keep resource usage low – no transcoding, copy streams only
- The web preview page should work on phones and tablets (responsive)
- Consider that this may be used in field conditions with limited connectivity – the local preview must work independently of internet access
- The relay to VPS is a nice-to-have that depends on mobile/internet connectivity
