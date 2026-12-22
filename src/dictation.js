'use strict';
// 语音听写(切片 2, 2026-09-28): 把"握拳 -> 说话 -> 松手"之间的语音变成文字, 交给聊天框。
// 三个引擎(按精度/依赖从好到差):
//   · livetranslate: **复用已装的 LiveTranslate**(SenseVoice ASR, 精度最好) —— 读它的 TXT 原文(旧 _original.txt;
//     v1.0.2 默认按天 livetrans_YYYY-MM-DD.txt 里 "[时间] 原文" 行, 不是 "-> 译文"),
//     只在 start/stop 之间新增的那些行算这次说的话。要求用户在 LiveTranslate 里把输入设备选成**麦克风**。
//   · sapi: Windows 自带离线识别(System.Speech), **零安装**但中文精度一般(用户实机反馈"不好用", 故默认不选它)。
//   · stub: 测试引擎(不出声, 固定文本), 供门禁与自检用。
// 命令通道(2026-09-28 修): 追加式命令日志 + 助手记已处理行数 —— 旧的"反复写同一个文件"会丢命令,
//   表现是"只能识别第一句话"。详见 src/helpers/dictation.ps1 顶部注释。
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');
const lt = require('./livetranslate-compat');

const ENGINES = ['livetranslate', 'sapi', 'stub'];

class Dictation {
  constructor(opts) {
    opts = opts || {};
    this.logger = opts.logger || { info: function () {}, warn: function () {}, error: function () {} };
    this.projectDir = opts.projectDir || path.join(__dirname, '..');
    const cfg = (opts.config && typeof opts.config === 'object') ? opts.config : {};
    this.cfg = { enabled: cfg.enabled === true, engine: 'sapi', culture: String(cfg.culture || ''), transcriptsDir: String(cfg.transcriptsDir || ''), mineOnly: cfg.mineOnly !== false };
    if (cfg.engine === 'stub' || cfg.engine === 'livetranslate' || cfg.engine === 'sapi') this.cfg.engine = cfg.engine;
    this.proc = null; this.rl = null;
    this.cmdFile = path.join(this.projectDir, 'logs', 'dictation.cmd');
    this.helper = path.join(this.projectDir, 'src', 'helpers', 'dictation.ps1');
    this.available = false; this.ready = false; this.listening = false;
    this.buffer = ''; this.partial = ''; this.lastError = null; this.recognizer = null;
    this.cmds = 0;                    // 助手实际执行过的命令数(用来验证命令通道不丢命令)
    this.onText = typeof opts.onText === 'function' ? opts.onText : function () {};
    this._stubTimer = null; this._waiters = []; this._lt = null;
  }
  apply(cfg) {
    const c = (cfg && typeof cfg === 'object') ? cfg : {};
    const wasEnabled = this.cfg.enabled, wasEngine = this.cfg.engine;
    if (c.enabled !== undefined) this.cfg.enabled = c.enabled === true;
    if (c.engine !== undefined && ENGINES.indexOf(c.engine) >= 0) this.cfg.engine = c.engine;
    if (c.culture !== undefined) this.cfg.culture = String(c.culture || '');
    if (c.transcriptsDir !== undefined) this.cfg.transcriptsDir = String(c.transcriptsDir || '');
    if (c.mineOnly !== undefined) this.cfg.mineOnly = c.mineOnly !== false;
    if (this.cfg.enabled && (!wasEnabled || wasEngine !== this.cfg.engine)) { this.closeHelper(); this.warmup(); }
    else if (!this.cfg.enabled && wasEnabled) this.close();
    return this.status();
  }
  status() {
    return {
      enabled: this.cfg.enabled, engine: this.cfg.engine, available: this.available, ready: this.ready,
      listening: this.listening, recognizer: this.recognizer, error: this.lastError, cmds: this.cmds,
      partial: this.partial, text: this.buffer, mineOnly: this.cfg.mineOnly, helper: path.relative(this.projectDir, this.helper),
      transcriptsDir: this.cfg.transcriptsDir || null
    };
  }
  // ---- LiveTranslate 引擎: 找最新原文文件, 记住读到的位置 ----
  // 2026-12-22 适配 v1.0.2: 数据搬到 <根>/data, 字幕默认改为按天 livetrans_YYYY-MM-DD.txt(原文+译文块);
  // 听写只取 "[HH:MM:SS] 原文" 行, 不再把 "-> 译文" 行/日期头当原文。仍兼容旧 _original.txt / _all.txt。
  ltOpts() {
    let transcriptsDir = this.cfg.transcriptsDir || '';
    let liveTranslateDir = '';
    try {
      const c = JSON.parse(fs.readFileSync(path.join(this.projectDir, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
      if (!transcriptsDir) {
        const d = c && c.sources && c.sources.livetranslate && c.sources.livetranslate.transcriptsDir;
        if (d) transcriptsDir = String(d);
      }
      if (c && c.ocrtl && c.ocrtl.liveTranslateDir) liveTranslateDir = String(c.ocrtl.liveTranslateDir);
    } catch (e) {}
    return { transcriptsDir: transcriptsDir, liveTranslateDir: liveTranslateDir };
  }
  ltDir() {
    const o = this.ltOpts();
    const dirs = lt.transcriptDirectories(o);
    return dirs.length ? dirs.join('; ') : (o.transcriptsDir || o.liveTranslateDir || '');
  }
  ltNewest() {
    try {
      return lt.newestTranscript(Object.assign({}, this.ltOpts(), { kind: 'original' }));
    } catch (e) { return null; }
  }
  // ---- 进程管理(SAPI 引擎才需要) ----
  warmup() {
    if (!this.cfg.enabled) return;
    if (this.cfg.engine === 'stub') { this.available = true; this.ready = true; this.recognizer = 'stub(测试用)'; return; }
    if (this.cfg.engine === 'livetranslate') {
      const n = this.ltNewest();
      this.available = !!n;
      this.ready = !!n;
      this.recognizer = n ? ('LiveTranslate (' + path.basename(n.file) + ')') : null;
      this.lastError = n ? null : ('没找到 LiveTranslate 原文 TXT: ' + (this.ltDir() || '(未配置目录)') +
        '；v1.0.2 默认写 livetrans_YYYY-MM-DD.txt(设置 > 字幕记录请保留 TXT, 内容选 原文+译文 或 仅原文)');
      if (!n) this.logger.warn('[听写] ' + this.lastError);
      else this.logger.info('[听写] 复用 LiveTranslate: ' + n.file);
      return;
    }
    if (this.proc) return;
    this.lastError = null;
    if (!fs.existsSync(this.helper)) { this.lastError = '找不到听写助手: ' + this.helper; this.logger.warn('[听写] ' + this.lastError); return; }
    const self = this;
    try { fs.mkdirSync(path.dirname(this.cmdFile), { recursive: true }); fs.writeFileSync(this.cmdFile, '', 'utf8'); } catch (e) {}
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', this.helper, '-CommandFile', this.cmdFile];
    if (this.cfg.culture) args.push('-Culture', this.cfg.culture);
    let child = null;
    try { child = spawn('powershell.exe', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); this.proc = child; }
    catch (e) { this.lastError = '启动听写助手失败: ' + e.message; this.logger.warn('[听写] ' + this.lastError); return; }
    this.rl = readline.createInterface({ input: child.stdout });
    // 只认「当前这个助手」的 stdout: 换引擎时旧 proc 迟到的 status 不能改写新引擎的 ready/recognizer
    this.rl.on('line', function (line) { if (self.proc === child) self.readLine(line); });
    child.stderr.on('data', function (d) { const s = String(d).trim(); if (s) self.logger.warn('[听写] 助手 stderr: ' + s.slice(0, 200)); });
    child.on('exit', function (code) {
      self.logger.info('[听写] 助手已退出(code=' + code + ')');
      if (self.proc !== child) return;   // 旧助手(已换掉)的 exit 不能清掉新助手的状态
      self.proc = null; self.ready = false; self.available = false; self.listening = false;
    });
  }
  readLine(line) {
    const s = String(line || '').trim();
    if (!s || s[0] !== '{') return;
    let j = null;
    try { j = JSON.parse(s); } catch (e) { return; }
    if (j.type === 'status') {
      if (j.cmd) this.cmds++;
      if (j.state === 'ready') { this.ready = true; this.available = true; this.recognizer = j.recognizer || this.recognizer; this.lastError = null; this.logger.info('[听写] 就绪: ' + (j.recognizer || '?') + ' (' + (j.culture || '?') + ')'); }
      else if (j.state === 'listening') { this.listening = true; }
      else if (j.state === 'stopping') { this.listening = false; }
      else if (j.state === 'idle') { this.listening = false; this.flushWaiters(); }
      else if (j.state === 'error') { this.lastError = j.error || '未知错误'; this.available = false; this.logger.warn('[听写] ' + this.lastError); this.flushWaiters(); }
    } else if (j.type === 'text') {
      if (j.final) { this.buffer += String(j.text || ''); this.partial = ''; try { this.onText(String(j.text || ''), true); } catch (e) {} this.flushWaiters(); }
      else { this.partial = String(j.text || ''); try { this.onText(this.partial, false); } catch (e) {} }
    }
  }
  flushWaiters() { const w = this._waiters; this._waiters = []; w.forEach(function (f) { try { f(); } catch (e) {} }); }
  // ---- 对外动作 ----
  start() {
    if (!this.cfg.enabled) return { ok: false, error: '听写未启用' };
    this.buffer = ''; this.partial = '';
    if (this.cfg.engine === 'stub') {
      const self = this;
      this.listening = true;
      clearTimeout(this._stubTimer);
      this._stubTimer = setTimeout(function () { self.buffer = '听写测试文本'; self.partial = ''; self.listening = false; self.flushWaiters(); }, 300);
      return { ok: true };
    }
    if (this.cfg.engine === 'livetranslate') {
      const n = this.ltNewest();
      if (!n) { this.warmup(); return { ok: false, error: this.lastError || '没有可用的转写文件' }; }
      this._lt = { file: n.file, size: n.size, at: Date.now() };
      this.listening = true;
      this.available = true; this.ready = true; this.lastError = null;
      return { ok: true };
    }
    if (!this.proc) this.warmup();
    if (!this.proc) return { ok: false, error: this.lastError || '听写助手未运行' };
    this.writeCmd('listen');
    return { ok: true };
  }
  stop(graceMs, opts) {
    const self = this;
    const wait = Math.max(0, Math.min(5000, Number(graceMs) || 0));
    if (this.cfg.engine === 'stub') {
      return new Promise(function (resolve) { setTimeout(function () { self.listening = false; resolve({ text: self.buffer, partial: self.partial }); }, Math.min(400, wait || 400)); });
    }
    if (this.cfg.engine === 'livetranslate') {
      // 宽限期: ASR 可能在我们松手之后才把那句写进文件(实测 LiveTranslate 有 1~3 秒延迟)
      return new Promise(function (resolve) {
        const grab = function () {
          const lines = self.readLtLines();
          const filter = (opts && typeof opts.filter === 'function') ? opts.filter : null;
          let kept = filter ? lines.filter(function (l) { return filter(l.atMs, l.text); }) : lines;
          // 安全阀(2026-09-28 踩过): 过滤后一行不剩时**保留全部** —— 宁可混进别人的话, 也不能让用户"说完什么都没发"。
          // 触发条件多为"游戏里静音"(VRChat 不上报 Voice/Viseme, 判据天然失效)。
          if (filter && kept.length === 0 && lines.length > 0) {
            self.logger.warn('[听写] 按语音活动过滤后为空 -> 保留全部(多半是静音中, 判据不可用)');
            kept = lines;
          }
          const dropped = lines.length - kept.length;
          if (dropped > 0) self.logger.info('[听写] 按「我说话的时间段」滤掉 ' + dropped + ' 行(别人的话)');
          self.listening = false;
          resolve({ text: kept.map(function (l) { return l.text; }).join(''), partial: self.partial, dropped: dropped });
        };
        if (wait) setTimeout(grab, Math.min(wait, 2500)); else grab();
      });
    }
    if (!this.proc) return Promise.resolve({ text: this.buffer, partial: this.partial });
    this.writeCmd('stop');
    if (!wait) return Promise.resolve({ text: this.buffer, partial: this.partial });
    return new Promise(function (resolve) {
      let done = false;
      const finish = function () { if (done) return; done = true; resolve({ text: self.buffer, partial: self.partial }); };
      self._waiters.push(finish);
      setTimeout(finish, wait);
    });
  }
  // 读 LiveTranslate 转写文件里「这次说话」新增的部分, 形如 "[11:04:07] 文本"
  // 返回 [{atMs(当天时刻), text}] —— 交给调用方按「我在说话」的窗口过滤(用户反馈: 会把环境里别人的话带进来)
  readLtLines() {
    let stt = this._lt;
    if (!stt) return [];
    try {
      const n = this.ltNewest();
      if (n && n.file !== stt.file) { stt = { file: n.file, size: 0, at: Date.now() }; this._lt = stt; }   // 跨天/新会话切文件
    } catch (e) {}
    let raw = '';
    try {
      const st = fs.statSync(stt.file);
      const from = st.size >= stt.size ? stt.size : 0;   // 文件被轮转/截断就整读
      const fd = fs.openSync(stt.file, 'r');
      const len = Math.max(0, st.size - from);
      const buf = Buffer.alloc(len);
      let read = 0;
      try {
        while (read < len) {
          const n = fs.readSync(fd, buf, read, len - read, from + read);
          if (!n) break;
          read += n;
        }
      } finally { try { fs.closeSync(fd); } catch (e) {} }
      raw = buf.slice(0, read).toString('utf8');
      stt.size = from + read;
    } catch (e) { return []; }
    const out = [];
    const day = new Date(); day.setHours(0, 0, 0, 0);
    for (const e of lt.originalsFromText(raw)) {
      const m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(String(e.time || ''));
      if (!m) continue;
      const atMs = day.getTime() + (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000;
      const txt = String(e.original || '').trim();
      if (txt) out.push({ atMs: atMs, text: txt });
    }
    return out;
  }
  writeCmd(cmd) {
    try { fs.appendFileSync(this.cmdFile, String(cmd) + '\n', 'utf8'); } catch (e) { this.logger.warn('[听写] 写命令失败: ' + e.message); }
  }
  closeHelper() {
    const p = this.proc;
    if (p) {
      this.writeCmd('quit');
      setTimeout(function () { try { if (p && !p.killed) p.kill(); } catch (e) {} }, 700);
      this.proc = null; this.rl = null;
    }
    // 旧实现在没有 proc(stub/livetranslate) 时直接 return, 于是换到 sapi 后 ready/available/recognizer
    // 还停在 stub(测试用)。轮询会立刻读到 stale ready, 不等 SAPI 助手真正就绪(本机冷启动约 2.5 秒)就发命令。
    this.ready = false; this.available = false; this.listening = false;
    this.recognizer = null; this.lastError = null;
  }
  close() { clearTimeout(this._stubTimer); this.listening = false; this.closeHelper(); }
}
module.exports = { Dictation: Dictation, ENGINES: ENGINES };
