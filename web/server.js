const express = require('express');
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const STREAM_KEY = process.env.STREAM_KEY || 'live';
const RTMP_PORT = process.env.RTMP_PORT || '1935';
const HLS_PORT = process.env.HLS_PORT || '8888';
const MEDIAMTX_HOST = 'mediamtx';
const SETTINGS_PATH = path.join(__dirname, 'data', 'settings.json');

// ---------------------------------------------------------------------------
// Settings persistence
// ---------------------------------------------------------------------------
function loadSettings() {
  try {
    const data = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
    console.log('[web] Loaded saved settings');
    return data;
  } catch (e) {
    return null;
  }
}

function saveSettings() {
  try {
    const dir = path.dirname(SETTINGS_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const data = {
      processor: {
        settings: processor.settings,
        outputSettings: processor.outputSettings,
        inputSource: processor.inputSource,
      },
      relay: { url: relay.url },
      autoStart: processor._wantRunning || processor.running,
    };
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(data, null, 2));
  } catch (e) {
    console.error('[web] Failed to save settings:', e.message);
  }
}

// ---------------------------------------------------------------------------
// Processor Manager
// ---------------------------------------------------------------------------
class ProcessorManager {
  constructor() {
    this.process = null;
    this.running = false;
    this._wantRunning = false;
    this._reconnectTimer = null;
    this.settings = {
      hflip: false,
      vflip: false,
      brightness: 0,
      contrast: 1,
      saturation: 1,
      gamma: 1,
    };
    this.outputSettings = {
      resolution: 'source',
      bitrate: 'auto',
      fps: 'source',
      codec: 'h264',
      preset: 'ultrafast',
    };
    this.inputSource = {
      type: 'rtmp',
      device: '/dev/video0',
      width: '1280',
      height: '720',
      framerate: '30',
      inputFormat: 'mjpeg',
    };
  }

  _hasFilters() {
    const s = this.settings;
    return s.hflip || s.vflip ||
      s.brightness !== 0 || s.contrast !== 1 ||
      s.saturation !== 1 || s.gamma !== 1;
  }

  _hasOutputSettings() {
    const o = this.outputSettings;
    return o.resolution !== 'source' || o.bitrate !== 'auto' || o.fps !== 'source';
  }

  _buildArgs() {
    const output = `rtsp://${MEDIAMTX_HOST}:8554/live`;
    const args = ['-hide_banner', '-loglevel', 'warning'];
    const src = this.inputSource;
    const isDevice = src.type === 'usb' || src.type === 'picamera';

    // Input section
    if (isDevice) {
      args.push('-use_wallclock_as_timestamps', '1');
      args.push('-f', 'v4l2');
      args.push('-video_size', `${src.width}x${src.height}`);
      args.push('-framerate', src.framerate);
      if (src.type === 'usb' && src.inputFormat) {
        args.push('-input_format', src.inputFormat);
      }
      args.push('-i', src.device);
    } else {
      args.push('-rtsp_transport', 'tcp');
      args.push('-i', `rtsp://${MEDIAMTX_HOST}:8554/incoming`);
    }

    // Device inputs always need encoding (can't -c copy raw v4l2)
    const needsEncode = isDevice || this._hasFilters() || this._hasOutputSettings();

    if (needsEncode) {
      const filters = [];
      if (this.settings.hflip) filters.push('hflip');
      if (this.settings.vflip) filters.push('vflip');

      const s = this.settings;
      if (s.brightness !== 0 || s.contrast !== 1 || s.saturation !== 1 || s.gamma !== 1) {
        filters.push(`eq=brightness=${s.brightness}:contrast=${s.contrast}:saturation=${s.saturation}:gamma=${s.gamma}`);
      }

      const o = this.outputSettings;
      if (o.resolution !== 'source') {
        const [w, h] = o.resolution.split('x');
        filters.push(`scale=${w}:${h}`);
      }

      if (filters.length > 0) {
        args.push('-vf', filters.join(','));
      }

      const codec = o.codec === 'h265' ? 'libx265' : 'libx264';
      args.push('-c:v', codec, '-preset', o.preset, '-tune', 'zerolatency');

      if (o.fps !== 'source') {
        args.push('-r', o.fps);
      }
      if (o.bitrate !== 'auto') {
        args.push('-b:v', `${o.bitrate}k`);
      }

      // Device inputs have no audio; RTMP keeps audio copy
      if (isDevice) {
        args.push('-an');
      } else {
        args.push('-c:a', 'copy');
      }
    } else {
      args.push('-c', 'copy');
    }

    args.push('-f', 'rtsp', '-rtsp_transport', 'tcp', output);
    return args;
  }

  start() {
    this._wantRunning = true;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this.running) return;
    const args = this._buildArgs();
    console.log('[processor] starting ffmpeg', args.join(' '));
    this.process = spawn('ffmpeg', args);
    this.running = true;

    this.process.stderr.on('data', (d) => {
      const msg = d.toString().trim();
      if (msg) console.log('[processor]', msg);
    });

    this.process.on('close', (code) => {
      console.log(`[processor] exited with code ${code}`);
      this.running = false;
      this.process = null;
      if (this._wantRunning) {
        console.log('[processor] reconnecting in 5s...');
        this._reconnectTimer = setTimeout(() => this.start(), 5000);
      }
    });
  }

  stop() {
    this._wantRunning = false;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (!this.running || !this.process) return;
    console.log('[processor] stopping');
    this.process.kill('SIGTERM');
    this.running = false;
    this.process = null;
  }

  restart() {
    const wasWanted = this._wantRunning;
    this.stop();
    if (wasWanted) {
      this._wantRunning = true;
      setTimeout(() => this.start(), 500);
    }
  }

  updateSettings(newSettings) {
    Object.assign(this.settings, newSettings);
    if (this.running) {
      this.restart();
    }
  }

  updateOutputSettings(newSettings) {
    Object.assign(this.outputSettings, newSettings);
    if (this.running) {
      this.restart();
    }
  }

  updateInputSource(newSource) {
    Object.assign(this.inputSource, newSource);
    if (this.running) {
      this.restart();
    }
  }

  status() {
    return {
      running: this.running,
      filters: this._hasFilters(),
      settings: { ...this.settings },
      outputSettings: { ...this.outputSettings },
      inputSource: { ...this.inputSource },
    };
  }
}

// ---------------------------------------------------------------------------
// Relay Manager
// ---------------------------------------------------------------------------
class RelayManager {
  constructor() {
    this.process = null;
    this.running = false;
    this.url = process.env.RELAY_URL || '';
    this.reconnectTimer = null;
  }

  start() {
    if (this.running || !this.url) return;
    const input = `rtsp://${MEDIAMTX_HOST}:8554/live`;

    const args = [
      '-hide_banner', '-loglevel', 'warning',
      '-rtsp_transport', 'tcp',
      '-i', input,
      '-c', 'copy',
      '-f', 'flv',
      this.url,
    ];

    console.log('[relay] starting ffmpeg →', this.url);
    this.process = spawn('ffmpeg', args);
    this.running = true;

    this.process.stderr.on('data', (d) => {
      const msg = d.toString().trim();
      if (msg) console.log('[relay]', msg);
    });

    this.process.on('close', (code) => {
      console.log(`[relay] exited with code ${code}`);
      this.running = false;
      this.process = null;
      // Auto-reconnect if we didn't stop intentionally
      if (this._shouldReconnect) {
        console.log('[relay] reconnecting in 5s...');
        this.reconnectTimer = setTimeout(() => this.start(), 5000);
      }
    });

    this._shouldReconnect = true;
  }

  stop() {
    this._shouldReconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (!this.process) return;
    console.log('[relay] stopping');
    this.process.kill('SIGTERM');
    this.running = false;
    this.process = null;
  }

  setUrl(url) {
    this.url = url;
  }

  status() {
    return {
      running: this.running,
      url: this.url,
    };
  }
}

// ---------------------------------------------------------------------------
// Device detection
// ---------------------------------------------------------------------------
function detectDevices() {
  try {
    const out = execSync('v4l2-ctl --list-devices 2>/dev/null', { encoding: 'utf8', timeout: 5000 });
    const devices = [];
    let currentName = '';
    for (const line of out.split('\n')) {
      if (line.trim() === '') continue;
      if (!line.startsWith('\t') && !line.startsWith(' ')) {
        // Device name line, e.g. "USB Camera (usb-0000:01:00.0-1):"
        currentName = line.replace(/:\s*$/, '').trim();
      } else {
        const dev = line.trim();
        if (dev.startsWith('/dev/video')) {
          devices.push({ device: dev, name: currentName });
        }
      }
    }
    return devices;
  } catch (e) {
    // Fallback: scan /dev/video* directly
    try {
      const files = fs.readdirSync('/dev').filter(f => f.startsWith('video'));
      return files.map(f => ({ device: `/dev/${f}`, name: f }));
    } catch (e2) {
      return [];
    }
  }
}

// ---------------------------------------------------------------------------
// Instances
// ---------------------------------------------------------------------------
const processor = new ProcessorManager();
const relay = new RelayManager();

// ---------------------------------------------------------------------------
// API Routes
// ---------------------------------------------------------------------------
app.get('/api/config', (req, res) => {
  const host = req.hostname;
  res.json({
    rtmpIngestUrl: `rtmp://${host}:${RTMP_PORT}/incoming`,
    hlsPlaybackUrl: `http://${host}:${HLS_PORT}/live`,
    hlsInternalUrl: `http://${host}:${HLS_PORT}/live`,
    streamKey: STREAM_KEY,
  });
});

app.get('/api/status', (req, res) => {
  res.json({
    processor: processor.status(),
    relay: relay.status(),
  });
});

// Processor endpoints
app.post('/api/processor/start', (req, res) => {
  processor.start();
  saveSettings();
  res.json({ ok: true, ...processor.status() });
});

app.post('/api/processor/stop', (req, res) => {
  processor.stop();
  saveSettings();
  res.json({ ok: true, ...processor.status() });
});

app.post('/api/processor/settings', (req, res) => {
  processor.updateSettings(req.body);
  saveSettings();
  res.json({ ok: true, ...processor.status() });
});

app.post('/api/processor/output', (req, res) => {
  processor.updateOutputSettings(req.body);
  saveSettings();
  res.json({ ok: true, ...processor.status() });
});

app.get('/api/devices', (req, res) => {
  res.json({ devices: detectDevices() });
});

app.post('/api/processor/input', (req, res) => {
  processor.updateInputSource(req.body);
  saveSettings();
  res.json({ ok: true, ...processor.status() });
});

// Relay endpoints
app.post('/api/relay/start', (req, res) => {
  relay.start();
  saveSettings();
  res.json({ ok: true, ...relay.status() });
});

app.post('/api/relay/stop', (req, res) => {
  relay.stop();
  saveSettings();
  res.json({ ok: true, ...relay.status() });
});

app.post('/api/relay/config', (req, res) => {
  if (req.body.url !== undefined) {
    relay.setUrl(req.body.url);
  }
  saveSettings();
  res.json({ ok: true, ...relay.status() });
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
if (require.main === module) {
  // Restore saved settings
  const saved = loadSettings();
  if (saved) {
    if (saved.processor) {
      if (saved.processor.settings) Object.assign(processor.settings, saved.processor.settings);
      if (saved.processor.outputSettings) Object.assign(processor.outputSettings, saved.processor.outputSettings);
      if (saved.processor.inputSource) Object.assign(processor.inputSource, saved.processor.inputSource);
    }
    if (saved.relay && saved.relay.url) relay.setUrl(saved.relay.url);
  }

  const PORT = 8080;
  app.listen(PORT, () => {
    console.log(`[web] Control panel running on http://0.0.0.0:${PORT}`);
    console.log(`[web] Stream key: ${STREAM_KEY}`);

    // Auto-start processor if it was running before
    if (saved && saved.autoStart) {
      setTimeout(() => {
        console.log('[web] Auto-starting processor (restored from saved settings)');
        processor.start();
      }, 3000);
    }

    // Auto-start relay if enabled
    if (process.env.RELAY_ENABLED === 'true' && relay.url) {
      setTimeout(() => {
        console.log('[web] Auto-starting relay');
        relay.start();
      }, 5000);
    }
  });
}

module.exports = { app, ProcessorManager, RelayManager, detectDevices };
