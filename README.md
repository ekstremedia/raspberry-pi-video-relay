# Video Relay Station

A Dockerized video relay that receives an RTMP stream from any source (drone, camera, OBS, etc.), provides a web control panel with live preview and real-time video adjustments, and can relay the stream onward to a remote server. Lightweight enough for a Raspberry Pi, runs anywhere Docker does.

## Table of Contents

- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Starting the Relay](#starting-the-relay)
- [Pushing a Stream](#pushing-a-stream)
- [Using the Control Panel](#using-the-control-panel)
- [Relaying to a Remote Server](#relaying-to-a-remote-server)
- [Stopping the Relay](#stopping-the-relay)
- [Architecture](#architecture)
- [API Reference](#api-reference)
- [Troubleshooting](#troubleshooting)

---

## Prerequisites

You need **Docker** and **Docker Compose** installed on your machine.

### Raspberry Pi (Raspberry Pi OS)

```bash
# Install Docker
curl -fsSL https://get.docker.com | sh

# Add your user to the docker group (log out and back in after)
sudo usermod -aG docker $USER

# Verify
docker --version
docker compose version
```

### Ubuntu / Debian

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

### macOS

Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) from the Docker website.

---

## Installation

1. **Clone the repository:**

```bash
git clone https://github.com/YOUR_USERNAME/raspberry-pi-video-relay.git
cd raspberry-pi-video-relay
```

2. **Create your configuration file:**

```bash
cp .env.example .env
```

3. **Edit `.env`** if you need to change any defaults (see [Configuration](#configuration) below). The defaults work out of the box for most setups.

That's it. Docker handles everything else.

---

## Configuration

All settings live in the `.env` file. Edit it with any text editor:

```bash
nano .env
```

| Variable | Default | Description |
|----------|---------|-------------|
| `STREAM_KEY` | `live` | Identifier for the stream (used internally) |
| `RTMP_PORT` | `1935` | Port for RTMP ingest (where sources push to) |
| `HLS_PORT` | `8888` | Port for HLS playback (browser video) |
| `WEB_PORT` | `8080` | Port for the web control panel |
| `RELAY_ENABLED` | `false` | Auto-start relay to remote server on boot |
| `RELAY_URL` | *(empty)* | Destination RTMP URL for relaying |

### Port conflicts

If any port is already in use on your machine, change it in `.env`:

```env
WEB_PORT=9090
RTMP_PORT=1936
HLS_PORT=8889
```

---

## Starting the Relay

```bash
./start.sh
```

This will:
1. Create `.env` from the example if it doesn't exist
2. Build the Docker images (first run downloads dependencies, takes a few minutes)
3. Start both containers in the background
4. Print the URLs you need

Example output:

```
===================================
  Video Relay is running!
===================================

  Control Panel:  http://192.168.1.50:8080
  RTMP Ingest:    rtmp://192.168.1.50:1935/incoming
  HLS Playback:   http://192.168.1.50:8888/live

Push a stream to the RTMP ingest URL to get started.
```

To watch the logs in real time:

```bash
docker compose logs -f
```

---

## Pushing a Stream

Send an RTMP stream to the ingest URL shown at startup. Replace `<relay-ip>` with the IP address of the machine running the relay.

```
rtmp://<relay-ip>:1935/incoming
```

### Test pattern (ffmpeg)

Quick way to verify everything works without a real camera:

```bash
ffmpeg -re -f lavfi -i testsrc=size=1280x720:rate=30 \
  -f lavfi -i sine=frequency=440:sample_rate=44100 \
  -c:v libx264 -preset ultrafast -c:a aac \
  -f flv rtmp://<relay-ip>:1935/incoming
```

### OBS Studio

1. Open **Settings > Stream**
2. Set Service to **Custom**
3. Server: `rtmp://<relay-ip>:1935/incoming`
4. Leave Stream Key empty
5. Click **Start Streaming**

### DJI RC Pro / DJI drones

1. Go to **Settings > Live**
2. Select **RTMP** as the protocol
3. Enter: `rtmp://<relay-ip>:1935/incoming`
4. Start the live stream

### Any RTMP encoder

Any software or hardware that outputs RTMP works. Just point it at `rtmp://<relay-ip>:1935/incoming`.

---

## Using the Control Panel

Open `http://<relay-ip>:8080` in a browser. Works on desktop, tablet, and phone.

### Video Preview

The large player area shows a live HLS preview of the processed stream. When no stream is being pushed, it shows "Waiting for stream..." and automatically connects when one appears.

### Stream Info

Displays the RTMP ingest URL and HLS playback URL. Click either URL to copy it to your clipboard.

### Video Processing

The processor sits between the incoming stream and the output. By default it runs in **passthrough mode** (`-c copy`) which uses near-zero CPU.

- **Processor toggle** — Turn the processor on/off
- **H-Flip / V-Flip** — Mirror the video horizontally or vertically
- **Brightness** — Adjust from -1.0 (dark) to 1.0 (bright), default 0
- **Contrast** — Adjust from 0 to 3.0, default 1.0
- **Saturation** — Adjust from 0 (grayscale) to 3.0 (vivid), default 1.0
- **Gamma** — Adjust from 0.1 to 5.0, default 1.0
- **Reset All** — Return all settings to defaults
- **Apply** — Send current settings to the processor

When any filter is active, the processor re-encodes the video using `libx264 ultrafast`. This uses more CPU but enables the adjustments. There is a brief (~1-3 second) interruption when settings change.

### Relay

Forward the processed stream to a remote RTMP server (YouTube Live, Twitch, a VPS, etc.):

1. Enter the destination URL in the **Dest URL** field (e.g., `rtmp://your-server.com:1935/live/streamkey`)
2. Click **Save**
3. Toggle **Enable** on

The relay copies the stream without re-encoding (`-c copy`), so it adds negligible CPU load.

---

## Relaying to a Remote Server

### Manual (via control panel)

Use the Relay card in the control panel as described above.

### Automatic on boot

Set these in `.env` to auto-start the relay when the containers come up:

```env
RELAY_ENABLED=true
RELAY_URL=rtmp://your-server.com:1935/live/streamkey
```

Then restart:

```bash
./stop.sh && ./start.sh
```

### Example destinations

```env
# YouTube Live
RELAY_URL=rtmp://a.rtmp.youtube.com/live2/YOUR-STREAM-KEY

# Twitch
RELAY_URL=rtmp://live.twitch.tv/app/YOUR-STREAM-KEY

# Custom VPS running MediaMTX, Nginx-RTMP, etc.
RELAY_URL=rtmp://your-server.com:1935/live/stream
```

---

## Stopping the Relay

```bash
./stop.sh
```

This stops and removes both containers. Your configuration (`.env`, `mediamtx.yml`) is preserved.

To restart:

```bash
./start.sh
```

---

## Architecture

```
Any RTMP Source ──RTMP──> MediaMTX container (ingest + HLS + RTSP)
                              |-- path /incoming (raw input)
                              '-- path /live (processed output)

Web container (Node.js + ffmpeg):
  |-- Express control panel on :8080
  |     |-- Live HLS preview player
  |     |-- Video adjustment controls
  |     |-- Relay controls
  |     '-- Stream status display
  |-- ffmpeg processor (child process)
  |     '-- rtsp://mediamtx:8554/incoming -> [filters] -> rtsp://mediamtx:8554/live
  '-- ffmpeg relay (child process)
        '-- rtsp://mediamtx:8554/live -c copy -> rtmp://RELAY_URL
```

**Two containers total:**

| Container | Image | Role |
|-----------|-------|------|
| `mediamtx` | `bluenviron/mediamtx:latest-ffmpeg` | RTMP/RTSP/HLS media server |
| `video-relay-web` | Custom (Node 20 + ffmpeg) | Control panel + stream processing |

**Internal communication** between containers uses RTSP over TCP on port 8554.

---

## API Reference

The web server exposes a REST API on port 8080. All POST endpoints accept JSON bodies.

### Status & Config

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/config` | Returns RTMP ingest URL, HLS playback URL, stream key |
| `GET` | `/api/status` | Returns processor and relay state |

### Processor

| Method | Endpoint | Body | Description |
|--------|----------|------|-------------|
| `POST` | `/api/processor/start` | *(none)* | Start the processor |
| `POST` | `/api/processor/stop` | *(none)* | Stop the processor |
| `POST` | `/api/processor/settings` | `{ hflip, vflip, brightness, contrast, saturation, gamma }` | Update filter settings (restarts processor) |

### Relay

| Method | Endpoint | Body | Description |
|--------|----------|------|-------------|
| `POST` | `/api/relay/start` | *(none)* | Start relaying to configured URL |
| `POST` | `/api/relay/stop` | *(none)* | Stop the relay |
| `POST` | `/api/relay/config` | `{ "url": "rtmp://..." }` | Set the relay destination URL |

### Example API usage

```bash
# Check status
curl http://localhost:8080/api/status

# Start processor
curl -X POST http://localhost:8080/api/processor/start

# Apply horizontal flip + boost saturation
curl -X POST http://localhost:8080/api/processor/settings \
  -H 'Content-Type: application/json' \
  -d '{"hflip": true, "saturation": 1.5}'

# Set relay URL and start
curl -X POST http://localhost:8080/api/relay/config \
  -H 'Content-Type: application/json' \
  -d '{"url": "rtmp://your-server.com:1935/live/key"}'
curl -X POST http://localhost:8080/api/relay/start
```

---

## Troubleshooting

### No video in the control panel

- **Is a stream being pushed?** Check MediaMTX logs for `is publishing to path 'incoming'`:
  ```bash
  docker compose logs mediamtx
  ```
- **Is the processor running?** Check status:
  ```bash
  curl http://localhost:8080/api/status
  ```
  If the processor is not running, start it via the control panel or API.
- **Is port 8888 accessible?** The browser needs to reach the HLS port directly. Check firewall rules.

### Control panel loads but player says "Waiting for stream"

The HLS player connects to port 8888 on the same hostname you used to open the control panel. If you're behind a reverse proxy or NAT, make sure port 8888 is also forwarded.

### Processor keeps restarting

This is normal when no source stream is being pushed. The processor retries every 5 seconds. Once a stream arrives at `/incoming`, it connects automatically.

### High CPU usage

When video filters are active (flip, brightness, etc.), the processor re-encodes the video using libx264. On a Raspberry Pi this can use significant CPU.

To reduce CPU usage:
- Disable all filters (click **Reset All** then **Apply**) — the processor switches to passthrough mode
- Use a lower resolution source stream

### Relay won't connect

- Verify the destination URL is correct and the server is accepting connections
- Check firewall rules on both ends
- Review relay logs:
  ```bash
  docker compose logs -f web
  ```
- The relay auto-reconnects every 5 seconds if the connection drops

### Containers won't start

```bash
# Check what's happening
docker compose logs

# Full reset — rebuild from scratch
docker compose down
docker compose up -d --build
```

### Port already in use

Change the conflicting port in `.env` and restart:

```bash
# Example: change web panel to port 9090
echo "WEB_PORT=9090" >> .env
./stop.sh && ./start.sh
```
