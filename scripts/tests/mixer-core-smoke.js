'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..', '..');
const engine = path.join(root, 'src', 'audio', 'mixer', 'engine', 'VirtualMixerEngine.exe');
const { MixerManager } = require(path.join(root, 'src', 'audio', 'mixer-manager'));
let pass = 0, fail = 0;
function ok(name, cond, extra) { if (cond) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } }
function jsonOf(out) { const m = String(out || '').trim().split(/\r?\n/).filter(Boolean).pop(); try { return JSON.parse(m); } catch (e) { return null; } }

const v = spawnSync(engine, ['--version'], { encoding: 'utf8' });
ok('engine version', v.status === 0 && jsonOf(v.stdout) && jsonOf(v.stdout).ok === true, v.stderr);
const mt = path.join(os.tmpdir(), 'vrcb-mic-test-' + process.pid + '.json');
const mr = spawnSync(engine, ['--mic-test', mt], { encoding: 'utf8' });
let mj = null; try { mj = JSON.parse(fs.readFileSync(mt, 'utf8')); } catch (e) {}
ok('mic denoise test', mr.status === 0 && mj && mj.ok === true, mr.stderr);
if (mj && mj.results) {
  const r = {};
  mj.results.forEach(x => { r[x.mode] = x; });
  ok('off exists', !!r[0]);
  ok('light exists', !!r[1]);
  ok('standard reduces noise', r[2] && r[0] && r[2].noiseRms < r[0].noiseRms * 0.8, JSON.stringify(r));
  ok('strong reduces noise more', r[3] && r[2] && r[3].noiseRms < r[2].noiseRms * 0.95, JSON.stringify(r));
  ok('strong keeps speech', r[3] && r[0] && r[3].toneRms > r[0].toneRms * 0.7, JSON.stringify(r));
}
try { fs.unlinkSync(mt); } catch (e) {}

function silentWav(file, seconds) {
  const rate = 48000, ch = 2, n = rate * seconds;
  const data = Buffer.alloc(n * ch * 2);
  const head = Buffer.alloc(44 + data.length);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(ch, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * ch * 2, 28); head.writeUInt16LE(ch * 2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40); data.copy(head, 44);
  fs.writeFileSync(file, head);
}
const manager = new MixerManager({ config: { mixer: { masterOutputDevice: '__test__', micCaptureDevice: '__test__', customs: [
  { captureDevice: 'a', gain: 0.5, muted: false, solo: false, monitor: false, send: true },
  { captureDevice: 'b', gain: 0.7, muted: true, solo: false, monitor: false, send: true }
] } }, save() {}, logger: { warn() {}, info() {}, error() {} } });
const cfg0 = manager.getConfig();
ok('customs normalized', cfg0.customs && cfg0.customs.length === 2 && cfg0.customs[1].captureDevice === 'b', JSON.stringify(cfg0.customs));
const ctl = manager._control();
ok('control has custom fields', ctl.customCount === 2 && ctl.custom2Gain === 0.7 && ctl.custom2Muted === true, JSON.stringify(ctl));
ok('mic pre-gain default', manager.getConfig().micPreGainDb === 6, JSON.stringify(manager.getConfig().micPreGainDb));
manager.setChannel({ customs: [{ captureDevice: 'c', gain: 0.2, muted: false, solo: false, monitor: false, send: true }], micDenoiseMode: 'strong', micCompEnabled: true });
ok('customs update', manager.getConfig().customs.length === 1 && manager.getConfig().customs[0].captureDevice === 'c', JSON.stringify(manager.getConfig().customs));
ok('mic mode control', manager._control().micDenoiseMode === 3 && manager._control().micCompEnabled === true, JSON.stringify(manager._control()));
// 0 是合法值，不能被 `|| 默认值` 静默改写（2026-12-17 收口回归）。
const zeroManager = new MixerManager({ config: { mixer: {} }, save() {}, logger: { warn() {}, info() {}, error() {} } });
const zeroCfg = zeroManager.setConfig({ micGainDb: 0, systemGain: 0, musicGain: 0, cueGain: 0, cueLeadMs: 0 });
const zeroCtl = zeroManager._control();
const nullMicGain = zeroManager.setConfig({ micGainDb: null }).micGainDb;
ok('zero mic gain preserved', zeroCfg.micGainDb === 0 && zeroCtl.micGainDb === 0 && nullMicGain === 4, JSON.stringify({ cfg: zeroCfg.micGainDb, ctl: zeroCtl.micGainDb, nullFallback: nullMicGain }));
ok('zero system/music/cue gain preserved', zeroCfg.systemGain === 0 && zeroCfg.musicGain === 0 && zeroCfg.cueGain === 0 && zeroCtl.systemGain === 0 && zeroCtl.musicGain === 0, JSON.stringify({ system: zeroCfg.systemGain, music: zeroCfg.musicGain, cue: zeroCfg.cueGain }));
ok('zero cue lead preserved', zeroCfg.cueLeadMs === 0, JSON.stringify(zeroCfg.cueLeadMs));
zeroManager.dispose();
(async () => {
  try {
    await manager.cue({ files: [{ path: path.join(root, 'README.md'), gainDb: 0 }], at: Date.now() - 1000 });
    ok('cue at past rejected', false, 'no error');
  } catch (e) { ok('cue at past rejected', /CUE_AT_PAST/.test(String(e.message)), e.message); }
  ok('old plugin archived', fs.existsSync(path.join(root, 'archive', 'plugins', 'virtual-mixer', 'index.js')));
  ok('old plugin retired from plugins', !fs.existsSync(path.join(root, 'plugins', 'virtual-mixer')));
  ok('api doc exists', fs.existsSync(path.join(root, 'docs', 'API-MIXER.md')));
  // LiveEngine multi-custom: start with two capture devices and verify custom levels array.
  try {
    const d = await manager.devices();
    const render = (d.render || []).find(x => /CABLE Input/i.test(x.name || ''));
    const caps = (d.capture || []).filter(x => x && x.name);
    if (render && caps.length >= 2) {
      const m3 = new MixerManager({ config: { mixer: { masterOutputDevice: render.name, micCaptureDevice: caps[0].name, customs: [
        { captureDevice: caps[0].name, gain: 0.5, muted: false, solo: false, monitor: false, send: true },
        { captureDevice: caps[1].name, gain: 0.6, muted: false, solo: false, monitor: false, send: true }
      ] } }, save() {}, logger: { warn() {}, info() {}, error() {} } });
      await m3.start();
      await new Promise(res => setTimeout(res, 700));
      const mt = await m3.meter();
      ok('live engine two custom channels', mt && mt.data && Array.isArray(mt.data.levels.customs) && mt.data.levels.customs.length === 2, JSON.stringify(mt));
      m3.setChannel({ customs: [{ captureDevice: caps[0].name, gain: 0.4, muted: true, solo: false, monitor: false, send: true }, { captureDevice: caps[1].name, gain: 0.6, muted: false, solo: false, monitor: false, send: true }] });
      ok('live custom control updated', m3.getConfig().customs[0].muted === true, JSON.stringify(m3.getConfig().customs));
      m3.stop(); m3.dispose();
    } else { console.log('SKIP live multi-custom device-dependent'); }
  } catch (e) { ok('live multi-custom error', false, e.stack || e.message); }

  // Cue fallback: loop + actions + at + realtime monitor/duck control (device-dependent, skips cleanly)
  try {
    const d = await manager.devices();
    const render = (d.render || []).find(x => /CABLE Input/i.test(x.name || ''));
    const mic = (d.capture || [])[0];
    const monitor = (d.render || []).find(x => x.name !== (render && render.name));
    if (render && mic && monitor) {
      const wav = path.join(os.tmpdir(), 'vrcb-cue-loop-' + process.pid + '.wav');
      silentWav(wav, 1);
      const m2 = new MixerManager({ config: { mixer: { masterOutputDevice: render.name, micCaptureDevice: mic.name, monitorOutputDevice: monitor.name } }, save() {}, logger: { warn() {}, info() {}, error() {} } });
      const r = await m2.cue({ actions: [{ path: wav, gainDb: 0, loop: true }], at: Date.now() + 150, monitor: true, duck: true });
      ok('cue actions/at accepted', r && r.ok && r.files && r.files.length === 1, JSON.stringify(r));
      await new Promise(res => setTimeout(res, 700));
      const st = await m2.cueStatus();
      ok('cue loop still running past file length', !!st.running, JSON.stringify(st));
      ok('cue per-track progress', st.data && Array.isArray(st.data.tracks) && st.data.tracks.length === 1 && typeof st.data.tracks[0].progress === 'number', JSON.stringify(st.data && st.data.tracks));
      m2.setCueFlags({ monitor: false, duck: false });
      await new Promise(res => setTimeout(res, 250));
      const ctlPath = path.join(os.tmpdir(), 'vrcliveboard-mixer', 'cue-control.json');
      let ctl = {}; try { ctl = JSON.parse(fs.readFileSync(ctlPath, 'utf8')); } catch (e) {}
      ok('fallback cue control monitor/duck', ctl.monitor === false && ctl.duck === false, JSON.stringify(ctl));
      m2.setCueFlags({ monitor: true, duck: true });
      await new Promise(res => setTimeout(res, 200));
      try { ctl = JSON.parse(fs.readFileSync(ctlPath, 'utf8')); } catch (e) {}
      ok('fallback cue control toggled', ctl.monitor === true && ctl.duck === true, JSON.stringify(ctl));
      m2.cueStop(); m2.dispose();
      try { fs.unlinkSync(wav); } catch (e) {}
    } else { console.log('SKIP cue fallback device-dependent'); }
  } catch (e) { ok('cue fallback error', false, e.stack || e.message); }
  manager.dispose();
  console.log('\nMIXER CORE: pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
})();
