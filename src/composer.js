'use strict';
const { filterText } = require('./swearfilter');
class Composer {
  constructor(opts) {
    this.osc = opts.osc;
    this.logger = opts.logger;
    this.swearFilter = opts.swearFilter || null;
    this.maxChars = opts.maxChars || 144;
    this.minSendIntervalMs = opts.minSendIntervalMs || 1200;
    this.sources = [];
    this.transients = [];
    this.vars = {};
    this.current = null;
    this.vrcOn = false;
    this.vrcInfo = null;
    this.ocrState = null;
    this.ocrResult = null;
    this._lastText = null;
    this._lastSentAt = 0;
    this._timer = null;
  }
  registerSource(src) { this.sources.push(src); this.logger.info('数据源已注册: ' + src.id); }
  unregisterSource(id) {
    const idx = this.sources.findIndex(function (s) { return s.id === id; });
    if (idx >= 0) { this.sources.splice(idx, 1); this.logger.info('数据源已移除: ' + id); }
  }
  pushTransient(text, priority, ttlMs, force) {
    this.transients.push({ text: text, priority: priority || 80, ttlUntil: Date.now() + (ttlMs || 8000), force: !!force });
    this.logger.info('临时文本(优先级 ' + (priority || 80) + '): ' + text.slice(0, 40));
  }
  getContext() { return { vars: this.vars, now: new Date() }; }
  render(text) {
    if (text === null || text === undefined) return null;
    const self = this;
    return String(text).replace(/\{([a-z0-9_]+)\}/gi, function (m, name) {
      const v = self.vars[name];
      return (v === undefined || v === null) ? '' : String(v);
    });
  }
  truncate(s) {
    const chars = Array.from(s);
    if (chars.length <= this.maxChars) return s;
    return chars.slice(0, this.maxChars).join('');
  }
  start() { const self = this; this._timer = setInterval(function () { self.tick(); }, 1000); this.tick(); }
  stop() { if (this._timer) clearInterval(this._timer); }
  async tick() {
    const now = Date.now();
    for (const src of this.sources) {
      if (!src.enabled) continue;
      if (src._busy) continue;   // 慢源不叠车: 上一轮 getText 未完成时不再次轮询(2026-12-17)
      const interval = src.intervalMs || 2000;
      if (now - (src._lastPoll || 0) < interval) continue;
      src._lastPoll = now;
      src._busy = true;
      // 源 tick 计时(M-20260927-07): 卡顿取证要能回答"这一次停顿是不是某个源拉出来的" —— 带耗时报给 diagperf,
      // 让它和页面端 <video> 停顿、主进程事件循环尖峰对同一条时轴(>=20ms 才记, 正常源几乎不产生记录)。
      const _t0 = Date.now();
      try {
        try { src._cached = await src.getText(this.getContext()); src._pollError = null; } catch (e) { src._cached = null; src._pollError = String((e && e.message) || e); }
        try { require('./diagperf').tickMark({ at: _t0, src: src.id, ms: Date.now() - _t0 }); } catch (e) {}
        if (src._cached !== null && src._cached !== undefined) src.lastText = src._cached;
      } finally {
        src._busy = false;
        src._lastPoll = Date.now();   // 慢源完成后至少再等一个 interval, 避免一结束就立刻重入
      }
    }
    this.transients = this.transients.filter(function (t) { return t.ttlUntil > now; });
    const cands = [];
    for (const src of this.sources) { if (src.enabled && src._cached) cands.push({ text: src._cached, priority: src.priority || 0, sourceId: src.id }); }
    for (const t of this.transients) cands.push({ text: t.text, priority: t.priority, sourceId: 'transient' });
    cands.sort(function (a, b) { return b.priority - a.priority; });
    if (!cands.length) return;
    let text = this.truncate(this.render(cands[0].text));
    if (this.swearFilter && this.swearFilter.enabled) text = filterText(text, this.swearFilter.words);
    if (!text) return;
    if (text === this._lastText) return;
    if (!cands[0].force && now - this._lastSentAt < this.minSendIntervalMs) return;
    const ok = this.osc.sendChatbox(text);
    if (ok) {
      this._lastText = text; this._lastSentAt = now;
      this.current = { text: text, sourceId: cands[0].sourceId, priority: cands[0].priority || 0, ttlUntil: cands[0].ttlUntil || 0, at: now };
      this.logger.info('[chatbox] (' + cands[0].sourceId + ') ' + JSON.stringify(text));
      // 2026-12-22: 给可排队的数据源一个"真的发出去了"的回执(如 LiveTranslate 长译文分条/防抢占跳条)。
      // 可选钩子; 没有 onSent 的源行为不变。仅在 OSC 发送成功且文本确实变化后调用。
      try {
        const src = this.sources.find(function (s) { return s.id === cands[0].sourceId; });
        if (src && typeof src.onSent === 'function') src.onSent(text);
      } catch (e) { try { this.logger.warn('[chatbox] onSent 钩子异常: ' + String((e && e.message) || e)); } catch (e2) {} }
    }
  }
  status() {
    const self = this;
    return {
      current: this.current,
      // 待发队列(2026-09-28 加, M-20260928-02): "我的字为什么没上屏"要看得到是谁在占着优先级。
      // 注意字段名: transients 已存在且是**数量**(下面那行), 这里用 transientQueue, 别再撞名(踩过)。
      transientQueue: (this.transients || []).map(function (t) { return { text: t.text, priority: t.priority, ttlUntil: t.ttlUntil }; }),
      ocrState: this.ocrState,
      ocrResult: this.ocrResult,
      vars: this.vars,
      sources: this.sources.map(function (s) {
        const o = { id: s.id, enabled: s.enabled, priority: s.priority, intervalMs: s.intervalMs, lastText: s.lastText || null, lastError: s._pollError || s.lastError || null };
        if (s.helperRunning !== undefined) o.helperRunning = s.helperRunning;
        if (s.lastRaw !== undefined) o.lastRaw = s.lastRaw;
        return o;
      }),
      transients: this.transients.length
    };
  }
}
module.exports = { Composer };
