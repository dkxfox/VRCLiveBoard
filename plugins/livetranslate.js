'use strict';
// 监听 LiveTranslate 字幕记录 → 按节奏把译文/原文推到聊天框。
// 2026-12-22 v1.0.2 适配 + 显示选项:
//   - 支持新版 <根>/data/transcripts 与旧版 <根>/transcripts、按天/按会话 TXT、旧 _original/_translation/_all;
//   - 可选显示原文(原文在上, 译文在下 "→ 译文")与开头显示原文语种(如 [英语], 优先读 LiveTranslate SQLite 的
//     每条 lang, 读不到按文字脚本兜底);
//   - 不再"每次取最新 2 行覆盖": 新内容进队列, 每条按字数停留; 长内容按句读/空白拆成多条(≤聊天框 144 字/9 行),
//     等 composer 真的发出去(onSent)才推进下一条 —— 被高优先级提示抢占也不会跳条、截断或重复旧行。
//   - 自适应快节奏(2026-12-22 晚): 检测到对话太快/队列积压时, 暂时只发译文并把连续多条合并进一个聊天框
//     (每框仍 ≤144 字/9 行), 提高吞吐把积压追回来; 慢下来/队列清空几秒后自动恢复"原文+语种"完整格式。
const fs = require('fs');
const path = require('path');
const { StringDecoder } = require('string_decoder');
const lt = require('../src/livetranslate-compat');

function clampInt(v, lo, hi, dft) {
  const n = Math.round(Number(v));
  return isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dft;
}

function createSource(config, logger) {
  const cfg = config || {};
  const baseOpts = { transcriptsDir: cfg.transcriptsDir || '', liveTranslateDir: cfg.liveTranslateDir || '' };
  const maxAgeMs = Number(cfg.maxAgeMs) || 12000;
  const initialRecent = clampInt(cfg.lines, 1, 5, 2);
  const fastModeEnabled = cfg.fastMode !== false;
  const fastCooldownMs = Math.max(0, cfg.fastCooldownMs != null ? Number(cfg.fastCooldownMs) || 0 : 6000);
  const fastWindowMs = Math.max(100, Number(cfg.fastWindowMs) || 6000);
  const fastQueueThreshold = clampInt(cfg.fastQueueThreshold, 1, 20, 3);
  const fastWindowEntries = clampInt(cfg.fastWindowEntries, 1, 50, 4);
  const fastBatchMax = clampInt(cfg.fastBatchMax, 1, 12, 5);
  const limits = {
    maxChars: clampInt(cfg.maxChars, 16, 400, 144),
    maxLines: clampInt(cfg.maxLines, 2, 30, 9),
    softChars: clampInt(cfg.softChars, 16, 400, 80),
    minHoldMs: cfg.minHoldMs != null ? Math.max(0, Number(cfg.minHoldMs) || 0) : 1500,
    maxHoldMs: cfg.maxHoldMs != null ? Math.max(0, Number(cfg.maxHoldMs) || 0) : 6500
  };
  if (limits.softChars > limits.maxChars) limits.softChars = limits.maxChars;
  if (limits.maxHoldMs < limits.minHoldMs) limits.maxHoldMs = limits.minHoldMs;

  const s = {
    id: 'livetranslate', enabled: cfg.enabled !== false, priority: cfg.priority || 40, intervalMs: cfg.intervalMs || 1500,
    lastError: null, showOriginal: cfg.showOriginal === true, showLang: cfg.showLang === true, fastMode: fastModeEnabled, lang: String(cfg.lang || cfg.uiLang || 'zh-CN')
  };
  let follower = null;     // 当前跟随的 TXT: {file,kind,content,blockMode,offset,pending,decoder,lastPollAt}
  let queue = [];          // 还没开始显示的原文字段 [{time,original,translation,lang?,_dir}]
  let current = null;      // 正在显示的一条/一批: {raws:[...],chunks,idx,text,shown,shownAt,compact}
  let lastDeliveredRaw = null; // 上一次真正发出去的整条文本(未过滤), 用于相同文本连发时避免 composer 去重导致队列卡住
  let arrivalLog = [];     // 最近入队时间戳(判断快节奏)
  let fastUntil = 0;       // 快节奏模式保持到何时(含冷却)
  let langHintCache = { at: 0, value: '' };

  function getLangHint() {
    if (Date.now() - langHintCache.at < 10000) return langHintCache.value;
    let value = '';
    try {
      const r = lt.loadSettings({ transcriptsDir: baseOpts.transcriptsDir, liveTranslateDir: baseOpts.liveTranslateDir, fresh: false });
      if (r && r.found && r.settings && r.settings.asr_language) value = String(r.settings.asr_language);
    } catch (e) {}
    langHintCache = { at: Date.now(), value: value };
    return value;
  }
  function displayOpts() {
    return {
      showOriginal: s.showOriginal, showLang: s.showLang, uiLang: s.lang, hint: s.showLang ? getLangHint() : '',
      maxChars: limits.maxChars, maxLines: limits.maxLines, softChars: limits.softChars,
      minHoldMs: limits.minHoldMs, maxHoldMs: limits.maxHoldMs
    };
  }
  function displayable(raw) {
    return !!(String(raw.translation || '').trim() || (s.showOriginal && String(raw.original || '').trim()));
  }
  // 旧 _translation / 新版 content=translation 的 [时间] 行在 parseTranscript 里落在 original 字段: 这里挪回译文。
  function normalizeEntry(e, kind, content) {
    if (kind === 'legacy_translation' || ((kind === 'daily' || kind === 'session') && content === 'translation')) {
      if (!e.translation && e.original) { e.translation = e.original; e.original = ''; }
    }
    return e;
  }
  function pushEntries(entries, dir, kind, content) {
    let added = 0;
    for (const e of entries) {
      normalizeEntry(e, kind, content);
      if (!e.original && !e.translation) continue;
      e._dir = dir || '';
      queue.push(e);
      added++;
    }
    if (added && s.fastMode) {
      const now = Date.now();
      for (let i = 0; i < added; i++) arrivalLog.push(now);
      const cut = now - fastWindowMs;
      while (arrivalLog.length && arrivalLog[0] < cut) arrivalLog.shift();
      if (queue.length >= fastQueueThreshold || arrivalLog.length >= fastWindowEntries) {
        fastUntil = Math.max(fastUntil, now + fastCooldownMs);
      }
    }
  }
  function resolveLang(raw) {
    if (raw.lang) return raw.lang;
    const orig = String(raw.original || '').trim();
    let lang = '';
    const dir = raw._dir || (follower && follower.file ? path.dirname(follower.file) : '');
    if (dir) {
      try {
        const map = lt.readLanguageMap(dir) || {};
        const trans = String(raw.translation || '').trim();
        lang = map[String(raw.time || '') + '|' + orig] || map[String(raw.time || '') + '|' + trans] || map['orig|' + orig] || '';
      } catch (e) {}
    }
    if (!lang) lang = lt.detectLanguage(raw.original || raw.translation, getLangHint());
    raw.lang = lt.normalizeLang(lang) || 'und';
    return raw.lang;
  }
  function planEntry(raw) {
    if (s.showLang && !raw.lang) resolveLang(raw);
    const d = displayOpts();
    let text = '';
    try { text = lt.formatTranscriptEntry(raw, d); } catch (e) { text = ''; }
    if (!text) return [];
    return lt.chunkChatText(text, d);
  }
  function compactText(raw) {
    const t = String(raw.translation || '').trim();
    if (t) return t;
    // 快节奏只发译文: 只有用户本来就要看原文(showOriginal)时, 才把"无译文的原文"兜底放进批次;
    // 默认只看译文的用户不应因快节奏突然看到未翻译原文(与普通模式一致, 跳过)。
    return s.showOriginal ? String(raw.original || '').trim() : '';
  }
  function fastActive(now) {
    if (!s.fastMode) return false;
    if (arrivalLog.length) {
      const cut = now - fastWindowMs;
      while (arrivalLog.length && arrivalLog[0] < cut) arrivalLog.shift();
    }
    if (queue.length >= fastQueueThreshold || arrivalLog.length >= fastWindowEntries) {
      fastUntil = Math.max(fastUntil, now + fastCooldownMs);
    }
    return fastUntil > now;
  }
  function makeCurrent(raws, chunks, compact) {
    current = { raws: raws, chunks: chunks, idx: 0, text: chunks[0], shown: false, shownAt: 0, compact: !!compact };
    settleAlreadyShown();
    return current;
  }
  function startNext(now, fast) {
    if (fast) return startNextFast();
    while (queue.length) {
      const raw = queue.shift();
      if (!displayable(raw)) continue;
      const chunks = planEntry(raw);
      if (!chunks.length) continue;
      return makeCurrent([raw], chunks, false);
    }
    current = null;
    return null;
  }
  // 快节奏: 只发译文(无译文时用原文兜底, 不丢条目), 连续多条合并进同一个聊天框。
  function startNextFast() {
    while (queue.length) {
      if (!compactText(queue[0])) { queue.shift(); continue; }
      const raws = [];
      let chars = 0, lines = 0;
      while (queue.length && raws.length < fastBatchMax) {
        const raw = queue[0];
        const t = compactText(raw);
        if (!t) { queue.shift(); continue; }
        const tc = Array.from(t).length;
        const tl = t.split('\n').length;
        if (tc > limits.maxChars || tl > limits.maxLines) {
          if (raws.length) break;
          queue.shift();
          const chunks = lt.chunkChatText(t, limits);
          if (chunks.length) return makeCurrent([raw], chunks, true);
          continue;
        }
        const ac = chars + (raws.length ? 1 : 0) + tc;
        const al = lines + (raws.length ? 1 : 0) + tl;
        if (raws.length && (ac > limits.maxChars || al > limits.maxLines)) break;
        queue.shift(); raws.push(raw); chars = ac; lines = al;
      }
      if (raws.length) return makeCurrent(raws, [raws.map(compactText).join('\n')], true);
    }
    current = null;
    return null;
  }
  function settleAlreadyShown() {
    // composer 对与 _lastText 相同的文本不会重发也不会回调 onSent; 连续两条内容完全一样时按已展示处理, 防队列卡死。
    if (current && lastDeliveredRaw && current.text === lastDeliveredRaw) {
      current.shown = true; current.shownAt = Date.now();
    }
  }
  // 当前正显示"完整格式"且还没切到后续分片时, 进入快节奏立即改排成纯译文(更快, 少占屏);
  // 已发出去的完整条不会丢, 这里只是用更短形式提前占住屏并继续按回执推进。
  function switchCurrentToFast() {
    if (!current || current.compact || !current.raws || current.raws.length !== 1 || current.idx !== 0) return;
    // 已经发出去的"单条完整格式"不再补发一条纯译文副本(否则屏上会重复同一句译文): 让它按原停留结束, 下一条起进快节奏。
    // 只有还没发出去(等回执/等节拍)或本身要拆多片的长条, 才在进快节奏时改排成更短的格式。
    if (current.shown && current.chunks.length === 1) return;
    const raw = current.raws[0];
    const chunks = planCompact(raw);
    if (!chunks.length) { current = null; return; }
    const wasShown = current.shown, oldText = current.text, oldShownAt = current.shownAt;
    current = { raws: [raw], chunks: chunks, idx: 0, text: chunks[0], shown: false, shownAt: 0, compact: true };
    if (wasShown && chunks[0] === oldText) { current.shown = true; current.shownAt = oldShownAt; }
    settleAlreadyShown();
  }
  function planCompact(raw) {
    const t = compactText(raw);
    if (!t) return [];
    if (Array.from(t).length <= limits.maxChars && t.split('\n').length <= limits.maxLines) return [t];
    return lt.chunkChatText(t, limits);
  }
  function advanceDue(now, fast) {
    if (!current) { startNext(now, fast); return; }
    if (!current.shown) return;                        // 还没真的发出去(被抢占/等 composer 节拍)不推进
    const backlog = queue.length + (current.chunks.length - current.idx - 1);
    const hold = lt.holdMsFor(current.text, backlog, limits);
    if (now - current.shownAt < hold) return;
    if (current.idx + 1 < current.chunks.length) {
      current.idx++;
      current.text = current.chunks[current.idx];
      current.shown = false; current.shownAt = 0;
      settleAlreadyShown();
    } else {
      startNext(now, fast);
    }
  }
  s.onSent = function () {
    if (!current) return;
    lastDeliveredRaw = current.text;
    current.shown = true;
    current.shownAt = Date.now();
  };
  s.setOptions = function (patch) {
    if (!patch || typeof patch !== 'object') return;
    let changed = false;
    if (patch.showOriginal !== undefined && (!!patch.showOriginal) !== s.showOriginal) { s.showOriginal = !!patch.showOriginal; changed = true; }
    if (patch.showLang !== undefined && (!!patch.showLang) !== s.showLang) { s.showLang = !!patch.showLang; changed = true; }
    if (patch.lang !== undefined && String(patch.lang || 'zh-CN') !== s.lang) { s.lang = String(patch.lang || 'zh-CN'); changed = true; }
    if (patch.fastMode !== undefined && (!!patch.fastMode) !== s.fastMode) {
      s.fastMode = !!patch.fastMode; changed = true;
      if (!s.fastMode) fastUntil = 0;
    }
    // 当前还没切到后续分片时, 立刻按新选项重排当前这一条(切换后马上生效); 已展示过的分片不重发, 避免重复。
    if (changed && current && current.raws && current.idx === 0) {
      const now = Date.now();
      const fast = fastActive(now);
      if (fast) {
        if (!current.compact) switchCurrentToFast();
        // 已合并的纯译文批次与 showOriginal/showLang/lang 无关, 无需重排。
      } else if (!current.compact) {
        const wasShown = current.shown;
        const oldText = current.text;
        const chunks = planEntry(current.raws[0]);
        if (chunks.length) {
          current.chunks = chunks; current.idx = 0; current.text = chunks[0];
          // 文本没变(如关了原文但该条本来就只有译文)就保留已展示状态, 否则 composer 会觉得没变化而不再发送。
          if (!(wasShown && chunks[0] === oldText)) { current.shown = false; current.shownAt = 0; }
          settleAlreadyShown();
        } else { current = null; }
      } else if (!s.fastMode && current.raws.length === 1) {
        // 刚关掉快节奏模式: 当前这条若还是单条纯译文, 立即恢复用户选的原文/语种完整格式。
        const wasShown = current.shown, oldText = current.text, oldShownAt = current.shownAt;
        const chunks = planEntry(current.raws[0]);
        if (chunks.length) {
          current = { raws: current.raws.slice(), chunks: chunks, idx: 0, text: chunks[0], shown: false, shownAt: 0, compact: false };
          if (wasShown && chunks[0] === oldText) { current.shown = true; current.shownAt = oldShownAt; }
          settleAlreadyShown();
        } else { current = null; }
      }
    }
  };

  // ---------- 跟随 TXT(只读新增字节, 不整读按天累积的大文件) ----------
  function isBlockMode(kind, content) {
    if (kind === 'legacy_all') return true;
    if (kind === 'daily' || kind === 'session') return content !== 'original' && content !== 'translation';
    return false;
  }
  function lastBlankEnd(text) {
    const re = /\r?\n[ \t]*\r?\n/g;
    let end = 0, m;
    while ((m = re.exec(text))) end = m.index + m[0].length;
    return end;
  }
  function completeTailText(text, blockMode) {
    if (blockMode) { const end = lastBlankEnd(text); return end ? text.slice(0, end) : ''; }
    const i = text.lastIndexOf('\n');
    return i >= 0 ? text.slice(0, i + 1) : '';
  }
  function consumePending(f) {
    if (f.blockMode) {
      const end = lastBlankEnd(f.pending);
      if (!end) return [];
      const complete = f.pending.slice(0, end);
      f.pending = f.pending.slice(end);
      return lt.parseTranscript(complete);
    }
    const i = f.pending.lastIndexOf('\n');
    if (i < 0) return [];
    const complete = f.pending.slice(0, i + 1);
    f.pending = f.pending.slice(i + 1);
    return lt.parseTranscript(complete);
  }
  function readRange(file, from, to) {
    const len = Math.max(0, to - from);
    if (!len) return Buffer.alloc(0);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(len);
    let off = 0;
    try {
      while (off < len) {
        const n = fs.readSync(fd, buf, off, len - off, from + off);
        if (!n) break;
        off += n;
      }
    } finally { try { fs.closeSync(fd); } catch (e) {} }
    return buf.slice(0, off);
  }
  function pickFile() {
    let content = 'both';
    try { content = lt.contentMode(baseOpts); } catch (e) {}
    let files = [];
    try { files = lt.listTranscriptFiles({ transcriptsDir: baseOpts.transcriptsDir, liveTranslateDir: baseOpts.liveTranslateDir, kind: 'all', content: content }); } catch (e) { files = []; }
    let list = files.slice();
    if (!s.showOriginal) {
      list = list.filter(function (f) {
        if (f.kind === 'legacy_original') return false;
        if (content === 'original' && (f.kind === 'daily' || f.kind === 'session')) return false;
        return true;
      });
    } else if (list.length && (list[0].kind === 'legacy_original' || list[0].kind === 'legacy_translation')) {
      // 旧版同一会话有 _all(同时含原文+译文)时优先 _all, 避免只拿到 _translation 或 _original 一半。
      const stamp = (list[0].name.match(/_(\d{8}_\d{6})_/) || [])[1] || '';
      if (stamp) {
        const all = list.find(function (f) { return f.kind === 'legacy_all' && f.name.indexOf(stamp) >= 0; });
        if (all) list = [all].concat(list.filter(function (f) { return f !== all; }));
      }
    }
    return { file: list[0] || null, content: content };
  }
  function baselineFromFile(f, now) {
    const tail = lt.readTail(f.file, 262144);
    const text = completeTailText(tail.text, f.blockMode);
    const entries = lt.parseTranscript(text);
    for (const e of entries) normalizeEntry(e, f.kind, f.content);
    const picked = [];
    for (let i = entries.length - 1; i >= 0 && picked.length < initialRecent; i--) {
      if (displayable(entries[i])) picked.push(entries[i]);
    }
    picked.reverse();
    pushEntries(picked, path.dirname(f.file), f.kind, f.content);
    f.offset = tail.size;
  }
  function wholeFromFile(f) {
    const tail = lt.readTail(f.file, 262144);
    const text = completeTailText(tail.text, f.blockMode);
    pushEntries(lt.parseTranscript(text), path.dirname(f.file), f.kind, f.content);
    f.offset = tail.size;
  }
  function pollFollower(now) {
    const picked = pickFile();
    const f = picked.file;
    const content = picked.content;
    if (!f) { if (follower) follower.lastPollAt = now; return; }
    const kind = f.kind;
    const blockMode = isBlockMode(kind, content);
    if (!follower || follower.file !== f.file) {
      const first = !follower;
      const gap = follower ? now - (follower.lastPollAt || 0) : Infinity;
      const next = { file: f.file, kind: kind, content: content, blockMode: blockMode, offset: 0, pending: '', decoder: new StringDecoder('utf8'), lastPollAt: now };
      follower = next;
      if (first || gap > 30000) {
        if (now - f.mtimeMs <= maxAgeMs) { try { baselineFromFile(follower, now); } catch (e) { s.lastError = String(e.message || e); } }
        else { try { follower.offset = fs.statSync(f.file).size; } catch (e) {} }
      } else {
        // 运行中切到新文件(按天滚动/新会话): 该文件里的内容都是新的, 全部入队
        try { wholeFromFile(follower); } catch (e) { s.lastError = String(e.message || e); }
      }
      follower.lastPollAt = now;
      return;
    }
    if (follower.content !== content || follower.kind !== kind) {
      follower.kind = kind; follower.content = content; follower.blockMode = blockMode;
      follower.pending = ''; follower.decoder = new StringDecoder('utf8');
      try { follower.offset = fs.statSync(f.file).size; } catch (e) {}
      follower.lastPollAt = now;
      return;
    }
    try {
      const st = fs.statSync(f.file);
      if (st.size < follower.offset) {   // 被清空/截断: 从新的末尾开始, 不重放旧内容
        follower.offset = st.size; follower.pending = ''; follower.decoder = new StringDecoder('utf8');
      } else if (st.size > follower.offset) {
        const buf = readRange(f.file, follower.offset, st.size);
        follower.offset += buf.length;
        follower.pending += follower.decoder.write(buf);
        const entries = consumePending(follower);
        if (entries.length) pushEntries(entries, path.dirname(f.file), kind, content);
      }
    } catch (e) { s.lastError = String(e.message || e); }
    follower.lastPollAt = now;
  }

  s.getText = function (ctx) {
    try {
      const now = Date.now();
      pollFollower(now);
      const fast = fastActive(now);
      if (fast && current && !current.compact) switchCurrentToFast();
      advanceDue(now, fast);
      if (!current) startNext(now, fast);
      s.lastError = null;
      return current ? current.text : null;
    } catch (e) {
      s.lastError = String((e && e.message) || e);
      return current ? current.text : null;
    }
  };
  s._debug = function () { return { queued: queue.length, fast: fastActive(Date.now()), current: current ? { text: current.text, idx: current.idx, chunks: current.chunks.length, shown: current.shown, shownAt: current.shownAt, compact: !!current.compact, raws: current.raws ? current.raws.length : 0 } : null, file: follower ? follower.file : null, offset: follower ? follower.offset : 0 }; };
  return s;
}
module.exports = { id: 'livetranslate', version: '0.4.0', createSource: createSource };
