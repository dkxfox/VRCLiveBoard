'use strict';
// 生成 1.5 动效「AGC 登月源码背景」的运行时数据。
// 原始资料: docs/AGC-APOLLO-11/{Luminary099,Comanche055} (Apollo 11 public-domain transcriptions)
// 产物: src/web/public/agc-bg-data.js
// 用法: node scripts/dev/build-agc-bg.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const SRC = path.join(ROOT, 'docs', 'AGC-APOLLO-11');
const OUT = path.join(ROOT, 'src', 'web', 'public', 'agc-bg-data.js');

// 只挑选短小、能代表 AGC 登月/显示/执行逻辑的连续片段；不改写原文，仅把文件里的 tab 换成 4 空格便于画布排版。
const SPECS = [
  { id: 'lm-burn', source: 'Luminary099', file: 'BURN_BABY_BURN--MASTER_IGNITION_ROUTINE.agc', label: 'MASTER IGNITION', start: '# BURN, BABY, BURN -- MASTER IGNITION ROUTINE', count: 20 },
  { id: 'lm-burnbaby', source: 'Luminary099', file: 'BURN_BABY_BURN--MASTER_IGNITION_ROUTINE.agc', label: 'BURNBABY', start: 'BURNBABY\tTC\tPHASCHNG', count: 14 },
  { id: 'lm-p63', source: 'Luminary099', file: 'THE_LUNAR_LANDING.agc', label: 'P63 · LUNAR LANDING', start: '#    P63: THE LUNAR LANDING, BRAKING PHASE', count: 30 },
  { id: 'lm-guide', source: 'Luminary099', file: 'LUNAR_LANDING_GUIDANCE_EQUATIONS.agc', label: 'FLIGHT SEQUENCE', start: '# LUNAR LANDING FLIGHT SEQUENCE TABLES', count: 18 },
  { id: 'lm-exec', source: 'Luminary099', file: 'EXECUTIVE.agc', label: 'EXECUTIVE · NOVAC', start: '# TO ENTER A JOB REQUEST REQUIRING NO VAC AREA:', count: 15 },
  { id: 'lm-interp', source: 'Luminary099', file: 'INTERPRETER.agc', label: 'INTERPRETER · DISPATCHER', start: 'INTPRET        RELINT', count: 12 },
  { id: 'lm-pinball', source: 'Luminary099', file: 'PINBALL_GAME_BUTTONS_AND_LIGHTS.agc', label: 'DSKY · VERB / NOUN', start: '# PROGRAM NAME -- KEYBOARD AND DISPLAY PROGRAM', count: 17 },
  { id: 'lm-throttle', source: 'Luminary099', file: 'THROTTLE_CONTROL_ROUTINES.agc', label: 'THROTTLE CONTROL', start: '# HERE FC, DESIRED THRUST, AND FP, PRESENT THRUST, UNWEIGHTED, ARE COMPUTED.', count: 15 },
  { id: 'lm-sband', source: 'Luminary099', file: 'S-BAND_ANTENNA_FOR_LM.agc', label: 'R05 · S-BAND ANTENNA', start: '# SUBROUTINE NAME: R05 - S-BAND ANTENNA FOR LM', count: 14 },
  { id: 'lm-selfcheck', source: 'Luminary099', file: 'AGC_BLOCK_TWO_SELF_CHECK.agc', label: 'SELF-CHECK · DSKY', start: '# CALLING SEQUENCE', count: 13 },
  { id: 'cm-exec', source: 'Comanche055', file: 'EXECUTIVE.agc', label: 'EXECUTIVE · NOVAC', start: 'NOVAC        INHINT', count: 24 },
  { id: 'cm-entry', source: 'Comanche055', file: 'REENTRY_CONTROL.agc', label: 'ENTRY INITIALIZATION', start: '# ENTRY INITIALIZATION ROUTINE', count: 28 },
  { id: 'cm-lexicon', source: 'Comanche055', file: 'ENTRY_LEXICON.agc', label: 'ENTRY LEXICON', start: '# URT0        INITIAL TARGET VECTOR', count: 19 },
  { id: 'cm-main', source: 'Comanche055', file: 'MAIN.agc', label: 'COLOSSUS 2A · MAIN', start: '# TROUBLE', count: 17 },
  { id: 'cm-pinball', source: 'Comanche055', file: 'PINBALL_GAME_BUTTONS_AND_LIGHTS.agc', label: 'DSKY · VERB / NOUN', start: '# THE LANGUAGE OF COMMUNICATION WITH THE PROGRAM IS A PAIR OF WORDS', count: 14 },
  { id: 'cm-auto', source: 'Comanche055', file: 'AUTOMATIC_MANEUVERS.agc', label: 'AUTO MANEUVERS', start: 'AHFNOROT    EXTEND', count: 15 },
  { id: 'cm-p61', source: 'Comanche055', file: 'P61-P67.agc', label: 'P61 · EMS INITIALIZATION', start: '# PROGRAM:    P61', count: 17 }
];

function sha256File(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function oneLine(s) { return String(s).replace(/\r?\n/g, ''); }

const streams = {};
let totalLines = 0;
for (const spec of SPECS) {
  const file = path.join(SRC, spec.source, spec.file);
  if (!fs.existsSync(file)) throw new Error('missing AGC source: ' + path.relative(ROOT, file));
  const lines = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  const want = oneLine(spec.start).replace(/\t/g, '    ').replace(/\s+$/, '');
  const hits = [];
  for (let i = 0; i < lines.length; i++) if (lines[i].replace(/\t/g, '    ').replace(/\s+$/, '').indexOf(want) >= 0) hits.push(i);
  if (hits.length !== 1) throw new Error(spec.id + ': start marker hits=' + hits.length + ' in ' + spec.file);
  const from = hits[0];
  const picked = lines.slice(from, from + spec.count).map(function (s) { return s.replace(/\t/g, '    ').replace(/\s+$/, ''); });
  if (picked.length !== spec.count) throw new Error(spec.id + ': short source range');
  const g = streams[spec.source] || (streams[spec.source] = { source: spec.source, title: spec.source === 'Luminary099' ? 'LUMINARY 099 · LUNAR MODULE' : 'COMANCHE 055 · COMMAND MODULE', fragments: [] });
  g.fragments.push({ id: spec.id, file: spec.file, label: spec.label, from: from + 1, to: from + spec.count, lines: picked });
  totalLines += spec.count;
}

const upstreamCommit = fs.readFileSync(path.join(SRC, 'UPSTREAM-COMMIT.txt'), 'utf8').trim();
// 「月面反射路径」悬停时才显现的源码：左右天线各对应 LM / CM 的 S-BAND ANTENNA 例程（R05）。
function hiddenExcerpt(source, file, label, ranges) {
  const filePath = path.join(SRC, source, file);
  const src = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  const lines = [];
  for (const [from, to] of ranges) {
    for (let i = from - 1; i < to; i++) lines.push(src[i].replace(/\t/g, '    ').replace(/\s+$/, ''));
  }
  return { source, file, label, ranges, lines };
}
const data = {
  schema: 1,
  title: 'APOLLO 11 · AGC SOURCE',
  upstream: 'https://github.com/chrislgarry/Apollo-11',
  upstreamCommit: upstreamCommit,
  license: 'Public Domain Mark 1.0',
  note: 'Verbatim excerpts from the Apollo 11 Guidance Computer transcriptions. Tabs expanded to four spaces; no other text changes.',
  hidden: {
    left: hiddenExcerpt('Luminary099', 'S-BAND_ANTENNA_FOR_LM.agc', 'R05 · S-BAND ANTENNA FOR LM', [[38, 39], [46, 46]]),
    right: hiddenExcerpt('Comanche055', 'S-BAND_ANTENNA_FOR_CM.agc', 'R05 · S-BAND ANTENNA FOR CM', [[32, 32], [41, 42]])
  },
  streams: Object.keys(streams).map(function (k) { return streams[k]; })
};
const allHashes = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true }).sort(function (a, b) { return a.name.localeCompare(b.name); })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.agc')) allHashes.push(sha256File(p));
  }
})(SRC);
data.sourceFilesSha256 = crypto.createHash('sha256').update(allHashes.join('\n')).digest('hex');

const out = [
  '// AUTO-GENERATED by scripts/dev/build-agc-bg.js — do not edit by hand.',
  '// Source: Apollo 11 Guidance Computer transcriptions (Public Domain Mark 1.0).',
  '// Full transcriptions + provenance: docs/AGC-APOLLO-11/',
  '(function(){',
  '  window.__VRCB_AGC_BG = ' + JSON.stringify(data, null, 2).replace(/\n/g, '\n  ') + ';',
  '})();',
  ''
].join('\n');
fs.writeFileSync(OUT, out, 'utf8');
console.log('[agc-bg] ' + data.streams.length + ' streams / ' + SPECS.length + ' excerpts / ' + totalLines + ' source lines / ' + Buffer.byteLength(out, 'utf8') + ' bytes -> ' + path.relative(ROOT, OUT));
console.log('[agc-bg] source-files-sha256 ' + data.sourceFilesSha256);
