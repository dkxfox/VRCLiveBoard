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
  // transcriptsDir 比 liveTranslateDir 更具体(可指向另一套字幕目录): 读 transcript_content 时先认它所在根的设置,
  // 避免本机实际运行的 LiveTranslate 设置把测试/自定义字幕目录的 content 覆盖掉。
  if (o.transcriptsDir) roots = roots.concat(_rootsFromInput(o.transcriptsDir));
  if (o.liveTranslateDir) roots = roots.concat(_rootsFromInput(o.liveTranslateDir));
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
  // transcriptsDir 显式指定且存在时, 文件发现只认它(不从 ocrtl.liveTranslateDir 的根再混入另一套字幕);
  // 目录尚不存在(如首次配置前)才退回 liveTranslateDir 的根候选。
  const tdRaw = _norm(o.transcriptsDir);
  const explicitDirExists = !!(tdRaw && _isDir(tdRaw));
  let explicitDirs = transcriptDirectories(Object.assign({}, o, { noAuto: true }));
  if (explicitDirExists) explicitDirs = transcriptDirectories(Object.assign({}, o, { liveTranslateDir: '', noAuto: true }));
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
  // 显式目录存在就只认它(即使里面暂时没有匹配的文件, 例如仅译文模式找原文时);
  // 只有未显式指定/目录不存在, 才自动发现默认安装与下载目录, 避免混读另一套 LiveTranslate 数据.
  if (!o.noAuto && !explicitDirExists) {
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

// ===== 显示选项(2026-12-22): 原文 / 原文语种 / 分条节奏 =====
const LANG_NAMES = {
  'zh-CN': {
    en: '英语', ja: '日语', ko: '韩语', zh: '中文', yue: '粤语', ru: '俄语', fr: '法语', de: '德语', es: '西班牙语', pt: '葡萄牙语', it: '意大利语',
    ar: '阿拉伯语', th: '泰语', vi: '越南语', id: '印尼语', ms: '马来语', hi: '印地语', tr: '土耳其语', nl: '荷兰语', pl: '波兰语', uk: '乌克兰语',
    sv: '瑞典语', cs: '捷克语', el: '希腊语', he: '希伯来语', fa: '波斯语', ro: '罗马尼亚语', hu: '匈牙利语', fi: '芬兰语', da: '丹麦语', no: '挪威语',
    bg: '保加利亚语', ca: '加泰罗尼亚语', ta: '泰米尔语', te: '泰卢固语', ur: '乌尔都语', bn: '孟加拉语', sw: '斯瓦希里语', km: '高棉语', lo: '老挝语',
    my: '缅甸语', mn: '蒙古语', kk: '哈萨克语', uz: '乌兹别克语', ka: '格鲁吉亚语', hy: '亚美尼亚语'
  },
  'zh-TW': {
    en: '英語', ja: '日語', ko: '韓語', zh: '中文', yue: '粵語', ru: '俄語', fr: '法語', de: '德語', es: '西班牙語', pt: '葡萄牙語', it: '義大利語',
    ar: '阿拉伯語', th: '泰語', vi: '越南語', id: '印尼語', ms: '馬來語', hi: '印地語', tr: '土耳其語', nl: '荷蘭語', pl: '波蘭語', uk: '烏克蘭語',
    sv: '瑞典語', cs: '捷克語', el: '希臘語', he: '希伯來語', fa: '波斯語', ro: '羅馬尼亞語', hu: '匈牙利語', fi: '芬蘭語', da: '丹麥語', no: '挪威語',
    bg: '保加利亞語', ca: '加泰隆尼亞語', ta: '坦米爾語', te: '泰盧固語', ur: '烏爾都語', bn: '孟加拉語', sw: '斯瓦希里語', km: '高棉語', lo: '寮語',
    my: '緬甸語', mn: '蒙古語', kk: '哈薩克語', uz: '烏茲別克語', ka: '喬治亞語', hy: '亞美尼亞語'
  },
  en: {
    en: 'English', ja: 'Japanese', ko: 'Korean', zh: 'Chinese', yue: 'Cantonese', ru: 'Russian', fr: 'French', de: 'German', es: 'Spanish', pt: 'Portuguese',
    it: 'Italian', ar: 'Arabic', th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay', hi: 'Hindi', tr: 'Turkish', nl: 'Dutch', pl: 'Polish',
    uk: 'Ukrainian', sv: 'Swedish', cs: 'Czech', el: 'Greek', he: 'Hebrew', fa: 'Persian', ro: 'Romanian', hu: 'Hungarian', fi: 'Finnish', da: 'Danish',
    no: 'Norwegian', bg: 'Bulgarian', ca: 'Catalan', ta: 'Tamil', te: 'Telugu', ur: 'Urdu', bn: 'Bengali', sw: 'Swahili', km: 'Khmer', lo: 'Lao',
    my: 'Burmese', mn: 'Mongolian', kk: 'Kazakh', uz: 'Uzbek', ka: 'Georgian', hy: 'Armenian'
  }
};
function _uiLang(lang) {
  const s = String(lang || '').toLowerCase();
  if (s.indexOf('en') === 0) return 'en';
  if (s.indexOf('tw') >= 0 || s.indexOf('hant') >= 0 || s.indexOf('hk') >= 0 || s.indexOf('mo') >= 0) return 'zh-TW';
  return 'zh-CN';
}
function normalizeLang(code) {
  const s = String(code || '').trim().toLowerCase().replace(/_/g, '-');
  const base = s.split('-')[0];
  const alias = {
    cmn: 'zh', zho: 'zh', chi: 'zh', chs: 'zh', cht: 'zh', 'zh-cn': 'zh', 'zh-tw': 'zh', 'zh-hans': 'zh', 'zh-hant': 'zh', mandarin: 'zh',
    yue: 'yue', cantonese: 'yue', jp: 'ja', jpn: 'ja', japanese: 'ja', eng: 'en', english: 'en', kr: 'ko', kor: 'ko', korean: 'ko',
    rus: 'ru', russian: 'ru', fra: 'fr', fre: 'fr', french: 'fr', deu: 'de', ger: 'de', german: 'de', spa: 'es', spanish: 'es',
    por: 'pt', portuguese: 'pt', ita: 'it', italian: 'it', ara: 'ar', arabic: 'ar', tha: 'th', thai: 'th', vie: 'vi', vietnamese: 'vi',
    ind: 'id', indonesian: 'id', msa: 'ms', malay: 'ms', hin: 'hi', hindi: 'hi', tur: 'tr', turkish: 'tr', nld: 'nl', dut: 'nl', dutch: 'nl',
    pol: 'pl', polish: 'pl', ukr: 'uk', ukrainian: 'uk', swe: 'sv', swedish: 'sv', ces: 'cs', cze: 'cs', czech: 'cs', ell: 'el', gre: 'el', greek: 'el',
    heb: 'he', hebrew: 'he', fas: 'fa', per: 'fa', persian: 'fa', ron: 'ro', rum: 'ro', romanian: 'ro', hun: 'hu', hungarian: 'hu',
    fin: 'fi', finnish: 'fi', dan: 'da', danish: 'da', nor: 'no', norwegian: 'no', bul: 'bg', bulgarian: 'bg'
  };
  return alias[s] || alias[base] || base;
}
function languageLabel(code, uiLang) {
  const c = normalizeLang(code);
  const table = LANG_NAMES[_uiLang(uiLang)] || LANG_NAMES['zh-CN'];
  if (table[c]) return table[c];
  const base = c.split('-')[0];
  if (table[base]) return table[base];
  const fallback = _uiLang(uiLang) === 'en' ? 'Unknown' : (_uiLang(uiLang) === 'zh-TW' ? '未知' : '未知');
  return c && c !== 'und' && c !== 'unknown' ? c.toUpperCase() : fallback;
}
// 无 LiveTranslate 语言元数据时的兜底: 按文字脚本判常见语言; 明确配置了 asr_language 时优先用它。
function detectLanguage(text, hint) {
  const s = String(text || '');
  const h = normalizeLang(hint);
  const hasHint = !!(h && h !== 'auto' && h !== 'none' && h !== 'und');
  if (/[\u3040-\u30ff\u31f0-\u31ff]/.test(s)) return 'ja';
  if (/[\uac00-\ud7af\u1100-\u11ff]/.test(s)) return 'ko';
  // 汉字在日/韩/中/粤都可能出现; 用户明确固定了 asr_language 时优先用配置(旧版仅译文文件/无 DB 兜底时尤其重要), auto 才判中文。
  if (/[\u4e00-\u9fff]/.test(s)) return hasHint ? h : 'zh';
  if (/[\u0400-\u04ff]/.test(s)) return hasHint ? h : 'ru';
  if (/[\u0600-\u06ff]/.test(s)) return hasHint ? h : 'ar';
  if (/[\u0590-\u05ff]/.test(s)) return hasHint ? h : 'he';
  if (/[\u0e00-\u0e7f]/.test(s)) return hasHint ? h : 'th';
  if (/[\u0900-\u097f]/.test(s)) return hasHint ? h : 'hi';
  if (/[\u0370-\u03ff]/.test(s)) return hasHint ? h : 'el';
  if (/[A-Za-z\u00c0-\u024f]/.test(s)) return (hasHint && !/^en/.test(h)) ? h : 'en';
  return hasHint ? h : 'und';
}
// 读 LiveTranslate v1.0.2 的 transcripts.db(只读)拿每条原文的识别语种; 比脚本兜底准(如粤语 yue / 日英混说)。
// 读不到/数据库被锁/旧版无库 -> 返回空表, 调用方退回 detectLanguage。按 DB+WAL 的 mtime/size 缓存。
let langMapCache = { dir: '', sig: '', lastId: 0, dbSize: 0, map: null };
let recentCache = new Map(); // key → result(最多 8 个, 供 10/20 条等不同 limit 共用; 文件/DB 变化自动失效)
function _dbSig(dir) {
  const dbFile = path.join(dir, 'transcripts.db');
  try {
    const st = fs.statSync(dbFile);
    let walSig = '';
    try { const ws = fs.statSync(dbFile + '-wal'); walSig = ws.mtimeMs + ':' + ws.size; } catch (e) {}
    return { sig: st.mtimeMs + ':' + st.size + '|' + walSig, dbFile: dbFile, size: st.size };
  } catch (e) { return null; }
}
function _addLangRow(map, r) {
  const lang = normalizeLang(r.lang);
  const o = String(r.original || '').trim();
  const t = String(r.translation || '').trim();
  if (!lang || (!o && !t)) return;
  const dd = new Date(Number(r.ts) * 1000);
  if (!isFinite(dd.getTime())) return;
  const hh = ('0' + dd.getHours()).slice(-2) + ':' + ('0' + dd.getMinutes()).slice(-2) + ':' + ('0' + dd.getSeconds()).slice(-2);
  if (o) {
    map[hh + '|' + o] = lang;
    map['orig|' + o] = lang;
  }
  if (t) map[hh + '|' + t] = lang;
}
// 只读 transcripts.db 的每条 lang → 时间/原文/译文 → lang 的索引。
// 2026-12-22 性能: LiveTranslate add() 只 INSERT 新行(不 UPDATE entries); WAL 每次追加都会变更,
// 原先每次重查 600 行 + 重建 1200 键(实测冷 5–10ms/次, 新条目每条触发一次)。现在首次/扩容才查 600 行,
// 之后 WAL 变更只查 id > lastId 的新行增量并入(通常 1 条, <1ms); DB 变小(重建/清空)或出错时回退全量。
function readLanguageMap(dir) {
  const d = _norm(dir);
  if (!d) return {};
  const info = _dbSig(d);
  if (!info) return {};
  const sig = info.sig, dbFile = info.dbFile;
  const old = langMapCache;
  if (old.dir === d && old.sig === sig && old.map) return old.map;
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      let reuse = old.dir === d && old.map && old.lastId > 0 && info.size >= old.dbSize;
      if (reuse) {
        // entries.id 是 INTEGER PRIMARY KEY(无 AUTOINCREMENT): 用户清空/删除历史后新行 id 可能回退到 ≤ lastId,
        // 此时增量 id>lastId 会漏新行 → 用 max(id) 检测回退并改走全量。
        try {
          const mx = db.prepare('SELECT max(id) AS m FROM entries').get();
          if (Number((mx && mx.m) || 0) < old.lastId) reuse = false;
        } catch (e) { reuse = false; }
      }
      if (reuse) {
        const map = old.map;
        let lastId = old.lastId, changed = false;
        for (let page = 0; page < 8; page++) {
          const rows = db.prepare('SELECT id, lang, ts, original, translation FROM entries WHERE id > ? ORDER BY id ASC LIMIT 500').all(lastId);
          if (!rows.length) break;
          for (const r of rows) { _addLangRow(map, r); if (Number(r.id) > lastId) lastId = Number(r.id); }
          changed = true;
          if (rows.length < 500) break;
        }
        if (changed) langMapCache = { dir: d, sig: sig, lastId: lastId, dbSize: info.size, map: map };
        else langMapCache = Object.assign({}, old, { sig: sig, dbSize: info.size });
        return map;
      }
      const map = {};
      // 按 id 取最近 600 行, 再老→新合并(同键以新行优先); id 同时作为后续增量游标。
      const rows = db.prepare('SELECT id, lang, ts, original, translation FROM entries ORDER BY id DESC LIMIT 600').all();
      let lastId = 0;
      for (let i = rows.length - 1; i >= 0; i--) {
        _addLangRow(map, rows[i]);
        if (Number(rows[i].id) > lastId) lastId = Number(rows[i].id);
      }
      langMapCache = { dir: d, sig: sig, lastId: lastId, dbSize: info.size, map: map };
      return map;
    } finally { try { db.close(); } catch (e) {} }
  } catch (e) {
    // 锁库/缺表/旧版无 node:sqlite: 先用上一次的映射兜底, 下次调用再试
    return (old.dir === d && old.map) ? old.map : {};
  }
}

// 把一条内容按聊天框上限切成多条(不截断/不丢字):
//  - 整条能放进 maxChars/maxLines 时不拆, 即使超过 softChars;
//  - 太长才按 softChars(默认 80)优先在句末/逗号/空格处拆; 无标点长词才硬拆;
//  - 再按 softChars + maxLines 装条; 非空白字符全部保留。
function chunkChatText(text, opts) {
  const o = opts || {};
  const maxChars = Math.max(16, Math.min(400, Number(o.maxChars) || 144));
  const maxLines = Math.max(2, Math.min(30, Number(o.maxLines) || 9));
  const softChars = Math.max(16, Math.min(maxChars, Number(o.softChars) || 80));
  const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '');
  if (!src.trim()) return [];
  const allLines = src.split('\n');
  if (Array.from(src).length <= maxChars && allLines.length <= maxLines) return [src];
  function splitLongLine(line, target) {
    const cps = Array.from(line);
    if (cps.length <= target) return [line];
    const parts = [];
    let i = 0;
    while (cps.length - i > target) {
      const end = i + target;
      let best = -1;
      const floor = i + Math.max(1, Math.floor(target * 0.45));
      for (let j = end; j > floor; j--) {
        const ch = cps[j - 1];
        if (/[。！？!?；;，,、：:…]/.test(ch) || (ch === '.' && (j >= cps.length || /\s/.test(cps[j] || '')))) { best = j; break; }
      }
      if (best < 0) {
        for (let j = end; j > floor; j--) { if (/\s/.test(cps[j - 1])) { best = j; break; } }
      }
      if (best <= i) best = end;
      let piece = cps.slice(i, best).join('').replace(/\s+$/, '');
      if (piece) parts.push(piece);
      i = best;
      while (i < cps.length && /\s/.test(cps[i])) i++;
    }
    let tail = cps.slice(i).join('').replace(/^\s+/, '');
    if (tail) parts.push(tail);
    return parts.length ? parts : [''];
  }
  const units = [];
  for (const line of allLines) {
    if (!line) { units.push(''); continue; }
    for (const p of splitLongLine(line, softChars)) units.push(p);
  }
  const chunks = [];
  let cur = [], curChars = 0;
  function flush() {
    if (!cur.length) return;
    const t = cur.join('\n').replace(/^\n+|\n+$/g, '');
    if (t) chunks.push(t);
    cur = []; curChars = 0;
  }
  for (const u of units) {
    const ul = Array.from(u).length;
    if (cur.length && (curChars + 1 + ul > softChars || cur.length + 1 > maxLines)) flush();
    // 空行不单独成块; 作为行间空行保留(在中间时)
    if (!u && !cur.length) continue;
    cur.push(u);
    curChars += (cur.length > 1 ? 1 : 0) + ul;
  }
  flush();
  return chunks.length ? chunks : [src];
}

// 每条停留时长: 基础 1 秒 + 50ms/字; 短条不低于 minHoldMs, 长条封顶 maxHoldMs;
// 队列里还有待显示内容时加速(1 条 0.8×, >4 条 0.65×), 尽量跟上但不丢条。
function holdMsFor(text, backlog, opts) {
  const o = opts || {};
  const n = Array.from(String(text || '')).length;
  const lo = Math.max(0, o.minHoldMs != null ? Number(o.minHoldMs) : 1500);
  const hi = Math.max(lo, o.maxHoldMs != null ? Number(o.maxHoldMs) : 6500);
  let ms = 1000 + n * 50;
  const b = Number(backlog) || 0;
  if (b > 4) ms *= 0.65; else if (b > 1) ms *= 0.8;
  return Math.min(hi, Math.max(lo, Math.round(ms)));
}

function formatTranscriptEntry(e, opts) {
  const o = opts || {};
  const orig = String((e && e.original) || '').trim();
  const trans = String((e && e.translation) || '').trim();
  const showOriginal = !!o.showOriginal;
  if (!trans && !showOriginal) return '';
  if (!orig && !trans) return '';
  let prefix = '';
  if (o.showLang) {
    const lang = (e && e.lang) || detectLanguage(orig || trans, o.hint);
    prefix = '[' + languageLabel(lang, o.uiLang) + '] ';
  }
  if (showOriginal && orig) return prefix + orig + (trans ? '\n→ ' + trans : '');
  return prefix + (trans || orig);
}

// 最近字幕回看缓冲(2026-12-22): 供控制台「最近字幕回看」面板读取最新 N 条识别/译文(含原文与语种)。
// 只读 TXT 尾部; 语种优先只读 DB; 不做任何界面抓取。聊天框被顶掉后可在这里补上下文。
function recentTranscriptEntries(opts, limit, uiLang) {
  const o = _opts(opts);
  const n = Math.max(1, Math.min(100, Math.round(Number(limit)) || 20));
  let content = 'both';
  try { content = _settingsContent(o); } catch (e) {}
  let files = [];
  try { files = listTranscriptFiles(Object.assign({}, o, { kind: 'all', content: content })); } catch (e) { files = []; }
  const f = files[0];
  if (!f) return { file: null, kind: null, entries: [] };
  // 回看面板打开时每 5s 拉一次: TXT(大小/mtime)+DB(WAL sig)+条数/界面语言未变 → 直接复用上次结果
  // (实测未命中 ~5.8ms/次; 未变化命中应 ~<0.5ms, 不重复解析/查库)。文件变了(新字幕)自然失效。
  let dbSig = '';
  try { const ds = _dbSig(f.dir); dbSig = ds ? ds.sig : ''; } catch (e) {}
  const cacheKey = [f.file, f.size, f.mtimeMs, content, n, uiLang || '', dbSig].join('|');
  if (recentCache.has(cacheKey)) return recentCache.get(cacheKey);
  const block = f.kind === 'legacy_all' || ((f.kind === 'daily' || f.kind === 'session') && content === 'both');
  function parseAt(maxBytes) {
    let text = '';
    try { text = readTail(f.file, maxBytes).text; } catch (e) { return null; }
    if (block) {
      const re = /\r?\n[ \t]*\r?\n/g;
      let end = 0, m;
      while ((m = re.exec(text))) end = m.index + m[0].length;
      text = end ? text.slice(0, end) : '';
    } else {
      const i = text.lastIndexOf('\n');
      text = i >= 0 ? text.slice(0, i + 1) : '';
    }
    try { return parseTranscript(text); } catch (e) { return []; }
  }
  // 最近 20 条通常几 KB: 先读尾部 64KB 足够; 若条数不够且文件更大再退回 256KB(长条目/大文件场景不丢)。
  let entries = parseAt(65536);
  if (entries === null) return { file: null, kind: null, entries: [] };
  if (entries.length < n && f.size > 65536) { const more = parseAt(262144); if (more) entries = more; }
  let map = {};
  try { map = readLanguageMap(f.dir) || {}; } catch (e) {}
  let hint = null;
  function getHint() {
    if (hint !== null) return hint;
    hint = '';
    try { const st = loadSettings(o); if (st && st.found && st.settings) hint = st.settings.asr_language || ''; } catch (e) {}
    return hint;
  }
  const out = [];
  for (const e of entries) {
    let orig = String(e.original || '').trim();
    let trans = String(e.translation || '').trim();
    if (f.kind === 'legacy_translation' || ((f.kind === 'daily' || f.kind === 'session') && content === 'translation')) {
      if (!trans && orig) { trans = orig; orig = ''; }
    }
    if (!orig && !trans) continue;
    let lang = map[(e.time || '') + '|' + orig] || map[(e.time || '') + '|' + trans] || map['orig|' + orig] || '';
    if (!lang) lang = detectLanguage(orig || trans, getHint());
    lang = normalizeLang(lang) || 'und';
    out.push({ time: e.time || '', lang: lang, langLabel: languageLabel(lang, uiLang), original: orig, translation: trans });
  }
  const result = { file: path.basename(f.file), kind: f.kind, entries: out.slice(-n) };
  if (recentCache.size >= 8) recentCache.delete(recentCache.keys().next().value);
  recentCache.set(cacheKey, result);
  return result;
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

function _resetAutoCacheForTest() { autoCache = { at: 0, roots: null }; contentCache = { at: 0, key: '', value: 'both' }; langMapCache = { dir: '', sig: '', lastId: 0, dbSize: 0, map: null }; recentCache = new Map(); }

module.exports = {
  releaseVersion, rootCandidates, loadSettings, modelFromSettings,
  transcriptDirectories, fileKind, listTranscriptFiles, newestTranscript,
  readTail, parseTranscript, translationsFromText, originalsFromText, diagnostics,
  contentMode: _settingsContent,
  normalizeLang, languageLabel, detectLanguage, readLanguageMap,
  chunkChatText, holdMsFor, formatTranscriptEntry, recentTranscriptEntries,
  _resetAutoCacheForTest
};
