'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
// Real device/CueEngine integration: per-slot play/stop on fallback CueEngine and live CueHost.
const ROOT = path.join(__dirname, '..', '..');
const { MixerManager } = require(path.join(ROOT, 'src', 'audio', 'mixer-manager'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(name, cond, extra) { if (cond) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); } }
function silentWav(file, seconds) {
  const rate = 48000, ch = 2, n = rate * seconds, data = Buffer.alloc(n * ch * 2), head = Buffer.alloc(44 + data.length);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8); head.write('fmt ', 12); head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); head.writeUInt16LE(ch, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * ch * 2, 28);
  head.writeUInt16LE(ch * 2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40);
  data.copy(head, 44); fs.writeFileSync(file, head);
}
function quiet() { return { warn() {}, info() {}, error() {} }; }
(async function () {
  const probe = new MixerManager({ config: { mixer: {} }, save() {}, logger: quiet() });
  const dev = await probe.devices(); probe.dispose();
  const render = (dev.render || []).find(x => /cable input/i.test(x.name || ''));
  const capture = (dev.capture || [])[0];
  const cm = new MixerManager({ config: { mixer: {} }, save() {}, logger: quiet() });
  cm.devices = async () => ({ render: [{ name: 'Speakers' }], capture: [{ name: 'Microphone' }] });
  const miss = await cm.cableStatus(true);
  ok('cableStatus reports missing CABLE without throwing', miss.ok === true && miss.ready === false && miss.render === '' && miss.capture === '', JSON.stringify(miss));
  cm.dispose();
  const cs = await probe.cableStatus(true);
  const wantReady = !!(dev.render || []).some(x => /cable input|voicemeeter input|virtual audio cable/i.test(x.name || '')) && !!(dev.capture || []).some(x => /cable output|voicemeeter out|virtual audio cable/i.test(x.name || ''));
  ok('cableStatus shape and real-device result', cs.ok === true && typeof cs.ready === 'boolean' && cs.ready === wantReady && typeof cs.render === 'string' && typeof cs.capture === 'string', JSON.stringify(cs));
  if (!render) { console.log('SKIP no CABLE Input'); return process.exit(0); }
  const wa = path.join(os.tmpdir(), 'vrcb-cue-slot-a-' + process.pid + '.wav');
  const wb = path.join(os.tmpdir(), 'vrcb-cue-slot-b-' + process.pid + '.wav');
  silentWav(wa, 3); silentWav(wb, 4);
  const filesA = [{ slot: 0, path: wa, gainDb: 0, loop: true }, { slot: 1, path: wb, gainDb: 0, loop: true }];
  // ---- fallback CueEngine ----
  const m = new MixerManager({ config: { mixer: { masterOutputDevice: render.name, micCaptureDevice: '' } }, save() {}, logger: quiet() });
  try {
    const r = await m.cue({ files: filesA, startSlot: 0, leadMs: 80, monitor: false, duck: false, gain: 1 });
    ok('fallback cue startSlot accepted', r.ok && r.slots[0] === 0 && r.slots[1] === 1, JSON.stringify(r));
    await sleep(900);
    let st = await m.cueStatus();
    let tr = st.data && st.data.tracks || [];
    ok('fallback initial only slot 0 playing', tr.length === 2 && tr[0].playing === true && tr[1].playing === false && tr[0].progress > 0 && tr[1].progress === 0, JSON.stringify(tr));
    const f0Before = tr[0].frames, f1Before = tr[1].frames;
    let p1 = await m.cuePlaySlot(1, { files: filesA, leadMs: 80 });
    ok('fallback play slot 1 reuses session', p1.reused === true && p1.slot === 1 && p1.trackIndex === 1, JSON.stringify(p1));
    await sleep(900);
    st = await m.cueStatus(); tr = st.data.tracks;
    ok('fallback slot 1 starts, slot 0 continues', tr[0].playing && tr[1].playing && tr[1].progress > 0 && Number(tr[0].progress) > 0, JSON.stringify(tr));
    let p1s = await m.cueStopSlot(0);
    ok('fallback stop slot 0 response', p1s.ok && p1s.stopped === true && p1s.trackIndex === 0, JSON.stringify(p1s));
    await sleep(600);
    st = await m.cueStatus(); tr = st.data.tracks;
    ok('fallback slot 0 stopped while slot 1 still playing', tr[0].playing === false && tr[1].playing === true, JSON.stringify(tr));
    const stopProgress = Number(tr[0].progress), moveBefore = Number(tr[1].progress);
    await sleep(450); st = await m.cueStatus(); tr = st.data.tracks;
    ok('fallback stopped slot 0 holds position, slot 1 progresses', Number(tr[0].progress) === stopProgress && Number(tr[1].progress) > moveBefore, JSON.stringify({ tr, stopProgress, moveBefore }));
    await m.cuePlaySlot(0, { files: filesA, leadMs: 80 });
    await sleep(500); st = await m.cueStatus(); tr = st.data.tracks;
    ok('fallback replay slot 0 restarts from zero', tr[0].playing === true && Number(tr[0].progress) < 0.35, JSON.stringify(tr[0]));
    m.cueStopSlot(1); m.cueStopSlot(0); await sleep(1600);
    st = await m.cueStatus();
    ok('fallback all slots stopped ends running', st.running === false, JSON.stringify({ running: st.running, tracks: st.data && st.data.tracks }));
    /// restart from a dead session with all files and startSlot1
    const r2 = await m.cue({ files: filesA, startSlot: 1, leadMs: 50, monitor: false, duck: false, gain: 1 });
    await sleep(900); st = await m.cueStatus(); tr = st.data.tracks;
    ok('fallback restart only slot 1 is playing', r2.ok && tr[0].playing === false && tr[1].playing === true, JSON.stringify(tr));
  } catch (e) { ok('fallback slot test exception', false, e.stack || e.message); }
  finally { try { m.cueStop(); } catch (e) {} m.dispose(); }
  // ---- live CueHost ----
  if (!capture) console.log('SKIP live slot test: no capture device');
  else {
    const m2 = new MixerManager({ config: { mixer: { masterOutputDevice: render.name, micCaptureDevice: capture.name, systemCaptureDevice: '__none__', customs: [] } }, save() {}, logger: quiet() });
    try {
      await m2.start(); await sleep(800);
      const r = await m2.cue({ files: filesA, startSlot: 0, leadMs: 80, monitor: false, duck: false, gain: 1 });
      await sleep(900);
      let st = await m2.cueStatus(); let tr = st.data && st.data.tracks || [];
      ok('live initial only slot 0 playing', st.live === true && r.ok && tr.length === 2 && tr[0].playing === true && tr[1].playing === false, JSON.stringify(tr));
      const p = await m2.cuePlaySlot(1, { files: filesA, leadMs: 80 });
      await sleep(600); st = await m2.cueStatus(); tr = st.data.tracks;
      ok('live play slot 1 reuses session and plays', p.reused === true && tr[0].playing === true && tr[1].playing === true && tr[1].progress > 0, JSON.stringify(tr));
      await m2.cueStopSlot(0); await sleep(500); st = await m2.cueStatus(); tr = st.data.tracks;
      ok('live stop slot 0 keeps slot 1', tr[0].playing === false && tr[1].playing === true, JSON.stringify(tr));
      const stopP = Number(tr[0].progress), liveP = Number(tr[1].progress);
      await sleep(400); st = await m2.cueStatus(); tr = st.data.tracks;
      ok('live stopped slot 0 holds, slot 1 still playing', tr[0].playing === false && tr[1].playing === true && Number(tr[0].progress) === stopP && Number(tr[1].progress) > liveP, JSON.stringify(tr));
      await m2.cuePlaySlot(0, { files: filesA, leadMs: 80 }); await sleep(500); st = await m2.cueStatus(); tr = st.data.tracks;
      ok('live replay slot 0 restarts from zero', tr[0].playing === true && Number(tr[0].progress) < 0.35, JSON.stringify(tr[0]));
      m2.cueStop(); m2.stop();
    } catch (e) { ok('live slot test exception', false, e.stack || e.message); }
    finally { try { m2.dispose(); } catch (e) {} }
  }
  try { fs.unlinkSync(wa); fs.unlinkSync(wb); } catch (e) {}
  console.log('\nCUE SLOTS: pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e.stack || e); process.exit(1); });
