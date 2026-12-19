'use strict';
// 官方示例: 好友欢迎 v1.4 —— 批量名单(Excel 导入), player.joined -> 连进队列/加速/超时截断
// 2026-12-19 升级: 旧版 busy 时直接 return, 多个好友同时进房只会欢迎第一个。
// 现在:
//   ① 所有匹配好友都按到达顺序排队(不再静默丢弃);
//   ② 两位好友进房间隔 <= burstWindowMs -> 本批进入「连进模式」: 每片秒数/轮播次数/好友间停顿改用 burst* 设置;
//   ③ burstMode='queue' 挨个排队全部播完; 'cutoff' 从本批第一位进房起算 cutoffMs, 到点不再开始/继续后面的内容;
//   ④ 单人进房完全保持旧行为(自己的 loops/eachMs, 立即开始, 无停顿);
//   ⑤ 连进设置存于 config.plugins['friend-welcome'], 控制台插件设置里有独立表单。
module.exports = function (ctx) {
  const DEFAULT_BURST = { burstWindowMs: 8000, burstEachMs: 3000, burstLoops: 1, burstGapMs: 1000, burstMode: 'queue', cutoffMs: 20000 };
  const PRIORITY = 90;

  // 测试可注入 ctx.clock = { now(): number, sleep(ms): Promise }; 生产用系统时钟。
  const clock = (ctx.clock && typeof ctx.clock.now === 'function' && typeof ctx.clock.sleep === 'function') ? ctx.clock : null;
  function now() { return clock ? Number(clock.now()) : Date.now(); }
  function sleep(ms) {
    if (!(ms > 0)) return Promise.resolve();
    return clock ? Promise.resolve(clock.sleep(ms)) : new Promise(function (r) { setTimeout(r, ms); });
  }
  function clampInt(v, def, min, max) {
    if (v === undefined || v === null || v === '') return def;
    const n = Number(v);
    if (!isFinite(n)) return def;
    return Math.max(min, Math.min(max, Math.round(n)));
  }
  function readBurstConfig() {
    const c = ctx.config || {};
    const mode = String(c.burstMode || DEFAULT_BURST.burstMode).toLowerCase() === 'cutoff' ? 'cutoff' : 'queue';
    return {
      burstWindowMs: clampInt(c.burstWindowMs, DEFAULT_BURST.burstWindowMs, 0, 60000),
      burstEachMs: clampInt(c.burstEachMs, DEFAULT_BURST.burstEachMs, 2000, 60000),
      burstLoops: clampInt(c.burstLoops, DEFAULT_BURST.burstLoops, 1, 10),
      burstGapMs: clampInt(c.burstGapMs, DEFAULT_BURST.burstGapMs, 0, 30000),
      burstMode: mode,
      cutoffMs: clampInt(c.cutoffMs, DEFAULT_BURST.cutoffMs, 3000, 300000)
    };
  }
  function saveBurstConfig(input) {
    input = input || {};
    const cur = readBurstConfig();
    const mode = String(input.burstMode !== undefined ? input.burstMode : cur.burstMode).toLowerCase() === 'cutoff' ? 'cutoff' : 'queue';
    const next = {
      burstWindowMs: clampInt(input.burstWindowMs !== undefined ? input.burstWindowMs : cur.burstWindowMs, cur.burstWindowMs, 0, 60000),
      burstEachMs: clampInt(input.burstEachMs !== undefined ? input.burstEachMs : cur.burstEachMs, cur.burstEachMs, 2000, 60000),
      burstLoops: clampInt(input.burstLoops !== undefined ? input.burstLoops : cur.burstLoops, cur.burstLoops, 1, 10),
      burstGapMs: clampInt(input.burstGapMs !== undefined ? input.burstGapMs : cur.burstGapMs, cur.burstGapMs, 0, 30000),
      burstMode: mode,
      cutoffMs: clampInt(input.cutoffMs !== undefined ? input.cutoffMs : cur.cutoffMs, cur.cutoffMs, 3000, 300000)
    };
    ctx.config = ctx.config || {};
    Object.assign(ctx.config, next);
    return Object.assign({ ok: true }, next);
  }

  function friends() {
    const f = ctx.config.friends || [];
    if (!f.length && ctx.config.name) {
      const old = { name: ctx.config.name, lines: ctx.config.lines || ['欢迎 {name} 来到房间!', '大家鼓掌欢迎~'], loops: Number(ctx.config.loops) || 2, eachMs: Number(ctx.config.eachMs) || 6000, enabled: true };
      ctx.config.friends = [old];
      return [old];
    }
    return f;
  }
  function cleanName(pname) {
    return String(pname || '')
      .replace(/\(\s*usr_[a-z0-9-]+\s*\)|\busr_[a-z0-9-]+\b/gi, '')
      .replace(/\(\s*\)/g, '')
      .trim();
  }
  function findFriend(displayName, raw) {
    const target = String(displayName || raw || '').trim().toLowerCase();
    for (const fr of friends()) {
      if (!fr || fr.enabled === false) continue;
      const n = String(fr.name || '').trim();
      if (!n) continue;
      if (target === n.toLowerCase()) return fr;
    }
    return null;
  }

  // 一个连进批次: 从第一位好友进房开始, 到队列播完(或 cutoff 截止)结束。
  // queue 里的 entry: { name, lines, eachMs, loops }。播放时实时读取 batch.burst,
  // 所以第一句已发出后第二位才进房, 后续句子/轮数也能立即切换为连进节奏。
  let batch = null;
  let queue = [];
  let playing = false;
  let epoch = 0; // dispose 时递增, 使正在 await 的旧播放循环安静退出

  function startBatch(nowMs) {
    batch = { startedAt: nowMs, lastJoinAt: nowMs, count: 0, burst: false, deadlineAt: 0 };
    return batch;
  }
  function cutoffReached(b) {
    return !!(b && b.deadlineAt && now() >= b.deadlineAt);
  }
  function entrySince(meta, sinceRoomSec) {
    return (meta && meta.sinceRoomSec != null) ? ('(进房后 ' + meta.sinceRoomSec + 's)') : '';
  }

  function onJoin(pname, meta) {
    // 进房快照: 玩家进入房间时, VRChat 会把房间里已存在的玩家补写一遍 OnPlayerJoined;
    // 这些"已在场"的好友不触发欢迎, 只有玩家进房之后真正进入的好友才触发。
    if (meta && meta.alreadyInWorld) {
      ctx.logger.info('[friend-welcome] 跳过进房快照: ' + cleanName(pname) + (meta.sinceRoomSec != null ? ('(进房后 ' + meta.sinceRoomSec + 's)') : ''));
      return;
    }
    // 只使用显示名, 不发送/不显示任何 UID 形态(usr_xxx)
    const displayName = cleanName(pname);
    if (!displayName) return;
    const fr = findFriend(displayName, pname);
    if (!fr) return;
    const lines = (Array.isArray(fr.lines) ? fr.lines : []).map(function (l) { return String(l).split('{name}').join(displayName); }).filter(function (l) { return String(l).length > 0; });
    if (!lines.length) return;
    const eachMs = Math.max(2000, Number(fr.eachMs) || 6000);
    const loops = Math.max(1, Math.min(10, Number(fr.loops) || 2));
    const nowMs = now();
    const o = readBurstConfig();
    // 上一批已经到截止时间但播放循环还没醒来: 立即翻篇, 让新进房好友成为新批第一位。
    if (batch && cutoffReached(batch)) {
      epoch++;
      queue = [];
      batch = null;
      playing = false;
    }
    if (!batch) startBatch(nowMs);
    const wasBurst = batch.burst;
    // “短时间多个好友同时进入”: 与上一位匹配好友的进房间隔在窗口内 -> 连进加速。
    if (batch.count > 0 && nowMs - batch.lastJoinAt <= o.burstWindowMs) batch.burst = true;
    batch.lastJoinAt = nowMs;
    batch.count++;
    if (batch.count >= 2 && o.burstMode === 'cutoff' && !batch.deadlineAt) batch.deadlineAt = batch.startedAt + o.cutoffMs;
    const ahead = queue.length + (playing ? 1 : 0);
    queue.push({ name: displayName, lines: lines, eachMs: eachMs, loops: loops });
    ctx.logger.info('[friend-welcome] 欢迎 ' + displayName + entrySince(meta) + (ahead > 0 ? ('；已排队，前面 ' + ahead + ' 位') : '') + (batch.burst ? ' [连进]' : ''));
    if (!wasBurst && batch.burst) {
      ctx.logger.info('[friend-welcome] 短时间多人进房(' + batch.count + ' 人)，切换连进模式: 每片 ' + o.burstEachMs + 'ms、每轮 ' + o.burstLoops + ' 次、好友间停顿 ' + o.burstGapMs + 'ms' + (o.burstMode === 'cutoff' ? '、截止 ' + o.cutoffMs + 'ms' : ''));
    }
    if (!playing) {
      playing = true;
      runQueue();
    }
  }

  async function runQueue() {
    const myEpoch = epoch;
    try {
      while (queue.length) {
        if (myEpoch !== epoch) return;
        const o = readBurstConfig();
        const b = batch;
        if (!b) break;
        if (cutoffReached(b)) {
          ctx.logger.info('[friend-welcome] 多人连进到达截止时间(' + Math.round(o.cutoffMs / 1000) + 's)，终止剩余 ' + queue.length + ' 位欢迎');
          queue.length = 0;
          break;
        }
        const entry = queue.shift();
        await playEntry(entry, b, o, myEpoch);
        if (myEpoch !== epoch) return;
        if (queue.length && b.burst && o.burstGapMs > 0) await sleepFor(o.burstGapMs, b, myEpoch);
      }
    } catch (e) {
      ctx.logger.warn('[friend-welcome] 播放异常: ' + ((e && e.message) || e));
      queue.length = 0;
    } finally {
      if (myEpoch === epoch) {
        playing = false;
        batch = null;
        queue.length = 0;
      }
    }
  }

  // 播放一位好友: 连进模式实时读取 batch.burst(可能在播放第一句时才因第二位进房而变 true)。
  // 连进时轮数取 burstLoops, 每片秒数取 burstEachMs; 单人/非连进时保持该好友自己的 loops/eachMs。
  async function playEntry(entry, b, o, myEpoch) {
    const lines = entry.lines;
    for (let l = 0; ; l++) {
      if (myEpoch !== epoch) return;
      const loopsNow = b.burst ? o.burstLoops : entry.loops;
      if (l >= loopsNow) break;
      if (b.deadlineAt && now() >= b.deadlineAt) return;
      for (let i = 0; i < lines.length; i++) {
        if (myEpoch !== epoch) return;
        if (b.deadlineAt && now() >= b.deadlineAt) return;
        const per = b.burst ? o.burstEachMs : entry.eachMs;
        ctx.chatbox.send(lines[i], { priority: PRIORITY, ttlMs: per + 2000, force: true });
        await sleepFor(per, b, myEpoch);
        if (myEpoch !== epoch) return;
      }
    }
  }
  // 睡眠到 min(ms, cutoff 剩余时间), 让“到点终止”不必等完整的一整个每片秒数。
  async function sleepFor(ms, b, myEpoch) {
    if (myEpoch !== epoch) return;
    let wait = Math.max(0, Number(ms) || 0);
    if (b && b.deadlineAt) {
      const left = b.deadlineAt - now();
      if (left <= 0) return;
      if (wait > left) wait = left;
    }
    if (wait > 0) await sleep(wait);
  }

  // ---------- 名单管理(原逻辑保留) ----------
  // 统一入口: 标准化 + 按显示名去重(大小写不敏感, 保留第一条)
  function normalizeRows(rows) {
    let start = 0;
    // 表头识别: 导出文件用的是当前界面语言的表头(zh-CN "显示名" / zh-TW "顯示名" / en "Display name"),
    // 旧逻辑只认 "显示" -> 繁中/英文导出再导入时表头会被当成一位好友, 并多出一条假数据。
    if (rows && rows[0]) {
      const head = rows[0].map(function (c) { return String(c == null ? '' : c).trim(); }).join('|');
      if (/显示名|顯示名|display\s*name|好友|歡迎語|欢迎语|greeting|轮巡|輪巡|loops|启用|啟用/i.test(head)) start = 1;
    }
    const out = [];
    const seen = new Set();
    let deduped = 0;
    for (let i = start; i < rows.length; i++) {
      const r = rows[i] || [];
      const name = String(r[0] || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) { deduped++; continue; }
      seen.add(key);
      const en = String(r[4] === undefined || r[4] === null ? '' : r[4]).toLowerCase();
      out.push({
        name: name,
        lines: String(r[1] || '欢迎 {name} 来到房间!').split('|').map(function (s) { return s.trim(); }).filter(Boolean),
        loops: Math.min(10, Math.max(1, Number(r[2]) || 2)),
        eachMs: Math.min(120000, Math.max(2000, (Number(r[3]) || 6) * 1000)),
        enabled: !(en === '否' || en === 'no' || en === 'false' || en === '0')
      });
    }
    return { out: out, deduped: deduped };
  }
  function importRows(rows) {
    const n = normalizeRows(rows);
    ctx.config.friends = n.out;
    return { ok: true, count: n.out.length, deduped: n.deduped };
  }
  function getRows() {
    return (ctx.config.friends || []).map(function (f) {
      return { name: f.name, lines: (f.lines || []).join('|'), loops: f.loops || 2, eachSec: Math.round((f.eachMs || 6000) / 1000), enabled: f.enabled !== false };
    });
  }
  function saveRows(input) {
    if (input && typeof input === 'object' && !Array.isArray(input) && Array.isArray(input.rows)) input = input.rows;
    const n = normalizeRows(input);
    ctx.config.friends = n.out;
    return { ok: true, count: n.out.length, deduped: n.deduped };
  }
  function getWelcomeStatus() {
    return {
      active: playing,
      queue: queue.map(function (q) { return q.name; }),
      batch: batch ? { burst: !!batch.burst, count: batch.count, deadlineAt: batch.deadlineAt || 0, startedAt: batch.startedAt } : null,
      config: readBurstConfig()
    };
  }

  function apply() {
    ctx.resource && ctx.resource('exclusive', 'chatbox-timeline');
    ctx.events.on('player.joined', onJoin);
  }
  function dispose() {
    epoch++;
    queue = [];
    batch = null;
    playing = false;
    ctx.events.off('player.joined', onJoin);
  }
  return {
    apply: apply,
    dispose: dispose,
    importRows: importRows,
    api: {
      getRows: getRows,
      saveRows: saveRows,
      getBurstConfig: function () { return Object.assign({ ok: true }, readBurstConfig()); },
      saveBurstConfig: saveBurstConfig,
      getWelcomeStatus: getWelcomeStatus
    },
    panel: {
      title: '好友欢迎设置',
      html: function () {
        return '<div class="sub">名单管理: 可直接在表格里编辑, 也可整表导入/导出 Excel。保存时自动按显示名去重(重复的保留第一条)。</div>' +
          '<div class="row" style="margin-top:8px">' +
          '<button class="small" onclick="fwAddRow()">添加一行</button>' +
          '<button class="small" onclick="fwSaveRows()">保存全部</button>' +
          '<button class="small" style="background:#55606e" onclick="fwExportXlsx()">下载当前名单</button>' +
          '<button class="small" style="background:#55606e" onclick="window.open(\'/api/plugins/asset?id=friend-welcome&file=好友名单模板.xlsx\', \'_blank\')">下载 Excel 模板</button>' +
          '<button class="small" style="background:#55606e" onclick="plgPickXlsx()">从 Excel 导入</button>' +
          '</div>' +
          '<table style="margin-top:8px"><thead><tr><th>显示名</th><th>欢迎语(多条用 | 分隔)</th><th>轮巡</th><th>每片秒</th><th>启用</th><th></th></tr></thead><tbody id="fwRowsTb"></tbody></table>' +
          '<div class="sub" id="fwMsg" style="margin-top:8px;color:#3ddc84"></div>' +
          '<input id="fwFile" type="file" accept=".xlsx" style="display:none" onchange="plgImportXlsx(this.files[0])">';
      }
    }
  };
};
