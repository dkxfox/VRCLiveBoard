'use strict';
// 监听 LiveTranslate 字幕记录: 把最新译文推到聊天框。
// 2026-12-22 适配 v1.0.2:
//   - 新默认文件是 <data>/transcripts/livetrans_YYYY-MM-DD.txt(按天, 默认 原文+译文 块, 译文在 "  -> " 行);
//   - 也支持按会话 livetrans_YYYY-MM-DD_HHMMSS.txt 与旧版 livetrans_<时间戳>_translation.txt / _all.txt;
//   - 数据目录支持 <根>/data/transcripts(新) / <根>/transcripts(旧) / 直接 transcripts 目录;
//   - 只读文件尾部(默认最多 256KB), 按 "消息块" 取译文, 不会把原文误当译文或只认旧文件名。
const lt = require('../src/livetranslate-compat');

function createSource(config, logger) {
  const s = { id: 'livetranslate', enabled: config.enabled !== false, priority: config.priority || 40, intervalMs: config.intervalMs || 1500, lastError: null };
  const maxAgeMs = config.maxAgeMs || 12000;
  const lines = config.lines || 2;
  const opts = { transcriptsDir: config.transcriptsDir || '', liveTranslateDir: config.liveTranslateDir || '', kind: 'translation' };
  let lastFile = null;
  let lastText = null;

  s.getText = function (ctx) {
    try {
      const files = lt.listTranscriptFiles(opts);
      if (!files.length) return null;
      const content = lt.contentMode(opts);
      let chosen = null, text = null;
      for (const f of files.slice(0, 8)) {
        if (Date.now() - f.mtimeMs > maxAgeMs) break;   // 按 mtime 降序, 后面的只会更旧
        const tail = lt.readTail(f.file);
        const t = lt.translationsFromText(tail.text, lines, { kind: f.kind, content: content });
        if (t) { chosen = f; text = t; break; }
      }
      if (!chosen) return null;
      if (lastFile !== chosen.file) { lastFile = chosen.file; lastText = null; }
      if (text) lastText = text;
      return lastText;
    } catch (e) { s.lastError = String(e.message); return null; }
  };
  return s;
}
module.exports = { id: 'livetranslate', version: '0.2.0', createSource: createSource };
