'use strict';
// LiveTranslate v1.0.2 适配层(2026-12-22)。
// v1.0.0 起重构为 Velopack 安装/便携包: 可写数据从旧版"程序目录下"搬到 <安装根>\data
//   (安装版默认 %LocalAppData%\LiveTranslate\data; 便携包为解压根\data)。
// 字幕记录默认从"每次启动一组 livetrans_<时间戳>_{original,translation,all}.txt"改成
//   "每天一个 livetrans_YYYY-MM-DD.txt(默认 原文+译文)"或按会话 livetrans_YYYY-MM-DD_HHMMSS.txt。
// 本模块同时支持新旧两种布局/文件名/块格式, 供状态检测、语音字幕源与听写共用。
const fs = require('fs');
const path = require('path');
const os = require('os');

const TAIL_BYTES = 262144;
const AUTO_TTL_MS = 30000;
let autoCache = { at: 0, roots: null };
let contentCache = { at: 0, key: '', value: 'both' };

function _norm(p) { if (!p) return ''; try { return path.resolve(String(p)); } catch (e) { return ''; } }
function _isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
function _isFile(p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }
function _uniq(arr) { const out = []; arr.forEach(function (x) { if (x && out.indexOf(x) < 0) out.push(x); }); return out; }
function _opts(o) { return (typeof o === 'string') ? { liveTranslateDir: o } : (o || {}); }

function releaseVersion(root) {
  try {
    for (const rel of [path.join('current', 'release-id.txt'), 'release-id.txt']) {
      const p = path.join(root, rel);
      if (_isFile(p)) { const v = fs.readFileSync(p, 'utf8').trim(); if (v) return v; }
    }
  } catch (e) {}
  return '';
}

function _looksLikeRoot(dir) {
  try {
    return _isFile(path.join(dir, 'current', 'LiveTranslate.exe')) ||
      _isDir(path.join(dir, 'data')) ||
      _isDir(path.join(dir, 'transcripts')) ||
      _isFile(path.join(dir, 'user_settings.json')) ||
      _isFile(path.join(dir, 'LiveTranslate.exe')) ||
      _isFile(path.join(dir, 'release-id.txt'));
  } catch (e) { return false; }
}

function _discoverAutoRoots(force) {
  const now = Date.now();
  if (!force && autoCache.roots && now - autoCache.at < AUTO_TTL_MS) return autoCache.roots;
  const roots = [];
  try {
    const la = process.env.LOCALAPPDATA;
    if (la) {
      roots.push(path.join(la, 'LiveTranslate'));
      roots.push(path.join(la, 'Programs', 'LiveTranslate'));
    }
    const home = process.env.USERPROFILE || os.homedir();
    const dl = path.join(home, 'Downloads');
    let entries = [];
    try { entries = fs.readdirSync(dl, { withFileTypes: true }); } catch (e) {}
    for (const de of entries) {
      if (!de.isDirectory() || !/livetranslate/i.test(de.name)) continue;
      const d = path.join(dl, de.name);
      roots.push(d);
      try {
        for (const sub of fs.readdirSync(d, { withFileTypes: true })) {
          if (sub.isDirectory() && /livetranslate/i.test(sub.name)) roots.push(path.join(d, sub.name));
        }
      } catch (e) {}
    }
  } catch (e) {}
  autoCache = { at: now, roots: _uniq(roots.map(_norm)).filter(_looksLikeRoot) };
  return autoCache.roots;
}

// 从用户填写的"LiveTranslate 目录"推断可能的根目录(兼容: 根目录 / data / current / transcripts / 旧版根目录)。
function _rootsFromInput(input) {
  const dir = _norm(input);
  if (!dir) return [];
  const out = [dir];
  const base = path.basename(dir).toLowerCase();
  if (base === 'data' || base === 'current' || base === 'transcripts') {
    const parent = path.dirname(dir);
    out.push(parent);
    if (base === 'transcripts' && path.basename(parent).toLowerCase() === 'data') out.push(path.dirname(parent));
  }
  out.push(path.join(dir, 'data'));
  return _uniq(out);
}

function rootCandidates(opts) {
  const o = _opts(opts);
  let roots = [];
  if (o.liveTranslateDir) roots = roots.concat(_rootsFromInput(o.liveTranslateDir));
  if (o.transcriptsDir) roots = roots.concat(_rootsFromInput(o.transcriptsDir));
  if (!o.noAuto) roots = roots.concat(_discoverAutoRoots(!!o.fresh));
  return _uniq(roots.map(_norm).filter(Boolean)).filter(_isDir);
}

// 状态检测读 user_settings.json: 旧版在程序根目录, v1.0.2 在 <根>/data。
function loadSettings(opts) {
  const roots = rootCandidates(opts);
  for (const root of roots) {
    const candidates = [
      path.join(root, 'data', 'user_settings.json'),
      path.join(root, 'user_settings.json'),
      path.join(root, 'current', 'data', 'user_settings.json')
    ];
    for (const f of _uniq(candidates)) {
      if (!_isFile(f)) continue;
      try {
        const raw = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
        const s = JSON.parse(raw);
        if (!s || typeof s !== 'object') continue;
        const isV1 = _isFile(path.join(root, 'current', 'LiveTranslate.exe')) || /[\\/]data[\\/]/i.test(f);
        return { found: true, root: root, dataDir: isV1 ? path.join(root, 'data') : root, settingsPath: f, layout: isV1 ? 'v1' : 'legacy', version: releaseVersion(root) || null, settings: s };
      } catch (e) {}
    }
  }
  return { found: false };
}

function modelFromSettings(s) {
  if (!s || typeof s !== 'object') return null;
  const models = Array.isArray(s.models) ? s.models : [];
  const idx = Number(s.active_model) || 0;
  return models[idx] || models[0] || null;
}

function _settingsContent(opts) {
  const o = _opts(opts);
  if (o.content === 'both' || o.content === 'original' || o.content === 'translation') return o.content;
  const key = [o.liveTranslateDir || '', o.transcriptsDir || '', o.noAuto ? '1' : '0'].join('|');
  if (contentCache.key === key && Date.now() - contentCache.at < 5000) return contentCache.value;
  const r = loadSettings(o);
  const c = r && r.settings && r.settings.transcript_content;
  const value = (c === 'original' || c === 'translation') ? c : 'both';
  contentCache = { at: Date.now(), key: key, value: value };
  return value;
}

function transcriptDirectories(opts) {
  const o = _opts(opts);
  const out = [];
  function add(p) { p = _norm(p); if (p && _isDir(p) && out.indexOf(p) < 0) out.push(p); }
  const td = _norm(o.transcriptsDir);
  if (td) {
    add(td);
    const base = path.basename(td).toLowerCase();
    if (base === 'transcripts') {
      const parent = path.dirname(td);
      if (path.basename(parent).toLowerCase() === 'data') add(path.join(path.dirname(parent), 'data', 'transcripts'));
    } else {
      add(path.join(td, 'transcripts'));
      add(path.join(td, 'data', 'transcripts'));
      if (base === 'current') add(path.join(path.dirname(td), 'data', 'transcripts'));
    }
  }
  for (const root of rootCandidates(o)) {
    add(path.join(root, 'data', 'transcripts'));
    add(path.join(root, 'transcripts'));
  }
  return out;
}

function fileKind(name) {
  const n = String(name || '');
  if (/^livetrans_\d{4}-\d{2}-\d{2}\.txt$/.test(n)) return 'daily';
  if (/^livetrans_\d{4}-\d{2}-\d{2}_\d{6}\.txt$/.test(n)) return 'session';
  if (/^livetrans_\d{8}_\d{6}_original\.txt$/.test(n)) return 'legacy_original';
  if (/^livetrans_\d{8}_\d{6}_translation\.txt$/.test(n)) return 'legacy_translation';
  if (/^livetrans_\d{8}_\d{6}_all\.txt$/.test(n)) return 'legacy_all';
  if (/^livetrans_\d{4}-\d{2}-\d{2}(_\d{6})?\.srt$/.test(n)) return 'srt';
  if (/^livetrans_\d{4}-\d{2}-\d{2}(_\d{6})?\.csv$/.test(n)) return 'csv';
  return null;
}

// kind: 'translation'(语音字幕→聊天框) / 'original'(听写/麦克风原文) / 'all'
function listTranscriptFiles(opts) {
  const o = _opts(opts);
  const want = o.kind || 'translation';
  const content = _settingsContent(o);
  const explicitDirs = transcriptDirectories(Object.assign({}, o, { noAuto: true }));
  function collect(dirs) {
    const files = [];
    for (const dir of dirs) {
      let names = [];
      try { names = fs.readdirSync(dir); } catch (e) { continue; }
      for (const n of names) {
        const k = fileKind(n);
        if (!k || k === 'srt' || k === 'csv') continue;
        if (want === 'translation' && (k === 'legacy_original')) continue;
        if (want === 'original') {
          if (!['daily', 'session', 'legacy_original', 'legacy_all'].includes(k)) continue;
          if (content === 'translation' && (k === 'daily' || k === 'session')) continue;   // 仅译文文件没有原文可用
        }
        if (want === 'translation' && content === 'original' && (k === 'daily' || k === 'session')) continue;   // 仅原文模式没有译文
        try {
          const st = fs.statSync(path.join(dir, n));
          files.push({ file: path.join(dir, n), name: n, dir: dir, kind: k, size: st.size, mtimeMs: st.mtimeMs });
        } catch (e) {}
      }
    }
    return files;
  }
  let files = collect(explicitDirs);
  // 显式目录里有近 24h 内写过的文件就只用显式目录(测试隔离/用户指定优先); 否则再自动发现默认安装与下载目录。
  if (!o.noAuto) {
    const newestExplicit = files.length ? Math.max.apply(null, files.map(function (f) { return f.mtimeMs; })) : 0;
    if (!files.length || Date.now() - newestExplicit > 24 * 3600 * 1000) {
      const autoDirs = transcriptDirectories(o).filter(function (d) { return explicitDirs.indexOf(d) < 0; });
      files = files.concat(collect(autoDirs));
    }
  }
  files.sort(function (a, b) { return b.mtimeMs - a.mtimeMs || b.size - a.size; });
  return files;
}

function newestTranscript(opts) {
  const list = listTranscriptFiles(opts);
  return list[0] || null;
}

// 只取文件尾部, 避免按天累积的字幕文件越读越大; 非首行起始时丢弃半个首行。
function readTail(file, maxBytes) {
  const st = fs.statSync(file);
  const size = st.size;
  if (!size) return { text: '', from: 0, size: 0, mtimeMs: st.mtimeMs };
  const cap = Math.max(4096, Number(maxBytes) || TAIL_BYTES);
  const from = Math.max(0, size - cap);
  const len = size - from;
  const fd = fs.openSync(file, 'r');
  let buf;
  try {
    buf = Buffer.alloc(len);
    let off = 0;
    while (off < len) {
      const n = fs.readSync(fd, buf, off, len - off, from + off);
      if (!n) break;
      off += n;
    }
    buf = buf.slice(0, off);
  } finally { try { fs.closeSync(fd); } catch (e) {} }
  let text = buf.toString('utf8');
  if (from > 0) { const i = text.indexOf('\n'); if (i >= 0) text = text.slice(i + 1); else text = ''; }
  return { text: text, from: from, size: size, mtimeMs: st.mtimeMs };
}

// 解析旧版 _original/_translation/_all 与 v1.0.2 的按天/按会话 TXT。
// 返回 [{ time:'HH:MM:SS', original, translation, hasArrow }]。纯函数, 无 IO。
function parseTranscript(text) {
  const entries = [];
  let cur = null;
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) { cur = null; continue; }
    if (/^---/.test(trimmed) || /^#/.test(trimmed)) { cur = null; continue; }
    const tm = /^\s*\[(\d{1,2}):(\d{2}):(\d{2})\]\s?(.*)$/.exec(raw);
    if (tm) {
      const time = ('0' + tm[1]).slice(-2) + ':' + tm[2] + ':' + tm[3];
      const rest = tm[4];
      const inlineArrow = /^->\s?(.*)$/.exec(rest);
      if (inlineArrow) { cur = { time: time, original: '', translation: inlineArrow[1], hasArrow: true }; }
      else { cur = { time: time, original: rest, translation: '', hasArrow: false }; }
      entries.push(cur);
      continue;
    }
    const arrow = /^\s*->\s?(.*)$/.exec(raw);
    if (arrow) {
      if (cur && !cur.hasArrow) { cur.translation = arrow[1]; cur.hasArrow = true; }
      continue;
    }
    if (cur) {
      if (cur.hasArrow) cur.translation += (cur.translation ? '\n' : '') + trimmed;
      else cur.original += (cur.original ? '\n' : '') + trimmed;
    }
  }
  return entries;
}

// 取最后 count 条译文。opts: { kind, content }。
//  - 新 daily/session: content=both 只取 "-> 译文" 行(与旧 _translation 行为一致, 不把未翻译的原文当字幕);
//    content=translation 时 [时间] 行就是译文; content=original 时没有译文;
//  - 旧 _translation: [时间] 行都是译文(兼容旧版);
//  - 旧 _all: 只取带 -> 译文的块, 不把仅原文块当译文。
function translationsFromText(text, count, opts) {
  const n = Math.max(1, Number(count) || 2);
  const o = opts || {};
  const kind = o.kind || '';
  const content = (o.content === 'original' || o.content === 'translation') ? o.content : 'both';
  const vals = [];
  for (const e of parseTranscript(text)) {
    let v = '';
    if (kind === 'legacy_translation') v = String(e.original || e.translation || '').trim();
    else if (e.translation) v = String(e.translation).trim();
    else if ((kind === 'daily' || kind === 'session') && content === 'translation') v = String(e.original || '').trim();
    if (v) vals.push(v);
  }
  return vals.length ? vals.slice(-n).join('\n') : null;
}

// 取原文行(听写用); 旧 _all 里的 "[ts] -> 译文" 没有原文, 返回空被过滤。
function originalsFromText(text) {
  return parseTranscript(text).filter(function (e) { return e.original && e.original.trim(); });
}

function diagnostics(opts) {
  const o = _opts(opts);
  const dirs = transcriptDirectories(o);
  const files = [];
  for (const dir of dirs) {
    try {
      for (const n of fs.readdirSync(dir)) {
        if (/^livetrans_/.test(n) && /\.(txt|srt|csv)$/i.test(n)) files.push({ dir: dir, name: n, kind: fileKind(n) });
      }
    } catch (e) {}
  }
  return { dirs: dirs, files: files, settings: loadSettings(o) };
}

function _resetAutoCacheForTest() { autoCache = { at: 0, roots: null }; contentCache = { at: 0, key: '', value: 'both' }; }

module.exports = {
  releaseVersion, rootCandidates, loadSettings, modelFromSettings,
  transcriptDirectories, fileKind, listTranscriptFiles, newestTranscript,
  readTail, parseTranscript, translationsFromText, originalsFromText, diagnostics,
  contentMode: _settingsContent,
  _resetAutoCacheForTest
};
