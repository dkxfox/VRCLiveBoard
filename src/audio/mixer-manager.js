'use strict';
// Main-app mixer manager: owns the C# mixer engine, config, start/stop, cue and telemetry.
// This is the M2 path; it no longer depends on the virtual-mixer plugin.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ENGINE = path.join(__dirname, 'mixer', 'engine', 'VirtualMixerEngine.exe');
const PRESETS_FILE = path.join(__dirname, 'mixer', 'presets.json');
const DATA_DIR = path.join(os.tmpdir(), 'vrcliveboard-mixer');

const DEFAULTS = {
  enabled: false,
  masterOutputDevice: '',
  systemCaptureDevice: '__none__',
  micCaptureDevice: '',
  customCaptureDevice: '',
  monitorOutputDevice: '',
  monitorSystem: false,
  monitorMic: false,
  monitorCustom: false,
  monitorMaster: false,
  systemSend: true,
  micSend: true,
  customSend: true,
  masterMuted: false,
  masterGain: 1,
  micDenoise: false,
  micDenoiseMode: 'off',
  micCompEnabled: false,
  cueMonitor: false,
  cueCameraSync: false,
  cueGain: 1,
  micGainDb: 4,
  micPreGainDb: 6,
  musicGain: 0.72,
  systemGain: 1,
  systemMuted: false,
  micMuted: false,
  customMuted: false,
  systemSolo: false,
  micSolo: false,
  customSolo: false,
  duckEnabled: true,
  duckDepthDb: -15,
  duckThresholdDb: -35,
  duckAttackMs: 45,
  duckReleaseMs: 600,
  duckHoldMs: 650,
  duckLookaheadMs: 8,
  sidechainHpfHz: 120,
  cueDuck: false,
  cueLeadMs: 500,
  layout: 'B',
  preset: 'custom'
};

function controlPath() { return path.join(DATA_DIR, 'live-control.json'); }
function cueControlPath() { return path.join(DATA_DIR, 'cue-control.json'); }
function liveCueCommandPath() { return path.join(DATA_DIR, 'live-cue-command.txt'); }
function liveCueStatusPath() { return path.join(DATA_DIR, 'live-cue-status.json'); }
function liveCueControlPath() { return path.join(DATA_DIR, 'live-cue-control.txt'); }

function cleanAudioPath(raw) {
  var p = String(raw == null ? '' : raw).trim();
  if (p.length >= 2 && ((p[0] === '"' && p[p.length - 1] === '"') || (p[0] === "'" && p[p.length - 1] === "'"))) p = p.slice(1, -1).trim();
  if (/^file:\/\//i.test(p)) { try { p = decodeURIComponent(p.replace(/^file:\/\/\/?/i, '')); } catch (e) {} }
  return p;
}

function clamp(v, lo, hi) { var n = Number(v); if (!isFinite(n)) return null; return Math.max(lo, Math.min(hi, n)); }

class MixerManager {
  constructor(opts) {
    this.config = opts.config || {};
    this.saveConfig = opts.save || function () {};
    this.logger = opts.logger || console;
    this.liveChild = null;
    this.cueChild = null;
    this.cueInfo = null;
    this.presets = this._loadPresets();
    this.liveCueMonitor = false;
    this.liveCueDuck = false;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!this.config.mixer || typeof this.config.mixer !== 'object') this.config.mixer = {};
    this._normalize();
  }

  _loadPresets() {
    var fallback = { music: { duckEnabled: false, micDenoise: false, cueDuck: false }, radio: { duckEnabled: true, micDenoise: true, cueDuck: true, duckDepthDb: -15, duckThresholdDb: -35, duckAttackMs: 45, duckReleaseMs: 600, duckHoldMs: 650, duckLookaheadMs: 8, sidechainHpfHz: 120 }, sing: { duckEnabled: false, micDenoise: false, cueDuck: false } };
    try { var o = JSON.parse(fs.readFileSync(PRESETS_FILE, 'utf8')); return (o && o.presets) || fallback; } catch (e) { return fallback; }
  }

  _normalize() {
    var c = this.config.mixer;
    var hadDenoiseMode = c.micDenoiseMode !== undefined;
    for (var k in DEFAULTS) if (c[k] === undefined) c[k] = DEFAULTS[k];
    if (!hadDenoiseMode) c.micDenoiseMode = c.micDenoise ? 'standard' : 'off';
    if (['off','light','standard','strong'].indexOf(c.micDenoiseMode) < 0) c.micDenoiseMode = c.micDenoise ? 'standard' : 'off';
    c.micCompEnabled = !!c.micCompEnabled;
    c.micDenoise = c.micDenoiseMode !== 'off';
    c.enabled = !!c.enabled;
    var _micGain = c.micGainDb;
    c.micGainDb = (_micGain === null || _micGain === undefined || _micGain === '') ? 4 : clamp(_micGain, -24, 24);
    if (c.micGainDb === null) c.micGainDb = 4;
    c.micPreGainDb = clamp(c.micPreGainDb, -12, 24); if (c.micPreGainDb === null) c.micPreGainDb = 6;
    c.musicGain = clamp(c.musicGain, 0, 2); if (c.musicGain === null) c.musicGain = 0.72;
    c.systemGain = clamp(c.systemGain, 0, 2); if (c.systemGain === null) c.systemGain = 1;
    c.duckDepthDb = clamp(c.duckDepthDb, -60, 0); if (c.duckDepthDb === null) c.duckDepthDb = -15;
    c.duckThresholdDb = clamp(c.duckThresholdDb, -80, -5); if (c.duckThresholdDb === null) c.duckThresholdDb = -35;
    c.duckAttackMs = clamp(c.duckAttackMs, 1, 500) || 45;
    c.duckReleaseMs = clamp(c.duckReleaseMs, 10, 5000) || 600;
    c.duckHoldMs = clamp(c.duckHoldMs, 0, 3000); if (c.duckHoldMs === null) c.duckHoldMs = 650;
    c.duckLookaheadMs = clamp(c.duckLookaheadMs, 0, 50); if (c.duckLookaheadMs === null) c.duckLookaheadMs = 8;
    c.sidechainHpfHz = clamp(c.sidechainHpfHz, 20, 400) || 120;
    c.cueDuck = !!c.cueDuck;
    c.cueLeadMs = clamp(c.cueLeadMs, 0, 5000); if (c.cueLeadMs === null) c.cueLeadMs = 500;
    if (c.layout !== 'A' && c.layout !== 'B') c.layout = 'B';
    if (!c.preset) c.preset = 'custom';
    c.monitorOutputDevice = c.monitorOutputDevice || '';
    c.monitorSystem = !!c.monitorSystem;
    c.monitorMic = !!c.monitorMic;
    c.monitorCustom = !!c.monitorCustom;
    c.monitorMaster = !!c.monitorMaster;
    c.systemSend = c.systemSend !== false;
    c.micSend = c.micSend !== false;
    c.customSend = c.customSend !== false;
    c.masterMuted = !!c.masterMuted;
    c.masterGain = clamp(c.masterGain, 0, 2); if (c.masterGain === null) c.masterGain = 1;
    c.micDenoise = !!c.micDenoise;
    c.cueMonitor = !!c.cueMonitor;
    c.cueCameraSync = !!c.cueCameraSync;
    c.cueGain = clamp(c.cueGain, 0, 2); if (c.cueGain === null) c.cueGain = 1;
    if (!Array.isArray(c.customs) || !c.customs.length) {
      c.customs = [{ captureDevice: c.customCaptureDevice || '', gain: c.musicGain, muted: !!c.customMuted, solo: !!c.customSolo, monitor: !!c.monitorCustom, send: c.customSend !== false }];
    }
    c.customs = c.customs.slice(0, 6).map(function (x, i) {
      var o = x && typeof x === 'object' ? x : {};
      return {
        captureDevice: String(o.captureDevice || (i === 0 ? c.customCaptureDevice : '') || ''),
        gain: clamp(o.gain === undefined ? (i === 0 ? c.musicGain : 1) : o.gain, 0, 2) === null ? 1 : clamp(o.gain === undefined ? (i === 0 ? c.musicGain : 1) : o.gain, 0, 2),
        muted: !!o.muted,
        solo: !!o.solo,
        monitor: !!o.monitor,
        send: o.send !== false
      };
    });
    if (c.customs.length) {
      c.customCaptureDevice = c.customs[0].captureDevice;
      c.musicGain = c.customs[0].gain;
      c.customMuted = c.customs[0].muted;
      c.customSolo = c.customs[0].solo;
      c.monitorCustom = c.customs[0].monitor;
      c.customSend = c.customs[0].send;
    }
    return c;
  }

  getConfig() { return Object.assign({}, this._normalize()); }

  setConfig(patch) {
    if (!patch || typeof patch !== 'object') return this.getConfig();
    var c = this.config.mixer;
    if (Array.isArray(patch.customs)) c.customs = patch.customs;
    Object.keys(DEFAULTS).forEach(function (k) { if (patch[k] !== undefined) c[k] = patch[k]; });
    if (Array.isArray(c.customs) && c.customs.length) {
      if (patch.customCaptureDevice !== undefined) c.customs[0].captureDevice = String(patch.customCaptureDevice || '');
      if (patch.musicGain !== undefined) c.customs[0].gain = patch.musicGain;
      if (patch.customMuted !== undefined) c.customs[0].muted = !!patch.customMuted;
      if (patch.customSolo !== undefined) c.customs[0].solo = !!patch.customSolo;
      if (patch.monitorCustom !== undefined) c.customs[0].monitor = !!patch.monitorCustom;
      if (patch.customSend !== undefined) c.customs[0].send = !!patch.customSend;
    }
    this._normalize();
    this.saveConfig();
    this._writeControl();
    try { if (this._isLive() && this.cueInfo && this.cueInfo.live) { this.liveCueMonitor = !!this.config.mixer.cueMonitor; this.liveCueDuck = !!this.config.mixer.cueDuck; this._writeCueControl(); } } catch (e) {}
    return this.getConfig();
  }

  _customControl() {
    var c = this.getConfig(), out = {};
    (c.customs || []).forEach(function (x, i) { var p = 'custom' + (i + 1); out[p + 'Gain'] = x.gain; out[p + 'Muted'] = x.muted; out[p + 'Solo'] = x.solo; out[p + 'Monitor'] = x.monitor; out[p + 'Send'] = x.send; });
    return out;
  }

  _control() {
    var c = this.getConfig();
    return { systemMuted: c.systemMuted, micMuted: c.micMuted, customMuted: c.customMuted, systemSolo: c.systemSolo, micSolo: c.micSolo, customSolo: c.customSolo, monitorSystem: c.monitorSystem, monitorMic: c.monitorMic, monitorCustom: c.monitorCustom, monitorMaster: c.monitorMaster, micDenoise: c.micDenoise, micDenoiseMode: c.micDenoiseMode === 'light' ? 1 : (c.micDenoiseMode === 'standard' ? 2 : (c.micDenoiseMode === 'strong' ? 3 : 0)), micCompEnabled: c.micCompEnabled, duckEnabled: c.duckEnabled, micGainDb: c.micGainDb, micPreGainDb: c.micPreGainDb, musicGain: c.musicGain, systemGain: c.systemGain, customCount: c.customs.length, systemSend: c.systemSend, micSend: c.micSend, customSend: c.customSend, masterMuted: c.masterMuted, masterGain: c.masterGain, ...this._customControl() };
  }

  _writeControl() {
    try { if (this.liveChild) fs.writeFileSync(controlPath(), JSON.stringify(this._control()), 'utf8'); } catch (e) {}
  }

  _writeCueControl() {
    try {
      var c = this.getConfig();
      var info = this.cueInfo;
      if (!info || !Array.isArray(info.gains)) return;
      var on = Array.isArray(info.trackOn) ? info.trackOn : info.gains.map(function () { return true; });
      var rev = Array.isArray(info.trackRev) ? info.trackRev : info.gains.map(function () { return 0; });
      if (this._isLive() && info.live) {
        var lines = ['gain=' + String(c.cueGain), 'monitor=' + (this.liveCueMonitor ? '1' : '0'), 'duck=' + (this.liveCueDuck ? '1' : '0')];
        info.gains.forEach(function (g, i) { lines.push('track' + i + '=' + String(g)); });
        on.forEach(function (v, i) { lines.push('trackon' + i + '=' + (v ? '1' : '0')); });
        rev.forEach(function (v, i) { lines.push('trackrev' + i + '=' + String(v)); });
        fs.writeFileSync(liveCueControlPath(), lines.join('\n'), 'utf8');
      } else if (info && Array.isArray(info.gains)) {
        fs.writeFileSync(cueControlPath(), JSON.stringify({ gain: c.cueGain, tracks: info.gains, monitor: !!this.liveCueMonitor, duck: !!this.liveCueDuck, trackOn: on, trackRev: rev }), 'utf8');
      }
    } catch (e) {}
  }

  setCueFlags(flags) {
    flags = flags || {};
    var c = this.config.mixer;
    if (flags.monitor !== undefined) { if (flags.monitor && !c.monitorOutputDevice) throw new Error('NO_MONITOR_DEVICE'); c.cueMonitor = !!flags.monitor; this.liveCueMonitor = !!flags.monitor; }
    if (flags.duck !== undefined) { c.cueDuck = !!flags.duck; this.liveCueDuck = !!flags.duck; }
    this.saveConfig();
    this._writeCueControl();
    return { ok: true, cueMonitor: c.cueMonitor, cueDuck: c.cueDuck };
  }

  setChannel(patch) {
    if (!patch || typeof patch !== 'object') return this.getConfig();
    var keys = ['systemMuted','micMuted','customMuted','systemSolo','micSolo','customSolo','monitorSystem','monitorMic','monitorCustom','monitorMaster','micDenoise','systemSend','micSend','customSend','masterMuted','masterGain','duckEnabled','micGainDb','musicGain','systemGain','micDenoiseMode','micCompEnabled','micPreGainDb'];
    var numRanges = { masterGain: [0, 2], micGainDb: [-24, 24], micPreGainDb: [-12, 24], musicGain: [0, 2], systemGain: [0, 2] };
    var out = {};
    keys.forEach(function (k) {
      if (patch[k] === undefined) return;
      if (numRanges[k]) { var v = clamp(patch[k], numRanges[k][0], numRanges[k][1]); out[k] = (v === null ? (k === 'masterGain' ? 1 : (k === 'micGainDb' ? 4 : (k === 'micPreGainDb' ? 6 : (k === 'musicGain' ? 0.72 : 1)))) : v); }
      else if (k === 'micDenoiseMode') { var m = String(patch[k] || 'off'); out[k] = ['off','light','standard','strong'].indexOf(m) < 0 ? 'off' : m; }
      else out[k] = !!patch[k];
    });
    if (Array.isArray(patch.customs)) {
      var next = patch.customs.slice(0, 6).map(function (x, i) {
        var o = x && typeof x === 'object' ? x : {};
        return { captureDevice: String(o.captureDevice || ''), gain: clamp(o.gain, 0, 2) === null ? 1 : clamp(o.gain, 0, 2), muted: !!o.muted, solo: !!o.solo, monitor: !!o.monitor, send: o.send !== false };
      });
      var oldDevices = (this.config.mixer.customs || []).map(function (x) { return String(x.captureDevice || ''); }).join('|');
      var newDevices = next.map(function (x) { return String(x.captureDevice || ''); }).join('|');
      this.config.mixer.customs = next;
      if (this._isLive() && oldDevices !== newDevices) { var self2 = this; setTimeout(function () { self2.start().catch(function (e) { try { self2.logger.warn('custom channel restart failed: ' + e.message); } catch (x) {} }); }, 0); }
    }
    if (patch.customCaptureDevice !== undefined) { this.config.mixer.customs[0].captureDevice = String(patch.customCaptureDevice || ''); this._normalize(); this.saveConfig(); this._writeControl(); return this.getConfig(); }
    if (Object.keys(out).length) this.setConfig(out);
    else if (Array.isArray(patch.customs)) { this._normalize(); this.saveConfig(); this._writeControl(); }
    return this.getConfig();
  }

  applyPreset(name) {
    var source = this.presets && this.presets[name];
    if (!source) throw new Error('BAD_PRESET: ' + name);
    var patch = {};
    Object.keys(source).forEach(function (k) { patch[k] = source[k]; });
    patch.preset = name;
    this.setConfig(patch);
    return { ok: true, preset: name, config: this.getConfig() };
  }

  async setCueGain(gain) {
    var g = clamp(gain, 0, 2); if (g === null) g = 1;
    this.config.mixer.cueGain = g;
    this.saveConfig();
    this._writeCueControl();
    return { ok: true, gain: g };
  }

  setCueTrackGain(index, gainDb) {
    var i = Number(index);
    var g = Math.max(-60, Math.min(12, Number(gainDb)));
    if (!isFinite(g)) g = 0;
    var info = this.cueInfo;
    var trackIndex = i;
    if (info && Array.isArray(info.slots)) { var at = info.slots.indexOf(i); if (at >= 0) trackIndex = at; }
    if (info && Array.isArray(info.gains) && trackIndex >= 0 && trackIndex < info.gains.length && ((this._isLive() && info.live) || this.cueChild)) {
      info.gains[trackIndex] = g;
      this._writeCueControl();
      return { ok: true, index: i, trackIndex: trackIndex, gainDb: g, live: !!(this._isLive() && info.live) };
    }
    return { ok: true, index: i, gainDb: g, live: false, pending: true };
  }

  async setMonitor(device) {
    var before = this.getConfig().monitorOutputDevice;
    this.setConfig({ monitorOutputDevice: String(device || '') });
    var restarted = false;
    if (this.liveChild && String(before) !== String(device || '')) { await this.start(); restarted = true; }
    return { ok: true, restarted: restarted, config: this.getConfig() };
  }

  _runShort(args, timeoutMs) {
    var self = this;
    return new Promise(function (resolve, reject) {
      var child;
      try { child = spawn(ENGINE, args, { windowsHide: true, stdio: 'ignore' }); }
      catch (e) { return reject(e); }
      var timer = setTimeout(function () { try { child.kill(); } catch (e) {} reject(new Error('ENGINE_TIMEOUT')); }, timeoutMs || 15000);
      child.on('error', function (e) { clearTimeout(timer); reject(e); });
      child.on('exit', function (code) { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error('ENGINE_EXIT_' + code)); });
    });
  }

  async devices() {
    var out = path.join(DATA_DIR, 'devices-' + Date.now() + '.json');
    await this._runShort(['--list-devices', out], 15000);
    return JSON.parse(await fs.promises.readFile(out, 'utf8'));
  }

  async cableStatus(force) {
    var now = Date.now();
    if (!force && this._cableCache && now - this._cableCache.at < 5000) return this._cableCache;
    if (!force && this._cablePending) return this._cablePending;
    var self = this;
    var pending = (async function () {
      var d = await self.devices();
      var render = (d.render || []).filter(function (x) { return /cable input|voicemeeter input|virtual audio cable/i.test(x.name || ''); })[0] || null;
      var capture = (d.capture || []).filter(function (x) { return /cable output|voicemeeter out|virtual audio cable/i.test(x.name || ''); })[0] || null;
      var out = { ok: true, ready: !!(render && capture), render: render ? render.name : '', capture: capture ? capture.name : '', checkedAt: Date.now(), at: Date.now() };
      self._cableCache = out;
      return out;
    })();
    this._cablePending = pending;
    try { return await pending; }
    finally { if (this._cablePending === pending) this._cablePending = null; }
  }

  status() {
    return { ok: true, engine: { path: ENGINE, exists: fs.existsSync(ENGINE) }, running: !!(this.liveChild && this.liveChild.exitCode === null), config: this.getConfig(), cue: this.cueInfo ? { running: !!(this.cueChild && this.cueChild.exitCode === null), files: this.cueInfo.files, startedAt: this.cueInfo.startedAt } : null };
  }

  async start() {
    var c = this.getConfig();
    if (!c.masterOutputDevice) throw new Error('NO_OUTPUT_DEVICE');
    if (!c.micCaptureDevice) throw new Error('NO_MIC_DEVICE');
    this.stop();
    var cfg = {
      output: c.masterOutputDevice, capture: c.systemCaptureDevice || '__none__', mic: c.micCaptureDevice, custom: c.customCaptureDevice || '', customCount: c.customs.length,
      micGainDb: c.micGainDb, musicGain: c.musicGain, systemGain: c.systemGain,
      systemMuted: c.systemMuted, micMuted: c.micMuted, customMuted: c.customMuted,
      ...this._customControl(),
      systemSolo: c.systemSolo, micSolo: c.micSolo, customSolo: c.customSolo,
      monitorOutput: c.monitorOutputDevice || '',
      monitorSystem: c.monitorSystem, monitorMic: c.monitorMic, monitorCustom: c.monitorCustom, monitorMaster: c.monitorMaster,
      micDenoise: c.micDenoise, micDenoiseMode: c.micDenoiseMode === 'light' ? 1 : (c.micDenoiseMode === 'standard' ? 2 : (c.micDenoiseMode === 'strong' ? 3 : 0)), micCompEnabled: c.micCompEnabled,
      systemSend: c.systemSend, micSend: c.micSend, customSend: c.customSend, masterMuted: c.masterMuted, masterGain: c.masterGain,
      duckEnabled: c.duckEnabled, duckDepthDb: c.duckDepthDb, duckThresholdDb: c.duckThresholdDb,
      duckAttackMs: c.duckAttackMs, duckReleaseMs: c.duckReleaseMs, duckHoldMs: c.duckHoldMs,
      duckLookaheadMs: c.duckLookaheadMs, sidechainHpfHz: c.sidechainHpfHz,
      control: controlPath(),
      cueCommand: liveCueCommandPath(),
      cueStatus: liveCueStatusPath(),
      cueControl: liveCueControlPath(),
      status: path.join(DATA_DIR, 'live-status.json')
    };
    c.customs.forEach(function (x, i) { cfg['custom' + (i + 1) + 'Device'] = x.captureDevice || ''; });
    var cfgPath = path.join(DATA_DIR, 'live-config.json');
    await fs.promises.writeFile(cfgPath, JSON.stringify(cfg), 'utf8');
    fs.writeFileSync(controlPath(), JSON.stringify(this._control()), 'utf8');
    try { fs.rmSync(liveCueCommandPath(), { force: true }); fs.rmSync(liveCueStatusPath(), { force: true }); fs.rmSync(liveCueControlPath(), { force: true }); } catch (e) {}
    this.cueInfo = null;
    this.liveCueMonitor = false;
    this.liveCueDuck = false;
    var child = spawn(ENGINE, ['--run', cfgPath], { windowsHide: true, stdio: 'ignore' });
    this.liveChild = child;
    var self = this;
    child.on('exit', function () { if (self.liveChild === child) self.liveChild = null; });
    await new Promise(function (r) { setTimeout(r, 500); });
    if (child.exitCode !== null && child.exitCode !== undefined) { this.liveChild = null; throw new Error('LIVE_ENGINE_EXIT_' + child.exitCode); }
    c.enabled = true;
    this.saveConfig();
    return { ok: true, running: true, config: c };
  }

  stop() {
    try { if (this.liveChild && this.cueInfo && this.cueInfo.live) this._writeLiveCue('stop'); } catch (e) {}
    if (this.liveChild) { try { this.liveChild.kill(); } catch (e) {} this.liveChild = null; }
    this.cueInfo = null;
    this.liveCueMonitor = false;
    this.liveCueDuck = false;
    var c = this.getConfig(); c.enabled = false; this.saveConfig();
    return { ok: true, running: false };
  }

  async meter() {
    var running = !!(this.liveChild && this.liveChild.exitCode === null);
    try { return { ok: true, running: running, data: JSON.parse(await fs.promises.readFile(path.join(DATA_DIR, 'live-status.json'), 'utf8')) }; }
    catch (e) { return { ok: true, running: running, data: null }; }
  }

  stopCue() { if (this.cueChild) { try { this.cueChild.kill(); } catch (e) {} this.cueChild = null; } }

  _isLive() { return !!(this.liveChild && this.liveChild.exitCode === null); }

  _writeLiveCue(action, files, leadMs, gain, monitor, duck) {
    var lines = ['id=' + Date.now(), 'action=' + action];
    if (action === 'start') {
      this.liveCueMonitor = !!monitor;
      this.liveCueDuck = !!duck;
      lines.push('lead=' + String(leadMs));
      lines.push('gain=' + String(gain));
      lines.push('monitor=' + (monitor ? '1' : '0'));
      lines.push('duck=' + (duck ? '1' : '0'));
      files.forEach(function (f) {
        lines.push('file=' + Buffer.from(f.path, 'utf8').toString('base64') + '|' + String(f.gainDb || 0) + '|' + (f.loop ? '1' : '0'));
      });
    }
    fs.writeFileSync(liveCueCommandPath(), lines.join('\n'), 'utf8');
  }

  async cue(args) {
    args = args || {};
    var files = Array.isArray(args.actions) ? args.actions : (Array.isArray(args.files) ? args.files : []);
    if (!files.length) throw new Error('NO_CUE_FILES');
    var c = this.getConfig();
    if (!c.masterOutputDevice) throw new Error('NO_OUTPUT_DEVICE');
    var cueGain = args.gain === undefined ? c.cueGain : clamp(args.gain, 0, 2); if (cueGain === null) cueGain = 1;
    var leadMs = args.leadMs === undefined ? c.cueLeadMs : Number(args.leadMs);
    if (args.at !== undefined) {
      var atMs = Number(args.at);
      if (!isFinite(atMs)) throw new Error('BAD_AT');
      if (atMs < Date.now() - 50) throw new Error('CUE_AT_PAST');
      leadMs = Math.max(0, Math.min(5000, atMs - Date.now()));
    }
    if (!isFinite(leadMs)) leadMs = c.cueLeadMs;
    leadMs = Math.max(0, Math.min(5000, leadMs));
    var useCueMonitor = !!(args.monitor || c.cueMonitor);
    var useCueCameraSync = !!(args.cameraSync || c.cueCameraSync);
    var useCueDuck = !!(args.duck || c.cueDuck);
    if (useCueMonitor && !c.monitorOutputDevice) throw new Error('NO_MONITOR_DEVICE');
    var infoFiles = [];
    files.forEach(function (f) {
      var p = cleanAudioPath(f && f.path || f || '');
      if (!/\.(wav|mp3|flac|aiff?|wma)$/i.test(p)) throw new Error('UNSUPPORTED_FILE: ' + p);
      if (!fs.existsSync(p)) throw new Error('FILE_NOT_FOUND: ' + p);
      var gdb = f && typeof f.gainDb === 'number' ? f.gainDb : 0;
      if (!isFinite(gdb)) gdb = 0;
      gdb = Math.max(-60, Math.min(12, gdb));
      var slot = null;
      if (f && f.slot !== undefined && f.slot !== null && f.slot !== '') { var sn = Number(f.slot); if (sn === 0 || sn === 1) slot = sn; }
      infoFiles.push({ path: p, gainDb: gdb, loop: !!(f && f.loop), slot: slot });
    });
    var slots = infoFiles.map(function (f, i) { return f.slot === null ? i : f.slot; });
    var startSlot = (args.startSlot === undefined || args.startSlot === null) ? null : Number(args.startSlot);
    if (startSlot !== null && startSlot !== 0 && startSlot !== 1) throw new Error('BAD_CUE_SLOT');
    var initialOn = slots.map(function (s) { return startSlot === null ? true : s === startSlot; });
    if (startSlot !== null && initialOn.indexOf(true) < 0) throw new Error('NO_CUE_FILE_FOR_SLOT');
    var info = { files: infoFiles.map(function (f) { return f.path; }), gains: infoFiles.map(function (f) { return f.gainDb; }), loops: infoFiles.map(function (f) { return !!f.loop; }), slots: slots, trackOn: initialOn, trackRev: initialOn.map(function () { return 0; }), startedAt: Date.now(), leadMs: leadMs, cameraSync: useCueCameraSync };
    if (this._isLive()) {
      this.liveCueMonitor = useCueMonitor; this.liveCueDuck = useCueDuck;
      info.live = true; this.cueInfo = info;
      this._writeCueControl();
      this._writeLiveCue('start', infoFiles, leadMs, cueGain, useCueMonitor, useCueDuck);
      return { ok: true, startedAt: info.startedAt, files: info.files, loops: info.loops, slots: slots, leadMs: leadMs, cameraSync: useCueCameraSync, live: true };
    }
    this.stopCue();
    var status = path.join(DATA_DIR, 'cue-status.json');
    var cargs = ['--cue', c.masterOutputDevice, String(leadMs), status];
    infoFiles.forEach(function (f) { cargs.push(f.path); cargs.push(String(f.gainDb)); cargs.push(f.loop ? '1' : '0'); });
    if (c.micCaptureDevice) {
      cargs.push('--duck'); cargs.push(c.micCaptureDevice);
      cargs.push(String(c.duckDepthDb)); cargs.push(String(c.duckThresholdDb));
      cargs.push(String(c.duckAttackMs)); cargs.push(String(c.duckReleaseMs));
      cargs.push(String(c.duckHoldMs)); cargs.push(String(c.duckLookaheadMs)); cargs.push(String(c.sidechainHpfHz));
    }
    cargs.push('--control'); cargs.push(cueControlPath());
    if (cueGain !== 1) { cargs.push('--gain'); cargs.push(String(cueGain)); }
    if (c.monitorOutputDevice) { cargs.push('--monitor'); cargs.push(c.monitorOutputDevice); }
    this.liveCueMonitor = useCueMonitor; this.liveCueDuck = useCueDuck; this.cueInfo = info;
    try { this._writeCueControl(); } catch (e) {}
    var child = spawn(ENGINE, cargs, { windowsHide: true, stdio: 'ignore' });
    this.cueChild = child;
    var self = this;
    child.on('exit', function () { if (self.cueChild === child) self.cueChild = null; });
    await new Promise(function (r) { setTimeout(r, 250); });
    if (child.exitCode !== null && child.exitCode !== undefined) { this.cueChild = null; throw new Error('CUE_ENGINE_EXIT_' + child.exitCode); }
    return { ok: true, startedAt: info.startedAt, files: info.files, loops: info.loops, slots: slots, leadMs: leadMs, cameraSync: useCueCameraSync };
  }

  async cuePlaySlot(index, args) {
    var i = Number(index);
    if (i !== 0 && i !== 1) throw new Error('BAD_CUE_SLOT');
    args = args || {};
    var info = this.cueInfo;
    var alive = !!(info && (info.live ? this._isLive() : (this.cueChild && this.cueChild.exitCode === null)));
    if (alive && Array.isArray(info.slots) && Array.isArray(info.trackOn)) {
      var ti = info.slots.indexOf(i);
      var supplied = Array.isArray(args.files) ? args.files : (Array.isArray(args.actions) ? args.actions : []);
      var sf = null;
      for (var si = 0; si < supplied.length; si++) if (supplied[si] && Number(supplied[si].slot) === i) sf = supplied[si];
      var changed = !!(sf && ti >= 0 && (cleanAudioPath(sf.path || '') !== info.files[ti] || !!sf.loop !== !!info.loops[ti]));
      if (ti >= 0 && !changed) {
        info.trackOn[ti] = true;
        if (!Array.isArray(info.trackRev)) info.trackRev = info.slots.map(function () { return 0; });
        info.trackRev[ti] = Number(info.trackRev[ti]) + 1;
        this._writeCueControl();
        return { ok: true, slot: i, trackIndex: ti, action: 'play', reused: true, live: !!info.live };
      }
    }
    var body = Object.assign({}, args);
    body.startSlot = i;
    var r = await this.cue(body);
    r.slot = i; r.action = 'play'; r.reused = false;
    return r;
  }

  cueStopSlot(index) {
    var i = Number(index);
    if (i !== 0 && i !== 1) throw new Error('BAD_CUE_SLOT');
    var info = this.cueInfo;
    var alive = !!(info && (info.live ? this._isLive() : (this.cueChild && this.cueChild.exitCode === null)));
    if (!alive || !Array.isArray(info.slots)) return { ok: true, slot: i, stopped: false, running: false };
    var ti = info.slots.indexOf(i);
    if (ti < 0) return { ok: true, slot: i, stopped: false, running: true };
    if (!Array.isArray(info.trackOn)) info.trackOn = info.slots.map(function () { return true; });
    info.trackOn[ti] = false;
    this._writeCueControl();
    return { ok: true, slot: i, trackIndex: ti, stopped: true, running: true, live: !!info.live };
  }

  cueStop() {
    if (this._isLive() && this.cueInfo && this.cueInfo.live) {
      try { this._writeLiveCue('stop'); } catch (e) {}
      this.cueInfo = null;
      return { ok: true, running: false, files: [] };
    }
    var files = this.cueInfo ? this.cueInfo.files : [];
    this.stopCue(); this.cueInfo = null; return { ok: true, running: false, files: files };
  }

  cueClear() {
    if (this._isLive() && this.cueInfo && this.cueInfo.live) {
      try { this._writeLiveCue('clear'); } catch (e) {}
      this.cueInfo = null;
      return { ok: true, running: false, files: [] };
    }
    this.stopCue(); this.cueInfo = null; return { ok: true, running: false, files: [] };
  }

  async cueStatus() {
    if (this._isLive()) {
      var data = null;
      try { data = JSON.parse(await fs.promises.readFile(liveCueStatusPath(), 'utf8')); } catch (e) {}
      if (!this.cueInfo) data = null;
      else if (data && (typeof data.startedAt !== 'number' || typeof this.cueInfo.startedAt !== 'number' || data.startedAt < this.cueInfo.startedAt)) data = null;
      return { ok: true, running: !!(data && data.running), files: this.cueInfo ? this.cueInfo.files : (data && data.files ? String(data.files).split('|').filter(Boolean) : []), startedAt: this.cueInfo ? this.cueInfo.startedAt : null, leadMs: this.cueInfo ? this.cueInfo.leadMs : null, loops: this.cueInfo ? this.cueInfo.loops : [], slots: this.cueInfo ? this.cueInfo.slots : [], trackOn: this.cueInfo ? this.cueInfo.trackOn : [], cameraSync: this.cueInfo ? !!this.cueInfo.cameraSync : false, data: data, live: true };
    }
    var running = !!(this.cueChild && this.cueChild.exitCode === null);
    var data2 = null;
    try { data2 = JSON.parse(await fs.promises.readFile(path.join(DATA_DIR, 'cue-status.json'), 'utf8')); } catch (e) {}
    if (!this.cueInfo) data2 = null;
    else if (data2 && (typeof data2.startedAt !== 'number' || typeof this.cueInfo.startedAt !== 'number' || data2.startedAt < this.cueInfo.startedAt)) data2 = null;
    return { ok: true, running: running, files: this.cueInfo ? this.cueInfo.files : [], startedAt: this.cueInfo ? this.cueInfo.startedAt : null, leadMs: this.cueInfo ? this.cueInfo.leadMs : null, loops: this.cueInfo ? this.cueInfo.loops : [], slots: this.cueInfo ? this.cueInfo.slots : [], trackOn: this.cueInfo ? this.cueInfo.trackOn : [], cameraSync: this.cueInfo ? !!this.cueInfo.cameraSync : false, data: data2 };
  }

  async latencyTest() {
    var out = path.join(DATA_DIR, 'latency-' + Date.now() + '.json');
    await this._runShort(['--latency-test', '3', out], 15000);
    return JSON.parse(await fs.promises.readFile(out, 'utf8'));
  }

  dispose() { this.stop(); this.stopCue(); }
}

module.exports = { MixerManager: MixerManager, DEFAULTS: DEFAULTS };
