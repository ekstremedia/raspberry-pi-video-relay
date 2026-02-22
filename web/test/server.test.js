const request = require('supertest');
const { spawn, execSync } = require('child_process');
const fs = require('fs');

// Mock child_process.spawn so no real ffmpeg is ever launched
jest.mock('child_process', () => ({
  spawn: jest.fn(() => {
    const EventEmitter = require('events');
    const proc = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.kill = jest.fn();
    return proc;
  }),
  execSync: jest.fn(),
}));

// Mock fs selectively — keep real implementations but allow spying
jest.mock('fs', () => {
  const actual = jest.requireActual('fs');
  return {
    ...actual,
    readdirSync: jest.fn(actual.readdirSync),
    readFileSync: jest.fn(actual.readFileSync),
    writeFileSync: jest.fn(),
    existsSync: jest.fn(() => true),
    mkdirSync: jest.fn(),
  };
});

const { app, ProcessorManager, RelayManager, detectDevices } = require('../server');

// ─── ProcessorManager ────────────────────────────────────────────────────────

describe('ProcessorManager', () => {
  let pm;
  beforeEach(() => {
    pm = new ProcessorManager();
  });

  // _hasFilters
  describe('_hasFilters()', () => {
    test('defaults return false', () => {
      expect(pm._hasFilters()).toBe(false);
    });

    test('hflip triggers filters', () => {
      pm.settings.hflip = true;
      expect(pm._hasFilters()).toBe(true);
    });

    test('vflip triggers filters', () => {
      pm.settings.vflip = true;
      expect(pm._hasFilters()).toBe(true);
    });

    test('brightness !== 0 triggers filters', () => {
      pm.settings.brightness = 0.5;
      expect(pm._hasFilters()).toBe(true);
    });

    test('contrast !== 1 triggers filters', () => {
      pm.settings.contrast = 1.5;
      expect(pm._hasFilters()).toBe(true);
    });

    test('saturation !== 1 triggers filters', () => {
      pm.settings.saturation = 0.8;
      expect(pm._hasFilters()).toBe(true);
    });

    test('gamma !== 1 triggers filters', () => {
      pm.settings.gamma = 2;
      expect(pm._hasFilters()).toBe(true);
    });

    test('combination of filters', () => {
      pm.settings.hflip = true;
      pm.settings.brightness = 0.3;
      expect(pm._hasFilters()).toBe(true);
    });
  });

  // _hasOutputSettings
  describe('_hasOutputSettings()', () => {
    test('defaults return false', () => {
      expect(pm._hasOutputSettings()).toBe(false);
    });

    test('resolution !== source triggers', () => {
      pm.outputSettings.resolution = '1920x1080';
      expect(pm._hasOutputSettings()).toBe(true);
    });

    test('bitrate !== auto triggers', () => {
      pm.outputSettings.bitrate = '4000';
      expect(pm._hasOutputSettings()).toBe(true);
    });

    test('fps !== source triggers', () => {
      pm.outputSettings.fps = '30';
      expect(pm._hasOutputSettings()).toBe(true);
    });
  });

  // _buildArgs — RTMP mode
  describe('_buildArgs() — RTMP mode', () => {
    test('passthrough (no filters, no output settings) → -c copy', () => {
      const args = pm._buildArgs();
      expect(args).toContain('-c');
      expect(args).toContain('copy');
      expect(args).not.toContain('-vf');
      expect(args).not.toContain('-c:v');
    });

    test('does NOT include -use_wallclock_as_timestamps', () => {
      const args = pm._buildArgs();
      expect(args).not.toContain('-use_wallclock_as_timestamps');
    });

    test('with hflip filter → -vf hflip, -c:v libx264, -c:a copy', () => {
      pm.settings.hflip = true;
      const args = pm._buildArgs();
      const vfIdx = args.indexOf('-vf');
      expect(vfIdx).toBeGreaterThan(-1);
      expect(args[vfIdx + 1]).toContain('hflip');
      expect(args).toContain('-c:v');
      expect(args[args.indexOf('-c:v') + 1]).toBe('libx264');
      expect(args).toContain('-c:a');
      expect(args[args.indexOf('-c:a') + 1]).toBe('copy');
    });

    test('with eq filter → proper -vf chain', () => {
      pm.settings.brightness = 0.2;
      pm.settings.contrast = 1.5;
      const args = pm._buildArgs();
      const vfIdx = args.indexOf('-vf');
      expect(args[vfIdx + 1]).toContain('eq=');
      expect(args[vfIdx + 1]).toContain('brightness=0.2');
      expect(args[vfIdx + 1]).toContain('contrast=1.5');
    });

    test('with resolution → scale filter', () => {
      pm.outputSettings.resolution = '1920x1080';
      const args = pm._buildArgs();
      const vfIdx = args.indexOf('-vf');
      expect(vfIdx).toBeGreaterThan(-1);
      expect(args[vfIdx + 1]).toContain('scale=1920:1080');
    });

    test('with bitrate → -b:v', () => {
      pm.outputSettings.bitrate = '4000';
      const args = pm._buildArgs();
      expect(args).toContain('-b:v');
      expect(args[args.indexOf('-b:v') + 1]).toBe('4000k');
    });

    test('with fps → -r', () => {
      pm.outputSettings.fps = '30';
      const args = pm._buildArgs();
      expect(args).toContain('-r');
      expect(args[args.indexOf('-r') + 1]).toBe('30');
    });

    test('h265 codec → libx265', () => {
      pm.outputSettings.codec = 'h265';
      pm.outputSettings.bitrate = '3000'; // force encode
      const args = pm._buildArgs();
      expect(args).toContain('-c:v');
      expect(args[args.indexOf('-c:v') + 1]).toBe('libx265');
    });

    test('combined filters + output settings', () => {
      pm.settings.hflip = true;
      pm.settings.brightness = 0.1;
      pm.outputSettings.resolution = '1280x720';
      pm.outputSettings.bitrate = '2500';
      pm.outputSettings.fps = '24';
      const args = pm._buildArgs();
      const vf = args[args.indexOf('-vf') + 1];
      expect(vf).toContain('hflip');
      expect(vf).toContain('eq=');
      expect(vf).toContain('scale=1280:720');
      expect(args).toContain('-b:v');
      expect(args).toContain('-r');
    });
  });

  // _buildArgs — USB camera mode
  describe('_buildArgs() — USB camera mode', () => {
    beforeEach(() => {
      pm.inputSource = {
        type: 'usb',
        device: '/dev/video0',
        width: '1280',
        height: '720',
        framerate: '30',
        inputFormat: 'mjpeg',
      };
    });

    test('includes -use_wallclock_as_timestamps 1', () => {
      const args = pm._buildArgs();
      expect(args).toContain('-use_wallclock_as_timestamps');
      expect(args[args.indexOf('-use_wallclock_as_timestamps') + 1]).toBe('1');
    });

    test('produces v4l2 input args with -input_format', () => {
      const args = pm._buildArgs();
      expect(args).toContain('-f');
      expect(args[args.indexOf('-f') + 1]).toBe('v4l2');
      expect(args).toContain('-video_size');
      expect(args[args.indexOf('-video_size') + 1]).toBe('1280x720');
      expect(args).toContain('-framerate');
      expect(args[args.indexOf('-framerate') + 1]).toBe('30');
      expect(args).toContain('-input_format');
      expect(args[args.indexOf('-input_format') + 1]).toBe('mjpeg');
      expect(args).toContain('-i');
      expect(args[args.indexOf('-i') + 1]).toBe('/dev/video0');
    });

    test('forces encoding — never -c copy', () => {
      const args = pm._buildArgs();
      const cIdx = args.indexOf('-c');
      if (cIdx !== -1) {
        expect(args[cIdx + 1]).not.toBe('copy');
      }
      expect(args).toContain('-c:v');
    });

    test('uses -an (no audio)', () => {
      const args = pm._buildArgs();
      expect(args).toContain('-an');
      expect(args).not.toContain('-c:a');
    });

    test('with filters applied on top', () => {
      pm.settings.vflip = true;
      const args = pm._buildArgs();
      const vfIdx = args.indexOf('-vf');
      expect(vfIdx).toBeGreaterThan(-1);
      expect(args[vfIdx + 1]).toContain('vflip');
      expect(args).toContain('-an');
    });
  });

  // _buildArgs — Pi Camera mode
  describe('_buildArgs() — Pi Camera mode', () => {
    beforeEach(() => {
      pm.inputSource = {
        type: 'picamera',
        device: '/dev/video0',
        width: '1920',
        height: '1080',
        framerate: '30',
        inputFormat: 'h264',
      };
    });

    test('does NOT include -input_format', () => {
      const args = pm._buildArgs();
      expect(args).not.toContain('-input_format');
    });

    test('includes -use_wallclock_as_timestamps 1', () => {
      const args = pm._buildArgs();
      expect(args).toContain('-use_wallclock_as_timestamps');
      expect(args[args.indexOf('-use_wallclock_as_timestamps') + 1]).toBe('1');
    });

    test('produces v4l2 input args', () => {
      const args = pm._buildArgs();
      expect(args).toContain('-f');
      expect(args[args.indexOf('-f') + 1]).toBe('v4l2');
      expect(args).toContain('-video_size');
      expect(args).toContain('-framerate');
    });

    test('forces encoding and uses -an', () => {
      const args = pm._buildArgs();
      expect(args).toContain('-c:v');
      expect(args).toContain('-an');
      expect(args).not.toContain('-c:a');
    });
  });

  // updateSettings
  describe('updateSettings()', () => {
    test('merges partial updates correctly', () => {
      pm.updateSettings({ hflip: true, brightness: 0.5 });
      expect(pm.settings.hflip).toBe(true);
      expect(pm.settings.brightness).toBe(0.5);
      expect(pm.settings.vflip).toBe(false);
      expect(pm.settings.contrast).toBe(1);
    });
  });

  // updateOutputSettings
  describe('updateOutputSettings()', () => {
    test('merges partial updates correctly', () => {
      pm.updateOutputSettings({ resolution: '1920x1080', fps: '60' });
      expect(pm.outputSettings.resolution).toBe('1920x1080');
      expect(pm.outputSettings.fps).toBe('60');
      expect(pm.outputSettings.bitrate).toBe('auto');
      expect(pm.outputSettings.codec).toBe('h264');
    });
  });

  // updateInputSource
  describe('updateInputSource()', () => {
    test('merges partial updates correctly', () => {
      pm.updateInputSource({ type: 'usb', device: '/dev/video1' });
      expect(pm.inputSource.type).toBe('usb');
      expect(pm.inputSource.device).toBe('/dev/video1');
      expect(pm.inputSource.width).toBe('1280');
      expect(pm.inputSource.framerate).toBe('30');
    });
  });

  // status
  describe('status()', () => {
    test('returns expected shape with all fields', () => {
      const s = pm.status();
      expect(s).toHaveProperty('running', false);
      expect(s).toHaveProperty('filters', false);
      expect(s).toHaveProperty('settings');
      expect(s).toHaveProperty('outputSettings');
      expect(s).toHaveProperty('inputSource');
      expect(s.settings).toEqual(pm.settings);
      expect(s.outputSettings).toEqual(pm.outputSettings);
      expect(s.inputSource).toEqual(pm.inputSource);
    });

    test('returns copies (not references)', () => {
      const s = pm.status();
      s.settings.hflip = true;
      expect(pm.settings.hflip).toBe(false);
    });
  });
});

// ─── RelayManager ────────────────────────────────────────────────────────────

describe('RelayManager', () => {
  let rm;
  beforeEach(() => {
    rm = new RelayManager();
  });

  describe('status()', () => {
    test('returns expected shape and defaults', () => {
      const s = rm.status();
      expect(s).toHaveProperty('running', false);
      expect(s).toHaveProperty('url');
      expect(typeof s.url).toBe('string');
    });
  });

  describe('setUrl()', () => {
    test('updates url', () => {
      rm.setUrl('rtmp://example.com/live');
      expect(rm.url).toBe('rtmp://example.com/live');
      expect(rm.status().url).toBe('rtmp://example.com/live');
    });
  });

  describe('start()', () => {
    test('without url does not crash or start', () => {
      rm.url = '';
      rm.start();
      expect(rm.running).toBe(false);
    });
  });
});

// ─── detectDevices ───────────────────────────────────────────────────────────

describe('detectDevices()', () => {
  beforeEach(() => {
    execSync.mockReset();
    fs.readdirSync.mockReset();
  });

  test('parses typical v4l2-ctl output', () => {
    execSync.mockReturnValue(
      'USB Camera (usb-0000:01:00.0-1):\n' +
      '\t/dev/video0\n' +
      '\t/dev/video1\n' +
      '\n' +
      'Pi Camera (platform:soc):\n' +
      '\t/dev/video2\n'
    );

    const devices = detectDevices();
    expect(devices).toEqual([
      { device: '/dev/video0', name: 'USB Camera (usb-0000:01:00.0-1)' },
      { device: '/dev/video1', name: 'USB Camera (usb-0000:01:00.0-1)' },
      { device: '/dev/video2', name: 'Pi Camera (platform:soc)' },
    ]);
  });

  test('falls back to fs.readdirSync when execSync throws', () => {
    execSync.mockImplementation(() => { throw new Error('not found'); });
    fs.readdirSync.mockReturnValue(['video0', 'video1', 'tty0', 'sda']);

    const devices = detectDevices();
    expect(devices).toEqual([
      { device: '/dev/video0', name: 'video0' },
      { device: '/dev/video1', name: 'video1' },
    ]);
  });

  test('returns [] when both methods fail', () => {
    execSync.mockImplementation(() => { throw new Error('no v4l2'); });
    fs.readdirSync.mockImplementation(() => { throw new Error('no /dev'); });

    const devices = detectDevices();
    expect(devices).toEqual([]);
  });
});

// ─── API Integration Tests ───────────────────────────────────────────────────

describe('API Endpoints', () => {
  beforeEach(() => {
    // Reset fs mocks so saveSettings() doesn't interfere
    fs.writeFileSync.mockClear();
    fs.existsSync.mockReturnValue(true);
  });

  describe('GET /api/config', () => {
    test('returns rtmpIngestUrl, hlsPlaybackUrl, streamKey', async () => {
      const res = await request(app).get('/api/config');
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('rtmpIngestUrl');
      expect(res.body).toHaveProperty('hlsPlaybackUrl');
      expect(res.body).toHaveProperty('streamKey');
      expect(typeof res.body.rtmpIngestUrl).toBe('string');
      expect(typeof res.body.streamKey).toBe('string');
    });
  });

  describe('GET /api/status', () => {
    test('returns processor and relay objects', async () => {
      const res = await request(app).get('/api/status');
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('processor');
      expect(res.body).toHaveProperty('relay');
      expect(res.body.processor).toHaveProperty('running');
      expect(res.body.processor).toHaveProperty('settings');
      expect(res.body.processor).toHaveProperty('outputSettings');
      expect(res.body.processor).toHaveProperty('inputSource');
      expect(res.body.relay).toHaveProperty('running');
      expect(res.body.relay).toHaveProperty('url');
    });
  });

  describe('POST /api/processor/start', () => {
    test('returns ok and running status', async () => {
      const res = await request(app).post('/api/processor/start');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body).toHaveProperty('running');
    });

    test('saves settings to disk', async () => {
      await request(app).post('/api/processor/start');
      expect(fs.writeFileSync).toHaveBeenCalled();
    });
  });

  describe('POST /api/processor/stop', () => {
    test('returns ok and stopped status', async () => {
      const res = await request(app).post('/api/processor/stop');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.running).toBe(false);
    });

    test('saves settings to disk', async () => {
      await request(app).post('/api/processor/stop');
      expect(fs.writeFileSync).toHaveBeenCalled();
    });
  });

  describe('POST /api/processor/settings', () => {
    test('updates settings and returns new state', async () => {
      const res = await request(app)
        .post('/api/processor/settings')
        .send({ hflip: true, brightness: 0.3 });
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.settings.hflip).toBe(true);
      expect(res.body.settings.brightness).toBe(0.3);
    });

    test('saves settings to disk', async () => {
      await request(app)
        .post('/api/processor/settings')
        .send({ hflip: true });
      expect(fs.writeFileSync).toHaveBeenCalled();
    });
  });

  describe('POST /api/processor/output', () => {
    test('updates output settings and returns new state', async () => {
      const res = await request(app)
        .post('/api/processor/output')
        .send({ resolution: '1920x1080', codec: 'h265' });
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.outputSettings.resolution).toBe('1920x1080');
      expect(res.body.outputSettings.codec).toBe('h265');
    });

    test('saves settings to disk', async () => {
      await request(app)
        .post('/api/processor/output')
        .send({ resolution: '1280x720' });
      expect(fs.writeFileSync).toHaveBeenCalled();
    });
  });

  describe('POST /api/processor/input', () => {
    test('updates input source and returns new state', async () => {
      const res = await request(app)
        .post('/api/processor/input')
        .send({ type: 'usb', device: '/dev/video1' });
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.inputSource.type).toBe('usb');
      expect(res.body.inputSource.device).toBe('/dev/video1');
    });

    test('saves settings to disk', async () => {
      await request(app)
        .post('/api/processor/input')
        .send({ type: 'usb' });
      expect(fs.writeFileSync).toHaveBeenCalled();
    });
  });

  describe('GET /api/devices', () => {
    test('returns { devices: [...] } array', async () => {
      execSync.mockReturnValue('Camera:\n\t/dev/video0\n');
      const res = await request(app).get('/api/devices');
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('devices');
      expect(Array.isArray(res.body.devices)).toBe(true);
    });
  });

  describe('POST /api/relay/config', () => {
    test('sets URL and returns status', async () => {
      const res = await request(app)
        .post('/api/relay/config')
        .send({ url: 'rtmp://example.com/live/key' });
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.url).toBe('rtmp://example.com/live/key');
    });

    test('saves settings to disk', async () => {
      await request(app)
        .post('/api/relay/config')
        .send({ url: 'rtmp://example.com/live' });
      expect(fs.writeFileSync).toHaveBeenCalled();
    });
  });

  describe('POST /api/relay/start', () => {
    test('starts relay', async () => {
      const res = await request(app).post('/api/relay/start');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body).toHaveProperty('running');
    });
  });

  describe('POST /api/relay/stop', () => {
    test('stops relay', async () => {
      const res = await request(app).post('/api/relay/stop');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.running).toBe(false);
    });
  });
});

// ─── Settings Persistence ────────────────────────────────────────────────────

describe('Settings persistence', () => {
  test('saveSettings is called on processor start', async () => {
    fs.writeFileSync.mockClear();
    await request(app).post('/api/processor/start');
    expect(fs.writeFileSync).toHaveBeenCalled();
    const written = JSON.parse(fs.writeFileSync.mock.calls[0][1]);
    expect(written).toHaveProperty('processor');
    expect(written).toHaveProperty('relay');
    expect(written).toHaveProperty('autoStart');
  });

  test('saved data includes all processor settings', async () => {
    fs.writeFileSync.mockClear();
    await request(app)
      .post('/api/processor/settings')
      .send({ hflip: true, brightness: 0.5 });
    const written = JSON.parse(fs.writeFileSync.mock.calls[0][1]);
    expect(written.processor.settings.hflip).toBe(true);
    expect(written.processor.settings.brightness).toBe(0.5);
  });

  test('saved data includes input source', async () => {
    fs.writeFileSync.mockClear();
    await request(app)
      .post('/api/processor/input')
      .send({ type: 'usb', device: '/dev/video0', width: '1920', height: '1080', framerate: '25', inputFormat: 'yuyv422' });
    const written = JSON.parse(fs.writeFileSync.mock.calls[0][1]);
    expect(written.processor.inputSource.type).toBe('usb');
    expect(written.processor.inputSource.device).toBe('/dev/video0');
    expect(written.processor.inputSource.inputFormat).toBe('yuyv422');
  });

  test('saved data includes relay url', async () => {
    fs.writeFileSync.mockClear();
    await request(app)
      .post('/api/relay/config')
      .send({ url: 'rtmp://example.com/live/key' });
    const written = JSON.parse(fs.writeFileSync.mock.calls[0][1]);
    expect(written.relay.url).toBe('rtmp://example.com/live/key');
  });

  test('autoStart is true when processor is running', async () => {
    fs.writeFileSync.mockClear();
    await request(app).post('/api/processor/start');
    const written = JSON.parse(fs.writeFileSync.mock.calls[0][1]);
    expect(written.autoStart).toBe(true);
  });

  test('autoStart is false when processor is stopped', async () => {
    fs.writeFileSync.mockClear();
    await request(app).post('/api/processor/stop');
    const written = JSON.parse(fs.writeFileSync.mock.calls[0][1]);
    expect(written.autoStart).toBe(false);
  });
});
