# Video Relay Station

A Dockerized video relay that receives an RTMP stream or captures directly from a USB/Pi camera, provides a web control panel with live preview and real-time video adjustments, and can relay the stream onward to a remote server. Lightweight enough for a Raspberry Pi, runs anywhere Docker does.

## Table of Contents

- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Starting the Relay](#starting-the-relay)
- [Input Sources](#input-sources)
- [Using the Control Panel](#using-the-control-panel)
- [Relaying to a Remote Server](#relaying-to-a-remote-server)
- [Viewing the Stream](#viewing-the-stream)
- [Stopping the Relay](#stopping-the-relay)
- [Settings Persistence](#settings-persistence)
- [Architecture](#architecture)
- [API Reference](#api-reference)
- [Troubleshooting](#troubleshooting)
- [Development](#development)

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
git clone https://github.com/ekstremedia/raspberry-pi-video-relay.git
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

## Input Sources

The relay supports three input modes, selectable from the control panel:

### RTMP (Network)

The default mode. Send an RTMP stream from any source to the ingest URL:

```
rtmp://<relay-ip>:1935/incoming
```

#### Test pattern (ffmpeg)

Quick way to verify everything works without a real camera:

```bash
ffmpeg -re -f lavfi -i testsrc=size=1280x720:rate=30 \
  -f lavfi -i sine=frequency=440:sample_rate=44100 \
  -c:v libx264 -preset ultrafast -c:a aac \
  -f flv rtmp://<relay-ip>:1935/incoming
```

#### OBS Studio

1. Open **Settings > Stream**
2. Set Service to **Custom**
3. Server: `rtmp://<relay-ip>:1935/incoming`
4. Leave Stream Key empty
5. Click **Start Streaming**

#### DJI Drones (Mavic 3 Pro, etc.)

DJI drones with RTMP live streaming support can push directly to the relay:

1. In the DJI Fly / DJI RC Pro, tap the **...** menu (top-right settings)
2. Find **Live Streaming** or **RTMP** under the transmission/live section
3. Enter: `rtmp://<relay-ip>:1935/incoming`
4. Start the live stream

Note: Your drone and the relay must be on the same network, or the relay must have a public IP. Not all DJI models support RTMP — check your drone's documentation.

#### Any RTMP encoder

Any software or hardware that outputs RTMP works. Just point it at `rtmp://<relay-ip>:1935/incoming`.

### USB Camera

Capture directly from a USB camera (e.g., Elgato Cam Link 4K, Logitech webcam):

1. Select **USB Camera** in the Input Source card
2. Click **Scan** to detect connected devices
3. Select your device from the list — known devices like Elgato are auto-configured
4. Toggle **Stream** on

#### Elgato Cam Link 4K

The Elgato Cam Link 4K only supports YUYV format at 1920x1080@25fps. When you scan and select an Elgato device, the control panel auto-fills these settings.

### Pi Camera (CSI)

Capture from a Raspberry Pi Camera Module connected via the CSI ribbon cable:

1. Select **Pi Camera (CSI)** in the Input Source card
2. Click **Scan** and select the device (usually `/dev/video0`)
3. Toggle **Stream** on

---

## Using the Control Panel

Open `http://<relay-ip>:8080` in a browser. Works on desktop, tablet, and phone.

### Video Preview

The large player area shows a live HLS preview of the processed stream. When no stream is active, it shows "Waiting for stream..." with context-appropriate instructions (RTMP URL or toggle hint) and automatically connects when a stream appears.

### Input Source

Choose the video input and control the stream:

- **Source selector** — Switch between RTMP, USB Camera, or Pi Camera
- **Device controls** — For USB/Pi Camera: device path, resolution, framerate, input format
- **Scan** — Detect connected video devices; known devices (Elgato, Pi Camera) auto-fill optimal settings
- **Stream toggle** — Start/stop the video stream
- **Apply Input** — Save input source changes

### Video Processing

The Filters toggle controls whether video re-encoding is active:

- **Filters toggle** — Switch between **Passthrough** (zero CPU, `-c copy`) and **Active** (re-encoding with filters)
- **H-Flip / V-Flip** — Mirror the video horizontally or vertically
- **Brightness** — Adjust from -1.0 (dark) to 1.0 (bright), default 0
- **Contrast** — Adjust from 0 to 3.0, default 1.0
- **Saturation** — Adjust from 0 (grayscale) to 3.0 (vivid), default 1.0
- **Gamma** — Adjust from 0.1 to 5.0, default 1.0
- **Reset All** — Return all filters to defaults
- **Apply** — Send current filter settings to the processor

When filters are active, the processor re-encodes using `libx264 ultrafast`. This uses more CPU but enables the adjustments. There is a brief (~1-3 second) interruption when settings change.

### Output Settings

Controls the output encoding independently of filters:

- **Resolution** — Source (passthrough) or a specific resolution (1920x1080, 1280x720, etc.)
- **Bitrate** — Auto or a specific value (1000–20000 kbps)
- **FPS** — Source or a specific framerate
- **Codec** — H.264 or H.265 (HEVC)
- **Preset** — Encoding speed/quality trade-off (Ultra Fast to Medium)

### Relay

Forward the processed stream to a remote RTMP server (YouTube Live, Twitch, a VPS, etc.):

1. Enter the destination URL in the **Dest URL** field (e.g., `rtmp://your-server.com:1935/live/streamkey`)
2. Click **Save**
3. Toggle **Enable** on

The relay copies the stream without re-encoding (`-c copy`), so it adds negligible CPU load.

### Log Panel

A log panel at the bottom of the page shows timestamped messages for all actions (stream start/stop, settings applied, device selected, etc.), making it easy to see what's happening.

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

## Viewing the Stream

### In a browser

Open the HLS playback URL directly: `http://<relay-ip>:8888/live`

### In OBS Studio (as a source)

1. Add a **Media Source**
2. Uncheck **Local File**
3. Set Input to: `rtsp://<relay-ip>:8554/live`
4. Set Input Format to: `rtsp`

### In VLC

Open a network stream: `rtsp://<relay-ip>:8554/live`

---

## Stopping the Relay

```bash
./stop.sh
```

This stops and removes both containers. Your configuration (`.env`, `mediamtx.yml`) and saved settings are preserved.

To restart:

```bash
./start.sh
```

---

## Settings Persistence

All control panel settings are automatically saved to disk and survive container restarts:

- Input source configuration (RTMP/USB/Pi Camera, device, resolution, framerate, format)
- Video filter settings (flip, brightness, contrast, saturation, gamma)
- Output encoding settings (resolution, bitrate, FPS, codec, preset)
- Relay destination URL
- Stream auto-start state (if the stream was running when the container stopped, it auto-starts on boot)

Settings are stored in a Docker named volume (`web-data`) mounted at `/app/data` inside the container.

---

## Architecture

```
Input Source ──────> MediaMTX container (ingest + HLS + RTSP)
  (RTMP / USB /       |-- path /incoming (raw input from RTMP)
   Pi Camera)         '-- path /live (processed output)

Web container (Node.js + ffmpeg):
  |-- Express control panel on :8080
  |     |-- Live HLS preview player
  |     |-- Input source selection (RTMP / USB / Pi Camera)
  |     |-- Video filter controls + output settings
  |     |-- Relay controls
  |     '-- Log panel
  |-- ffmpeg processor (child process)
  |     '-- [input source] -> [filters] -> rtsp://mediamtx:8554/live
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

The web server exposes a REST API on port 8080. All POST endpoints accept JSON bodies. All state-changing endpoints automatically persist settings to disk.

### Status & Config

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/config` | Returns RTMP ingest URL, HLS playback URL, stream key |
| `GET` | `/api/status` | Returns processor and relay state |
| `GET` | `/api/devices` | Detect connected video devices (v4l2) |

### Stream Processor

| Method | Endpoint | Body | Description |
|--------|----------|------|-------------|
| `POST` | `/api/processor/start` | *(none)* | Start the stream processor |
| `POST` | `/api/processor/stop` | *(none)* | Stop the stream processor |
| `POST` | `/api/processor/settings` | `{ hflip, vflip, brightness, contrast, saturation, gamma }` | Update filter settings (restarts if running) |
| `POST` | `/api/processor/output` | `{ resolution, bitrate, fps, codec, preset }` | Update output encoding settings (restarts if running) |
| `POST` | `/api/processor/input` | `{ type, device, width, height, framerate, inputFormat }` | Update input source (restarts if running) |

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

# Start stream processor
curl -X POST http://localhost:8080/api/processor/start

# Set input to USB camera
curl -X POST http://localhost:8080/api/processor/input \
  -H 'Content-Type: application/json' \
  -d '{"type": "usb", "device": "/dev/video0", "width": "1920", "height": "1080", "framerate": "25", "inputFormat": "yuyv422"}'

# Apply horizontal flip + boost saturation
curl -X POST http://localhost:8080/api/processor/settings \
  -H 'Content-Type: application/json' \
  -d '{"hflip": true, "saturation": 1.5}'

# Change output encoding
curl -X POST http://localhost:8080/api/processor/output \
  -H 'Content-Type: application/json' \
  -d '{"resolution": "1280x720", "bitrate": "3000", "codec": "h264"}'

# Detect connected cameras
curl http://localhost:8080/api/devices

# Set relay URL and start
curl -X POST http://localhost:8080/api/relay/config \
  -H 'Content-Type: application/json' \
  -d '{"url": "rtmp://your-server.com:1935/live/key"}'
curl -X POST http://localhost:8080/api/relay/start
```

---

## Troubleshooting

### No video in the control panel

- **Is a stream being pushed?** (RTMP mode) Check MediaMTX logs for `is publishing to path 'incoming'`:
  ```bash
  docker compose logs mediamtx
  ```
- **Is the stream running?** Check the Stream toggle in the Input Source card, or check status:
  ```bash
  curl http://localhost:8080/api/status
  ```
- **Is port 8888 accessible?** The browser needs to reach the HLS port directly. Check firewall rules.

### Control panel loads but player says "Waiting for stream"

The HLS player connects to port 8888 on the same hostname you used to open the control panel. If you're behind a reverse proxy or NAT, make sure port 8888 is also forwarded.

### USB camera not working

- **Check device access:** The Docker container runs in privileged mode with `/dev` mounted. Run `Scan` in the control panel to verify the device is detected.
- **Wrong format:** Some capture devices only support specific formats. The Elgato Cam Link 4K only works with YUYV at 1920x1080@25fps — the control panel auto-fills these when an Elgato is detected via Scan.
- **"Corrupted data (0 bytes)" messages:** This is normal for some USB capture devices (like Elgato) on the first buffer. The stream recovers automatically.

### Stream toggle flickers on/off

The stream takes 2-3 seconds to start (especially with USB cameras). The control panel has an 8-second cooldown after you toggle the stream to prevent status polling from overriding your action.

### Processor keeps restarting

This is normal when no source stream is being pushed (RTMP mode). The processor retries every 5 seconds. Once a stream arrives at `/incoming`, it connects automatically.

### High CPU usage

When video filters are active, the processor re-encodes the video using libx264. On a Raspberry Pi this can use significant CPU.

To reduce CPU usage:
- Turn off the **Filters** toggle — the processor switches to passthrough mode
- Use a lower resolution source stream
- Use the **Ultra Fast** encoding preset (default)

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

---

## Development

### Running tests

The project includes a comprehensive test suite using Jest and supertest:

```bash
cd web
npm install
npm test
```

Tests cover:
- ProcessorManager unit tests (filters, output settings, ffmpeg argument building for RTMP/USB/Pi Camera modes)
- RelayManager unit tests
- Device detection with mocked v4l2-ctl
- All API endpoints via supertest
- Settings persistence (save/load, auto-start state)

### CI

Tests run automatically on push and pull requests via GitHub Actions. The workflow uses cancel-in-progress to avoid wasting resources on superseded pushes.
