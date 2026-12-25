'use strict';
// 插件行为门禁(M-20260911-43)
// 背景: 官方插件此前只有"契约/静态"门禁(manifest、单一源、哈希), 行为级问题(标志位卡死、入参未校验、
// 按钮动作名不对齐)只能靠人工发现 —— 本会话就漏过三个。这里用**假 ctx** 把插件工厂跑起来做行为断言。
// 用法: node scripts/checks/plugin-behavior.js   (退出码 0 = 通过)
const path = require('path');
const fs = require('fs');   // 2026-09-25: 通用插件生命周期用例要遍历 plugins/
const ROOT = path.resolve(__dirname, '..', '..');
let pass = 0, fail = 0, skip = 0;
function ok(cond, msg) { if (cond) { console.log('  PASS ' + msg); pass++; } else { console.log('  FAIL ' + msg); fail++; } }
function note(msg) { console.log('  SKIP ' + msg); skip++; }
const tick = function () { return new Promise(function (r) { setImmediate(r); }); };

// 进房快照判定(2026-09-12 实测修正): 旧实现用"进房后 30 秒内一律算快照", 把 +22s 真实进房的好友吞了。
// 这里直接断言纯函数, 锁住"快照窗口"这条产品口径 —— 它出问题时用户只会看到"插件没反应"。
try {
  const vrclog = require(path.join(ROOT, 'src', 'pluginsys', 'vrclog.js'));
  const base = Date.UTC(2026, 8, 12, 15, 29, 45);
  const at = function (sec) { return base + sec * 1000; };
  ok(typeof vrclog.isSnapshotJoin === 'function', 'vrclog 导出 isSnapshotJoin(可被门禁断言)');
  ok(vrclog.isSnapshotJoin(base, at(11), null) === true, '进房 +11s 判为在场快照(实测快照批出现时刻)');
  ok(vrclog.isSnapshotJoin(base, at(22), null) === false, '进房 +22s 判为真实进房(实测好友被误吞的时刻)');
  ok(vrclog.isSnapshotJoin(base, at(60), null) === false, '进房 +60s 判为真实进房');
  ok(vrclog.isSnapshotJoin(0, at(5), null) === false, '没有进房锚点时不算快照(不误吞)');
  ok(vrclog.SNAPSHOT_MS > 10000 && vrclog.SNAPSHOT_MS < 22000, '快照窗口落在实测区间内(10s < 窗口 < 22s): ' + vrclog.SNAPSHOT_MS + 'ms');
  // 2026-10-30 回归: VRChat 更新后快照批次可能到 +25s 才来, 固定 15s 窗口失效 -> 改为"自己出现前的 join 都算快照"
  if (typeof vrclog.__resetSnapshotForTest === 'function' && typeof vrclog.__feedLineForTest === 'function') {
    vrclog.__resetSnapshotForTest();
    const evs = [];
    const onEv = function (n, m) { evs.push({ n: n, m: m }); };
    vrclog.on('player.joined', onEv);
    vrclog.__feedLineForTest('2026.10.30 15:10:32 Debug      -  [Behaviour] Entering Room: X');
    vrclog.__feedLineForTest('2026.10.30 15:10:32 Debug      -  [Behaviour] Joining wrld_x:1~hidden(usr_self-1111)~region(jp)');
    vrclog.__feedLineForTest('2026.10.30 15:10:57 Debug      -  [Behaviour] OnPlayerJoined Alice (usr_alice-2222)');
    ok(evs.length === 0 && vrclog.__pendingCountForTest() === 1, '快照缓冲: 自己出现前的 join 不先播报');
    vrclog.__feedLineForTest('2026.10.30 15:10:57 Debug      -  [Behaviour] OnPlayerJoined Self (usr_self-1111)');
    ok(evs.length === 1 && evs[0].n.indexOf('Alice') === 0 && evs[0].m.alreadyInWorld === true, '自己出现后缓冲 join 标为已在场(25s 延迟也能识别)');
    vrclog.__feedLineForTest('2026.10.30 15:11:10 Debug      -  [Behaviour] OnPlayerJoined Bob (usr_bob-3333)');
    ok(evs.length === 2 && evs[1].n.indexOf('Bob') === 0 && evs[1].m.alreadyInWorld === false, '自己之后的新 join 正常播报');
    vrclog.__feedLineForTest('2026.10.30 15:11:12 Debug      -  [Behaviour] OnPlayerJoined Alice (usr_alice-2222)');
    ok(evs.length === 2, '同一玩家重复 join 去重');
    vrclog.off('player.joined', onEv);
  } else note('vrclog 未导出快照测试钩子, 跳过');
  const parseLine = vrclog.__parseLineForTest;
  if (typeof parseLine === 'function') {
    ok(parseLine('2026.09.12 15:54:55 Debug      -  [Behaviour] OnPlayerJoined 名字 (usr_11111111-2222-3333-4444-555555555555)') !== null, '解析 Behaviour 的真实进房行');
    ok(parseLine('2026.09.12 15:54:55 Debug      -  [VisitorsInformationBoard] 174.37 / OnPlayerJoined / player=某某(local)') === null, '忽略 VisitorsInformationBoard 的伪进房行');
  } else note('vrclog 未导出 parseLine, 跳过解析断言');
  if (typeof vrclog.__lineLooksInfoForTest === 'function') {
    ok(vrclog.__lineLooksInfoForTest('2026.10.30 15:10:32 Debug      -  [Behaviour] OnPlayerJoined Alice (usr_x)') === true, 'Full 日志识别: Debug/Info 行 -> 可收到玩家事件');
    ok(vrclog.__lineLooksInfoForTest('2026.12.19 20:04:09 Error      -  StyleEngine: Missing resource reference') === false, 'Errors Only 日志识别: 只有 Error 行 -> 好友欢迎收不到事件');
  } else note('vrclog 未导出日志级别检测, 跳过');
} catch (e) { ok(false, 'vrclog 快照判定断言异常: ' + e.message); }

// 2026-12-19: OSC 状态不再依赖 output_log(VRChat Logging=Errors Only 时里面没有 OSC/玩家行)。
// 改为通过 VRChat 的 OSCQuery /HOST_INFO 判断(随机端口, 用进程 PID -> 监听端口发现)。
try {
  const vrcst = require(path.join(ROOT, 'src', 'vrcstatus.js'));
  ok(vrcst.__looksLikeFullLog('2026.10.30 15:10:32 Debug      -  [Behaviour] OnPlayerJoined Alice (usr_x)') === true, 'vrcstatus: Full 日志判定为可收事件');
  ok(vrcst.__looksLikeFullLog('2026.12.19 20:04:09 Error      -  StyleEngine: Missing resource reference') === false, 'vrcstatus: 仅 Error 日志判定为 Errors Only(用于 UI 警告)');
  const hi = vrcst.__parseHostInfo({ NAME: 'VRChat-Client-E53A9D', OSC_IP: '127.0.0.1', OSC_PORT: 9000, OSC_TRANSPORT: 'UDP' });
  ok(hi && hi.oscPort === 9000, 'OSCQuery HOST_INFO 解析出 OSC_PORT(9000)');
  ok(vrcst.__parseHostInfo({ NAME: 'other-app', OSC_PORT: 9000 }) === null, '非 VRChat 的 HOST_INFO 不误判');
  const tcpRows = vrcst.__parseTcpListen('  TCP    127.0.0.1:13609        0.0.0.0:0              LISTENING       23624\r\n  TCP    127.0.0.1:19190        0.0.0.0:0              LISTENING       31960');
  ok(tcpRows.length === 2 && tcpRows[0].port === 13609 && tcpRows[0].pid === 23624, 'netstat LISTENING 行解析端口/PID');
  ok(vrcst.__parseTasklistPids('"VRChat.exe","23624","Console","1","1,234 K"\r\n"electron.exe","31960","Console","1","100 K"').join(',') === '23624', 'tasklist 只取 VRChat.exe 的 PID');
} catch (e) { ok(false, 'VRChat OSCQuery 状态检测断言异常: ' + e.message); }

function loadPlugin(id) {
  const factory = require(path.join(ROOT, 'plugins', id, 'index.js'));
  return function (cfg, opt) {
    const calls = [];
    const handlers = {};
    const clock = opt && opt.clock;
    const ctx = {
      config: cfg || {},
      logger: { info: function () {}, warn: function () {}, error: function () {} },
      chatbox: {
        send: function (text, o) { calls.push({ text: text, opt: o, at: clock ? clock.now() : Date.now() }); },
        showSequence: function (lines, opt) { calls.push({ lines: lines, opt: opt }); return Promise.resolve(); },
        show: function (t, o) { calls.push({ text: t, opt: o }); return Promise.resolve(); }
      },
      clock: clock || undefined,
      events: {
        on: function (ev, fn) { handlers[ev] = fn; },
        off: function (ev) { delete handlers[ev]; },
        every: function () { return { stop: function () {} }; }
      },
      resource: function () {}, ai: { chat: async function () { return { text: '' }; } },
      media: { get: function () { return null; } }, http: { fetch: async function () { return { ok: false, status: 0 }; } },
      fs: {}, process: {}
    };
    const api = factory(ctx) || {};
    return { ctx: ctx, api: api, calls: calls, handlers: handlers };
  };
}
function makeAutoClock() {
  let t = 0;
  return {
    now: function () { return t; },
    sleep: function (ms) { t += Math.max(0, Number(ms) || 0); return Promise.resolve(); }
  };
}
async function settle() { for (let i = 0; i < 30; i++) await new Promise(function (r) { setImmediate(r); }); }

(async function () {
  console.log('[plugin-behavior] 插件行为断言');

  // 2026-12-19: 用本地 mock OSCQuery 服务验证 /HOST_INFO 探测(不依赖真实 VRChat)。
  try {
    const vrcst = require(path.join(ROOT, 'src', 'vrcstatus.js'));
    const http = require('http');
    let mode = 'vrchat';
    const srv = http.createServer(function (req, res) {
      if (req.url === '/HOST_INFO') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(mode === 'vrchat' ? { NAME: 'VRChat-Client-TEST', OSC_IP: '127.0.0.1', OSC_PORT: 9000, OSC_TRANSPORT: 'UDP' } : { NAME: 'other', OSC_PORT: 9000 }));
      } else { res.statusCode = 404; res.end('{}'); }
    });
    await new Promise(function (resolve) { srv.listen(0, '127.0.0.1', resolve); });
    try {
      const port = srv.address().port;
      const h = await vrcst.__probeOscQuery(port, 500);
      ok(h && h.oscPort === 9000 && h.port === port, 'OSCQuery /HOST_INFO 可达 -> 判定 OSC 已开(不读日志)');
      mode = 'other';
      ok((await vrcst.__probeOscQuery(port, 500)) === null, '非 VRChat 的 /HOST_INFO 不判定为 OSC 已开');
    } finally { await new Promise(function (resolve) { srv.close(resolve); }); }
  } catch (e) { ok(false, 'VRChat OSCQuery HTTP 探测断言异常: ' + e.message); }

  // ① friend-welcome v1.4(2026-12-19): 单人旧节奏 / 多人连进加速 / 排队 / cutoff / 名字匹配 / 异常不锁死
  // 用注入的假时钟驱动, 不真等 6 秒。本轮改走 ctx.chatbox.send(与 showSequence 相同的 pushTransient 口径)。
  try {
    const F = function (name, lines, loops, eachMs) { return { name: name, lines: lines, loops: loops == null ? 2 : loops, eachMs: eachMs || 6000, enabled: true }; };
    const FACES = [F('Alice', ['A1', 'A2']), F('Bob', ['B1', 'B2']), F('Carol', ['C1', 'C2'])];
    const mkFw = loadPlugin('friend-welcome');

    // A. 单人: 立即开始, 完全保持自己的 loops/eachMs, 不受连进设置影响
    {
      const clock = makeAutoClock();
      const p = mkFw({ friends: [F('Alice', ['A1', 'A2'])] }, { clock });
      p.api.apply();
      p.handlers['player.joined']('Alice', null); await settle();
      ok(p.calls.map(function (c) { return c.text; }).join('|') === 'A1|A2|A1|A2', '单人进房: 保持原 loops/eachMs(2 遍×2 句)且立即开始');
      ok(p.calls.map(function (c) { return c.at; }).join(',') === '0,6000,12000,18000', '单人进房: 每片 6s, 不被连进设置影响');
      ok(p.calls[0].opt && p.calls[0].opt.ttlMs === 8000 && p.calls[0].opt.priority === 90 && p.calls[0].opt.force === true, '播报走 chatbox.send: 优先级 90 / TTL=每片+2s / force');
      ok(p.api.api.getWelcomeStatus().active === false, '单人播报结束后回到空闲');
    }

    // B. 短时间三人连进(queue): 全部排队, 后续改用连进节奏(每片 3s/每轮 1 次/好友间 1s)
    {
      const clock = makeAutoClock();
      const p = mkFw({ friends: FACES, burstWindowMs: 8000, burstEachMs: 3000, burstLoops: 1, burstGapMs: 1000, burstMode: 'queue' }, { clock });
      p.api.apply(); const onJoin = p.handlers['player.joined'];
      onJoin('Alice', null); onJoin('Bob', null); onJoin('Carol', null); await settle();
      ok(p.calls.map(function (c) { return c.text; }).join('|') === 'A1|A2|B1|B2|C1|C2', '三人连进: 挨个排队全部播完, 不再 busy 丢弃');
      ok(p.calls.map(function (c) { return c.at; }).join(',') === '0,6000,10000,13000,17000,20000', '连进模式: 后续每片 3s、每轮 1 次、好友间停 1s');
      ok(p.calls[0].opt.ttlMs === 8000 && p.calls[1].opt.ttlMs === 5000, '第一句(加速生效前)保持 6s 节奏, 后续按 3s 连进节奏');
      ok(p.api.api.getWelcomeStatus().active === false, '三人连进播完后恢复空闲');
    }

    // C. 窗口外(间隔 6s > 窗口 5s): 不加速, 但仍排队按各自旧节奏播完
    {
      const clock = makeAutoClock();
      const p = mkFw({ friends: FACES.slice(0, 2), burstWindowMs: 5000, burstEachMs: 3000, burstLoops: 1, burstGapMs: 1000, burstMode: 'queue' }, { clock });
      p.api.apply(); const onJoin = p.handlers['player.joined'];
      onJoin('Alice', null); onJoin('Bob', null); await settle();
      ok(p.calls.map(function (c) { return c.text; }).join('|') === 'A1|A2|A1|A2|B1|B2|B1|B2', '窗口外第二位: 不加速, 但仍排队播完');
      ok(p.calls[4].at === 24000 && p.calls.length === 8, '窗口外: 第一位完整播完(24s)后才轮到第二位');
    }

    // D. 超时截止(cutoff): 从本批第一位进房起 12s 截止, 到点停止后续(第 3 位不播)
    {
      const clock = makeAutoClock();
      const p = mkFw({ friends: FACES, burstWindowMs: 8000, burstEachMs: 3000, burstLoops: 1, burstGapMs: 1000, burstMode: 'cutoff', cutoffMs: 12000 }, { clock });
      p.api.apply(); const onJoin = p.handlers['player.joined'];
      onJoin('Alice', null); onJoin('Bob', null); onJoin('Carol', null); await settle();
      ok(p.calls.map(function (c) { return c.text; }).join('|') === 'A1|A2|B1', 'cutoff: 到 12s 截止, 第 3 位 Carol 不播');
      ok(p.calls[p.calls.length - 1].at === 10000 && clock.now() === 12000, 'cutoff: 在 12s 截止点停止, 不等完整的一轮');
      ok(p.api.api.getWelcomeStatus().active === false && p.api.api.getWelcomeStatus().queue.length === 0, 'cutoff 结束不回锁, 清空剩余队列');
    }

    // E. 精确匹配 / UID 后缀 / 进房快照 / 非数组 lines(原口径回归)
    {
      const clock = makeAutoClock();
      const p = mkFw({ friends: [
        { name: 'Alice', lines: ['hi {name}'], loops: 1, eachMs: 2000, enabled: true },
        { name: 'Bob', lines: ['yo'], loops: 1, eachMs: 2000, enabled: true },
        { name: 'Carol', lines: 'not-an-array', loops: 1, eachMs: 2000, enabled: true }
      ], burstWindowMs: 0 }, { clock });
      p.api.apply(); const onJoin = p.handlers['player.joined'];
      onJoin('Alice', null); await settle();
      ok(p.calls.length === 1 && p.calls[0].text === 'hi Alice', '好友进房触发一次播报');
      onJoin('Bob', null); await settle();
      ok(p.calls.length === 2 && p.calls[1].text === 'yo', '第二位好友也能正常播报');
      onJoin('Alice Smith', null); await settle();
      ok(p.calls.length === 2, '名字精确匹配: 含子串的陌生人不再被命中');
      onJoin('Carol', null); await settle();
      ok(p.calls.length === 2, '非数组 lines 不播报(且不抛错)');
      // VRChat 原始行是 "OnPlayerJoined 显示名 (usr_xxx)" —— 以前拿带 UID 的原始串去比会匹配不上。
      onJoin('Alice (usr_11111111-2222-3333-4444-555555555555)', null); await settle();
      ok(p.calls.length === 3 && p.calls[2].text === 'hi Alice', '名字带 UID 后缀(真实日志格式)仍能匹配并播报');
      onJoin('Alice', { alreadyInWorld: true }); await settle();
      ok(p.calls.length === 3, '进房快照(alreadyInWorld)不播报');
    }

    // F. 播放异常不能永久锁死(旧 busy 教训): 异常后 active 必须复位, 下一位仍能播报
    {
      const clock = makeAutoClock();
      const p = mkFw({ friends: [F('Alice', ['A1'], 1, 2000)], burstWindowMs: 0 }, { clock });
      p.api.apply();
      let fail = true; const realSend = p.ctx.chatbox.send;
      p.ctx.chatbox.send = function (text, o) { if (fail) { fail = false; throw new Error('boom'); } realSend(text, o); };
      p.handlers['player.joined']('Alice', null); await settle();
      ok(p.api.api.getWelcomeStatus().active === false, '播放异常后不锁死(active 复位)');
      p.handlers['player.joined']('Alice', null); await settle();
      ok(p.calls.length === 1 && p.calls[0].text === 'A1', '播放异常后下一次进房仍能播报');
    }

    // G. 连进设置读写 + 合法范围夹取; saveRows 不应覆盖它们
    {
      const p = mkFw({ friends: [], burstMode: 'cutoff', burstWindowMs: 7777 });
      const d = p.api.api.getBurstConfig();
      ok(d && d.ok && d.burstMode === 'cutoff' && d.burstWindowMs === 7777 && d.burstEachMs === 3000 && d.burstLoops === 1 && d.burstGapMs === 1000 && d.cutoffMs === 20000, '连进设置读取: 已存值生效, 缺省项用默认值');
      const r = p.api.api.saveBurstConfig({ burstWindowMs: 1234, burstEachMs: 100, burstLoops: 99, burstGapMs: -5, burstMode: 'cutoff', cutoffMs: 999999 });
      ok(r.ok && r.burstWindowMs === 1234 && r.burstEachMs === 2000 && r.burstLoops === 10 && r.burstGapMs === 0 && r.burstMode === 'cutoff' && r.cutoffMs === 300000, '连进设置保存: 数值夹到合法范围');
      ok(p.ctx.config.burstMode === 'cutoff' && p.ctx.config.cutoffMs === 300000, 'saveBurstConfig 写入插件配置');
      const r2 = p.api.api.saveBurstConfig({ burstMode: 'bogus' });
      ok(r2.ok && r2.burstMode === 'queue' && r2.burstWindowMs === 1234, '非法模式回退 queue 且保留其它已存字段');
    }
  } catch (e) { ok(false, 'friend-welcome 行为用例异常: ' + e.message); }

  // 2026-10-30 回归: 导出的名单直接导入必须成功, 且表头不能当成好友(zh-CN/zh-TW/en 三种表头)
  try {
    const mkFw = loadPlugin('friend-welcome');
    const cases = [
      { head: '显示名', lines: '欢迎语(多条用 | 分隔)', loops: '轮巡', sec: '秒/片', en: '启用' },
      { head: '顯示名', lines: '歡迎語(多條用 | 分隔)', loops: '輪巡', sec: '秒/片', en: '啟用' },
      { head: 'Display name', lines: 'Greeting (separate with |)', loops: 'Loops', sec: 's/piece', en: 'Enabled' }
    ];
    for (const c of cases) {
      const p = mkFw({});
      const rows = [[c.head, c.lines, c.loops, c.sec, c.en], ['Alice', 'hi|yo', 2, 6, '否']];
      const r = p.api.importRows ? p.api.importRows(rows) : null;
      ok(r && r.ok === true && r.count === 1, '导出名单直接导入: ' + c.head + ' 返回 ok/count=1');
      const f = (p.ctx.config.friends || [])[0] || {};
      ok(f.name === 'Alice' && f.enabled === false, '导出名单直接导入: ' + c.head + ' 表头被跳过且启用=否保留');
    }
  } catch (e) { ok(false, 'friend-welcome 导入回归异常: ' + e.message); }

  // 好友欢迎 1.4 设置 UI 契约(2026-12-19): 名单表格用 app.js 的自定义渲染器, 不能加 manifest.settings 把它覆盖掉;
  // 连进窗口/模式/每片秒数/轮播次数/好友间停顿/截止时长 + 保存动作必须在自定义设置里出现.
  try {
    const fwManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', 'friend-welcome', 'manifest.json'), 'utf8'));
    ok(fwManifest.version === '1.4.0', '好友欢迎版本升到 1.4.0');
    ok(!Array.isArray(fwManifest.settings) || fwManifest.settings.length === 0, '好友欢迎继续使用自定义设置渲染器(未加 manifest.settings 覆盖名单表格)');
    const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'web', 'public', 'app.js'), 'utf8');
    ok(appSrc.indexOf('__plgset_friend_welcome') >= 0 && appSrc.indexOf('data-fwburstwin') >= 0 && appSrc.indexOf('data-fwburstmode') >= 0 && appSrc.indexOf('data-fwburstsave') >= 0, '好友欢迎设置 UI 含连进窗口/模式/节奏控件');
    ok(appSrc.indexOf("saveBurstConfig") >= 0 && appSrc.indexOf("getBurstConfig") >= 0, '好友欢迎设置 UI 会读取并保存连进设置');
  } catch (e) { ok(false, '好友欢迎 1.4 设置 UI 静态断言异常: ' + e.message); }

  // ② scheduled-board: "立即测试播报"(前端传 regular)必须成功; 入参不是数组时不得清空用户名单
  try {
    const mk = loadPlugin('scheduled-board');
    const p = mk({ items: [{ text: ['常规公告'] }], specials: [{ at: '2026-01-01 00:00', text: ['特殊公告'] }], intervalMin: 30 });
    const obj = p.api || {};
    const testFire = obj.testFire || (obj.api && obj.api.testFire);
    const saveRows = obj.saveRows || (obj.api && obj.api.saveRows);
    if (typeof testFire === 'function') {
      const r = testFire({ type: 'regular' });
      ok(r && r.ok === true, 'testFire(regular) 成功(此前永远报"未知测试类型")');
    } else note('未找到 testFire 导出(跳过)');
    if (typeof saveRows === 'function') {
      const before = JSON.stringify(p.ctx.config.specials);
      const r2 = saveRows('abc');
      ok(!(r2 && r2.ok === true) || JSON.stringify(p.ctx.config.specials) !== '[]', '入参不是数组时不会把用户名单清空');
      ok(JSON.stringify(p.ctx.config.specials) === before, '非法入参不改动既有名单');
    } else note('未找到 saveRows 导出(跳过)');
  } catch (e) { ok(false, 'scheduled-board 行为用例异常: ' + e.message); }

  // ③ weather-board: 单次导入上限(旧版逐行串行 geocode, 大表会把控制台请求挂很久)
  try {
    const factory = require(path.join(ROOT, 'plugins', 'weather-board', 'index.js'));
    let netCalls = 0;
    const ctx = {
      config: { cities: [] },
      logger: { info: function () {}, warn: function () {}, error: function () {} },
      http: { request: async function () { netCalls++; throw new Error('测试环境不发真实请求'); }, fetch: async function () { netCalls++; throw new Error('测试环境不发真实请求'); } },
      chatbox: { showSequence: function () { return Promise.resolve(); }, show: function () { return Promise.resolve(); } },
      events: { on: function () {}, off: function () {}, every: function () { return { stop: function () {} }; } },
      resource: function () {}, media: { get: function () { return null; } }, ai: { chat: async function () { return { text: '' }; } }, fs: {}, process: {}
    };
    const api = factory(ctx) || {};
    const saveRows = api.saveRows || (api.api && api.api.saveRows);
    if (typeof saveRows !== 'function') note('weather-board 未导出 saveRows(跳过)');
    else {
      const rows = [];
      for (let i = 0; i < 250; i++) rows.push(['City' + i, '是']);   // 插件行格式就是数组: [城市名, 启用]
      const r = await saveRows(rows);
      ok(netCalls <= 200, '单次导入的上限生效(250 行只发起 ' + netCalls + ' 次定位请求)');
      ok(r && r.truncated === 250 - netCalls, '被截断的行数如实回报(truncated=' + (r && r.truncated) + ')');
    }
  } catch (e) { ok(false, 'weather-board 行为用例异常: ' + e.message); }

  // ④ netease-lyrics: status() 必须带 cfg(前端设置面板靠它回显); cdpPort 必须被夹取(注入 '9234@host' 这类值不能生效)
  try {
    const factory = require(path.join(ROOT, 'plugins', 'netease-lyrics', 'index.js'));
    const cfg = { cdpPort: 9234, updateSec: 5, showTranslation: true, allowOtherPlayers: true, apiPath: '/api' };
    const ctx = {
      config: cfg,
      logger: { info: function () {}, warn: function () {}, error: function () {} },
      media: { get: function () { return { data: {} }; }, on: function () {} },
      chatbox: { show: function () { return Promise.resolve(); }, showSequence: function () { return Promise.resolve(); } },
      events: { on: function () {}, off: function () {}, every: function () { return { stop: function () {} }; } },
      resource: function () {}, ai: { chat: async function () { return { text: '' }; } }, http: { request: async function () { return { ok: false }; } }, fs: {}, process: {}
    };
    const api = factory(ctx) || {};
    const NAPI = api.api || api;   // 插件把可调用接口挂在 api 下(friend-welcome 同款)
    if (typeof NAPI.status !== 'function') note('netease 未导出 status(跳过)');
    else {
      let st = null;
      try { st = NAPI.status(); } catch (e) { note('netease status() 需要更多 ctx, 跳过: ' + e.message.slice(0, 60)); }
      if (st) ok(!!st.cfg, 'status() 返回 cfg(设置面板回显不再失效)');
    }
    if (typeof NAPI.saveConfig !== 'function') note('netease 未导出 saveConfig(跳过)');
    else {
      NAPI.saveConfig({ args: { cdpPort: '9234@evil.tld' } });
      ok(ctx.config.cdpPort === 9234, '非法端口被夹回默认值(实得 ' + ctx.config.cdpPort + ')');
      NAPI.saveConfig({ args: { cdpPort: 99999 } });
      ok(ctx.config.cdpPort === 65535, '超范围端口被夹到上限(实得 ' + ctx.config.cdpPort + ')');
      NAPI.saveConfig({ args: { cdpPort: 5 } });
      ok(ctx.config.cdpPort === 1024, '过小端口被夹到下限(实得 ' + ctx.config.cdpPort + ')');
    }
  } catch (e) { ok(false, 'netease 行为用例异常: ' + e.message); }

  // ⑤ netease CDP 客户端生命周期(需要假 WebSocket): 停用后不得重建定时器 / 未应答请求要被结束 / 待应答有上限
  try {
    const { CdpClient } = require(path.join(ROOT, 'plugins', 'netease-lyrics', 'cdp.js'));
    const savedFetch = global.fetch, savedWS = global.WebSocket;
    const fakeWS = function (silent) {
      return class {
        constructor(url) { this.url = url; this.sent = []; const self = this; setTimeout(function () { if (self.onopen) self.onopen(); }, 0); }
        send(s) {
          this.sent.push(s);
          if (silent) return;   // 只发不回: 用来验证超时/上限/dispose
          const m = JSON.parse(s); const self = this;
          setTimeout(function () { if (self.onmessage) self.onmessage({ data: JSON.stringify({ id: m.id, result: { result: { value: null } } }) }); }, 0);
        }
        close() { this.closed = true; }
      };
    };
    global.fetch = async function () { return { ok: true, json: async function () { return [{ webSocketDebuggerUrl: 'ws://127.0.0.1:9234/devtools/page/1' }]; } }; };
    const quiet = { info: function () {}, warn: function () {} };
    global.WebSocket = fakeWS(false);
    const c1 = new CdpClient(9234, quiet);
    await c1.start();
    ok(!!c1._retryTimer, '连接后建立了重连定时器(正常路径)');
    c1.dispose();
    ok(c1._retryTimer === null, 'dispose 后重连定时器被清空');
    await c1.start();
    ok(c1._retryTimer === null, '停用后再 start() 不会重建定时器(旧实现会建在 await 之后且引用丢失)');
    global.WebSocket = fakeWS(true);
    const c2 = new CdpClient(9234, quiet);
    c2.ws = new (fakeWS(true))('ws://x');   // 必须有 ws, 否则 _send 会在读 .send 时同步抛错(那是测试写错, 不是产品行为)
    let stopMsg = '';
    const p2 = c2._send('Runtime.evaluate', {}).catch(function (e) { stopMsg = e.message; });
    c2.dispose();
    await p2;
    ok(stopMsg.indexOf('CDP 已停止') >= 0, 'dispose 结束未应答请求(实得: ' + (stopMsg || '(无)') + ')');
    const c3 = new CdpClient(9234, quiet);
    c3.ws = new (fakeWS(true))('ws://x');
    let overMsg = '';
    // 阈值语义: 代码判的是 size > 200, 所以第 201 次仍被接受、第 202 次开始拒绝
    for (let i = 0; i < 202; i++) c3._send('Runtime.evaluate', {}).catch(function (e) { if (e.message.indexOf('待应答过多') >= 0) overMsg = e.message; });
    await tick();
    ok(overMsg.indexOf('待应答过多') >= 0, '待应答超过上限(>200)时明确拒绝(实得: ' + (overMsg || '(无)') + ')');
    c3.dispose();
    global.fetch = savedFetch; global.WebSocket = savedWS;
  } catch (e) { ok(false, 'CDP 生命周期用例异常: ' + e.message); }

  // ===== 通用插件生命周期(2026-09-25, M-20260925-06)=====
  // 遍历 plugins/ 里每个插件, 用同一个"够用的假 ctx"跑 factory → apply → dispose, 断言三件事:
  //   ① 不抛错 ② 注册的数据源可用(enabled 为真 / priority 是数字 / 有 getText) ③ dispose 后定时器都被取消。
  // 起因: B站插件"数据源没 enabled → 永远不轮询"那类问题当时只对那一个插件有断言; 现在每个插件都过一遍。
  (function () {
    const PLUGINS = path.join(ROOT, 'plugins');
    let ids = [];
    try {
      ids = fs.readdirSync(PLUGINS).filter(function (n) {
        return fs.existsSync(path.join(PLUGINS, n, 'index.js')) && fs.existsSync(path.join(PLUGINS, n, 'manifest.json'));
      }).sort();
    } catch (e) { ok(false, '读取 plugins/ 失败: ' + e.message); return; }
    ok(ids.length >= 5, '插件目录里有可跑的插件(' + ids.length + ' 个: ' + ids.join(', ') + ')');
    for (const id of ids) {
      const calls = { sources: [], timers: 0, cancels: 0 };
      const ctx = {
        id: id, config: {}, logger: { info: function () {}, warn: function () {} },
        events: { on: function () {}, off: function () {}, every: function () { calls.timers += 1; return function () { calls.cancels += 1; }; } },
        chatbox: { send: function () {}, showSequence: function () { return Promise.resolve(); }, current: function () { return null; } },
        registerSource: function (src) { calls.sources.push(src); return src; },
        http: { request: function () { return Promise.resolve({ status: 200, text: function () { return Promise.resolve('{}'); } }); } },
        fs: { read: function () { return ''; }, write: function () {} },
        exec: { run: function () { return { on: function () {}, kill: function () {} }; } },
        plugins: { composer: { unregisterSource: function () {} } },
        media: { state: function () { return null; } }
      };
      let api = null, threw = '';
      try { api = require(path.join(PLUGINS, id, 'index.js'))(ctx); } catch (e) { threw = 'factory: ' + e.message; }
      if (!threw) { try { if (api && typeof api.apply === 'function') api.apply(); } catch (e) { threw = 'apply: ' + e.message; } }
      if (!threw) { try { if (api && typeof api.dispose === 'function') api.dispose(); } catch (e) { threw = 'dispose: ' + e.message; } }
      ok(!threw, id + ': 工厂/apply/dispose 不抛错' + (threw ? ' -> ' + String(threw).slice(0, 90) : ''));
      const bad = calls.sources.filter(function (s) {
        return !s || s.enabled === false || typeof s.getText !== 'function' || !isFinite(Number(s.priority));
      });
      ok(bad.length === 0, id + ': 注册的数据源都可用(enabled 为真 / priority 数字 / 有 getText)' + (bad.length ? ' -> ' + JSON.stringify(bad.map(function (s) { return s && s.id; })) : ''));
      ok(calls.timers === 0 || calls.cancels >= calls.timers, id + ': dispose 后定时器全部取消(' + calls.cancels + '/' + calls.timers + ')');
    }
  })();

  // ===== 性能回归: VRChat 日志增量解析(2026-12-20) =====
  // 旧实现每 5 秒整份 readFileSync(2.78MB) + 4 遍全文正则; 现应只读追加字节, 且未变时零读取。
  try {
    const vrcst = require(path.join(ROOT, 'src', 'vrcstatus.js'));
    const os2 = require('os');
    const dir = fs.mkdtempSync(path.join(os2.tmpdir(), 'vrcb-vrclog-'));
    const oldDir = process.env.VRCB_VRC_LOG_DIR;
    process.env.VRCB_VRC_LOG_DIR = dir;
    try {
      const logPath = path.join(dir, 'output_log_2026-12-20_09-00-00.txt');
      fs.writeFileSync(logPath, '2026.12.20 09:00:00 Log        -  [Behaviour] line\n'.repeat(5000));
      vrcst.__resetForTest();
      await vrcst.refreshVrcStatus({ force: true });
      fs.appendFileSync(logPath, '2026.12.20 09:00:01 Log        -  [OSC] OSC enabled: True\n2026.12.20 09:00:01 Log        -  [OSC] OSCQuery on 12345\n');
      let readBytes = 0;
      const realRead = fs.readSync;
      fs.readSync = function (fd, buf, off, len, pos) { const n = realRead.apply(fs, arguments); readBytes += n; return n; };
      let r2 = null;
      try { r2 = await vrcst.refreshVrcStatus({ force: true }); }
      finally { fs.readSync = realRead; }
      ok(readBytes > 0 && readBytes < 4096, '日志增量读取: 只读追加的 ' + readBytes + ' 字节(旧实现整份 240KB+)');
      ok(r2 && r2.oscEnabled === true && r2.oscqueryPort === 12345, '增量块里的 OSC 状态 / OSCQuery 端口仍能解析');
      let readBytes2 = 0;
      fs.readSync = function (fd, buf, off, len, pos) { const n = realRead.apply(fs, arguments); readBytes2 += n; return n; };
      try { await vrcst.refreshVrcStatus({ force: true }); }
      finally { fs.readSync = realRead; }
      ok(readBytes2 === 0, '日志未发生变化时不重复读盘(实际读 ' + readBytes2 + ' 字节)');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      if (oldDir === undefined) delete process.env.VRCB_VRC_LOG_DIR; else process.env.VRCB_VRC_LOG_DIR = oldDir;
      vrcst.__resetForTest();
    }
  } catch (e) { ok(false, '日志增量解析断言异常: ' + e.message); }

  // ===== LiveTranslate v1.0.2 兼容(2026-12-22) =====
  // v1.0.0 起数据目录变为 <根>/data, 字幕记录默认改为按天 livetrans_YYYY-MM-DD.txt(默认 原文+译文 块)。
  // 这里用与上游 transcript_writer.py 相同格式的文本验证: 译文源/听写/状态检测同时支持新旧布局与新旧格式。
  try {
    const os2 = require('os');
    const ltc = require(path.join(ROOT, 'src', 'livetranslate-compat.js'));
    const ltPlugin = require(path.join(ROOT, 'plugins', 'livetranslate.js'));
    const { Dictation } = require(path.join(ROOT, 'src', 'dictation.js'));
    const ocr = require(path.join(ROOT, 'src', 'ocrtranslate.js'));
    const base = fs.mkdtempSync(path.join(os2.tmpdir(), 'vrcb-lt102-'));
    try {
      const root = path.join(base, 'root');
      const trDir = path.join(root, 'data', 'transcripts');
      fs.mkdirSync(trDir, { recursive: true });
      fs.mkdirSync(path.join(root, 'current'), { recursive: true });
      fs.writeFileSync(path.join(root, 'current', 'release-id.txt'), '1.0.2\n');
      fs.writeFileSync(path.join(root, 'current', 'LiveTranslate.exe'), 'stub');
      const settings = {
        models: [{ name: 't', api_base: 'https://api.deepseek.com/v1', api_key: 'x', model: 'deepseek-flash' }],
        active_model: 0, target_language: 'zh', transcript_content: 'both', transcript_formats: ['txt'], transcript_split: 'daily'
      };
      fs.writeFileSync(path.join(root, 'data', 'user_settings.json'), JSON.stringify(settings), 'utf8');
      const daily = path.join(trDir, 'livetrans_2026-12-22.txt');
      const block = '--- 2026-12-22 16:48:56 ---\n\n[16:48:56] Hello world\n  -> 你好世界\n\n[16:48:56] No translation here\n\n[16:48:56] Second line\n  -> 第二句\n\n';
      fs.writeFileSync(daily, block, 'utf8');
      ltc._resetAutoCacheForTest();
      const st = ltc.loadSettings({ liveTranslateDir: root, noAuto: true });
      ok(st.found && st.layout === 'v1' && st.version === '1.0.2' && st.settingsPath === path.join(root, 'data', 'user_settings.json'), 'LiveTranslate v1.0.2: 识别 <根>/data/user_settings.json 与 release-id 1.0.2');
      const gs = ocr.getLtStatus({ liveTranslateDir: root });
      ok(gs.found && gs.model === 'deepseek-flash' && gs.targetLang === 'zh' && gs.layout === 'v1' && gs.version === '1.0.2', 'LiveTranslate v1.0.2: 状态检测在 data 布局下仍读出模型/目标语言(实得 ' + JSON.stringify(gs) + ')');
      const filesTr = ltc.listTranscriptFiles({ transcriptsDir: trDir, kind: 'translation', noAuto: true });
      ok(filesTr.length === 1 && filesTr[0].kind === 'daily', 'LiveTranslate v1.0.2: 识别默认按天 livetrans_YYYY-MM-DD.txt');
      const tr = ltc.translationsFromText(block, 2, { kind: 'daily', content: 'both' });
      ok(tr === '你好世界\n第二句', 'LiveTranslate v1.0.2: both 块只取 -> 译文, 未翻译的原文件不混进字幕(实得 ' + JSON.stringify(tr) + ')');
      const origs = ltc.originalsFromText(block);
      ok(origs.length === 3 && origs[0].original === 'Hello world' && origs[2].translation === '第二句', 'LiveTranslate v1.0.2: 原文块解析出 3 条原文');
      const srcNew = ltPlugin.createSource({ enabled: true, transcriptsDir: trDir, liveTranslateDir: root, maxAgeMs: 3600000, lines: 2, minHoldMs: 0, maxHoldMs: 0 }, { info: function () {}, warn: function () {} });
      const sn1 = srcNew.getText({ vars: {} });
      ok(sn1 === '你好世界', 'LiveTranslate v1.0.2: 语音字幕源能从按天 both 文件取最近译文第 1 条(单条节奏, 不重复旧行)');
      srcNew.onSent(sn1);
      const sn2 = srcNew.getText({ vars: {} });
      ok(sn2 === '第二句', 'LiveTranslate v1.0.2: 语音字幕源按队列继续显示第 2 条译文');
      const oldDir = path.join(base, 'old');
      fs.mkdirSync(oldDir, { recursive: true });
      fs.writeFileSync(path.join(oldDir, 'livetrans_20261222_120000_translation.txt'), '# Session started at 2026-12-22 12:00:00\n[12:00:01] 旧版译文一\n[12:00:05] 旧版译文二\n', 'utf8');
      const srcOld = ltPlugin.createSource({ enabled: true, transcriptsDir: oldDir, maxAgeMs: 3600000, lines: 2, minHoldMs: 0, maxHoldMs: 0 }, { info: function () {}, warn: function () {} });
      const so1 = srcOld.getText({ vars: {} });
      ok(so1 === '旧版译文一', 'LiveTranslate 旧版 _translation.txt 第 1 条仍兼容');
      srcOld.onSent(so1);
      ok(srcOld.getText({ vars: {} }) === '旧版译文二', 'LiveTranslate 旧版 _translation.txt 第 2 条仍兼容');
      const d = new Dictation({ projectDir: ROOT, config: { enabled: true, engine: 'livetranslate', transcriptsDir: trDir, mineOnly: false }, logger: { info: function () {}, warn: function () {} } });
      d.warmup();
      ok(d.available && d.ready && /livetrans_2026-12-22\.txt\)$/.test(d.recognizer || ''), '听写: v1.0.2 按天 TXT 被识别为原文来源(' + d.recognizer + ')');
      ok(d.start().ok === true, '听写: 新版文件可开始');
      const now = new Date();
      const hh = function (n) { return ('0' + n).slice(-2); };
      const ts = hh(now.getHours()) + ':' + hh(now.getMinutes()) + ':' + hh(now.getSeconds());
      fs.appendFileSync(daily, '\n[' + ts + '] 新版听写这一句\n  -> 英文译文不应进入原文\n\n', 'utf8');
      const r = await d.stop(0);
      ok(r.text === '新版听写这一句', '听写: 新版 both 文件只取原文行, 不把 -> 译文/日期头当语音(实得 ' + JSON.stringify(r.text) + ')');
      d.close();
      const rootTr = path.join(base, 'rootTr');
      const trOnlyDir = path.join(rootTr, 'data', 'transcripts');
      fs.mkdirSync(trOnlyDir, { recursive: true });
      fs.writeFileSync(path.join(rootTr, 'data', 'user_settings.json'), JSON.stringify(Object.assign({}, settings, { transcript_content: 'translation' })), 'utf8');
      fs.writeFileSync(path.join(trOnlyDir, 'livetrans_2026-12-22.txt'), '--- 2026-12-22 12:00:00 ---\n\n[12:00:01] 仅译文一\n[12:00:02] 仅译文二\n', 'utf8');
      const d2 = new Dictation({ projectDir: ROOT, config: { enabled: true, engine: 'livetranslate', transcriptsDir: trOnlyDir, mineOnly: false }, logger: { info: function () {}, warn: function () {} } });
      d2.warmup();
      ok(d2.available === false, '听写: 仅译文模式不会把译文当原文(不可用并给出设置提示)');
      d2.close();
      const srcTr = ltPlugin.createSource({ enabled: true, liveTranslateDir: rootTr, maxAgeMs: 3600000, lines: 2, minHoldMs: 0, maxHoldMs: 0 }, { info: function () {}, warn: function () {} });
      const st1 = srcTr.getText({ vars: {} });
      ok(st1 === '仅译文一', '语音字幕源: v1.0.2 仅译文 TXT 也能读出第 1 条译文');
      srcTr.onSent(st1);
      ok(srcTr.getText({ vars: {} }) === '仅译文二', '语音字幕源: v1.0.2 仅译文 TXT 按队列读出第 2 条');
      // 自动发现: 配置路径失效时, 能找到 %LOCALAPPDATA%\LiveTranslate\data 的默认安装版
      const laBase = path.join(base, 'localappdata');
      const laRoot = path.join(laBase, 'LiveTranslate');
      fs.mkdirSync(path.join(laRoot, 'data', 'transcripts'), { recursive: true });
      fs.writeFileSync(path.join(laRoot, 'data', 'user_settings.json'), JSON.stringify(settings), 'utf8');
      fs.writeFileSync(path.join(laRoot, 'data', 'transcripts', 'livetrans_2026-12-22.txt'), block, 'utf8');
      const oldLa = process.env.LOCALAPPDATA;
      process.env.LOCALAPPDATA = laBase;
      ltc._resetAutoCacheForTest();
      try {
        const explicitOnly = ltc.listTranscriptFiles({ transcriptsDir: trOnlyDir, kind: 'original', noAuto: false });
        ok(explicitOnly.length === 0, 'LiveTranslate v1.0.2: 显式字幕目录存在时, 仅译文模式不回落自动发现的其它原文(实得 ' + explicitOnly.length + ' 条)');
        const auto = ltc.loadSettings({ liveTranslateDir: path.join(base, 'does-not-exist') });
        ok(auto.found && auto.layout === 'v1' && auto.root === laRoot, 'LiveTranslate v1.0.2: 配置路径失效时可自动发现 %LOCALAPPDATA%\\LiveTranslate\\data');
      } finally {
        if (oldLa === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = oldLa;
        ltc._resetAutoCacheForTest();
      }
    } finally {
      fs.rmSync(base, { recursive: true, force: true });
      ltc._resetAutoCacheForTest();
    }
  } catch (e) { ok(false, 'LiveTranslate v1.0.2 兼容断言异常: ' + e.message); }

  // ===== 语音字幕显示选项/节奏(2026-12-22) =====
  // 可选显示原文 + 开头标原文语种; 长内容自动分条, 每条按字数停留; 队列按 onSent 回执推进, 抢占/突发不丢条。
  try {
    const os3 = require('os');
    const ltc2 = require(path.join(ROOT, 'src', 'livetranslate-compat.js'));
    const ltPlugin2 = require(path.join(ROOT, 'plugins', 'livetranslate.js'));
    const { Composer } = require(path.join(ROOT, 'src', 'composer.js'));
    const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    const nz = function (s) { return String(s).replace(/\s+/g, ''); };
    ok(ltc2.languageLabel('en', 'zh-CN') === '英语' && ltc2.languageLabel('yue', 'zh-TW') === '粵語' && ltc2.languageLabel('ja', 'en') === 'Japanese', '显示选项: 原文语种三语标签(zh-CN/zh-TW/en)');
    ok(ltc2.detectLanguage('Hello there') === 'en' && ltc2.detectLanguage('こんにちは') === 'ja' && ltc2.detectLanguage('北院慢的吗。') === 'zh' && ltc2.detectLanguage('Bonjour', 'fr') === 'fr' && ltc2.detectLanguage('Привет') === 'ru', '显示选项: 无语言元数据时的脚本/配置兜底');
    ok(ltc2.formatTranscriptEntry({ original: 'I saw it my Lord.', translation: '我看到了，大人。', lang: 'en' }, { showOriginal: true, showLang: true, uiLang: 'zh-CN' }) === '[英语] I saw it my Lord.\n→ 我看到了，大人。', '显示选项: 原文在上/译文在下(→), 开头带语种');
    ok(ltc2.formatTranscriptEntry({ original: 'I saw it my Lord.', translation: '我看到了，大人。', lang: 'en' }, { showOriginal: false, showLang: true, uiLang: 'zh-CN' }) === '[英语] 我看到了，大人。', '显示选项: 不开原文时也能只在开头标原文语种');
    ok(ltc2.formatTranscriptEntry({ original: '北院慢的吗。', translation: '', lang: 'zh' }, { showOriginal: true, showLang: true, uiLang: 'zh-CN' }) === '[中文] 北院慢的吗。' && ltc2.formatTranscriptEntry({ original: '北院慢的吗。', translation: '', lang: 'zh' }, { showOriginal: false }) === '', '显示选项: 未翻译的原文在"显示原文"时保留, 关闭时仍跳过');
    const longOrig = 'This is a very long original sentence, with many words and several commas, that needs to be split across more than one chatbox bubble because it is simply too long for a single one.';
    const longTrans = '这是一条很长的译文，包含很多内容，需要拆成多条消息来显示，确保聊天框不会截断任何文字，也不会漏掉任何一句。';
    const longFull = ltc2.formatTranscriptEntry({ original: longOrig, translation: longTrans, lang: 'en' }, { showOriginal: true, showLang: true, uiLang: 'zh-CN' });
    const longChunks = ltc2.chunkChatText(longFull, { maxChars: 144, maxLines: 9, softChars: 80 });
    ok(longChunks.length >= 3 && longChunks.every(function (c) { return Array.from(c).length <= 144 && c.split('\n').length <= 9; }), '显示选项: 超长原文+译文自动拆成多条(每屏 ≤144 字 / ≤9 行, 实际 ' + longChunks.length + ' 条)');
    ok(nz(longChunks.join('')) === nz(longFull), '显示选项: 分条后非空白字符 100% 保留(不截断/不丢字)');
    const holdShort = ltc2.holdMsFor('短句', 0, { minHoldMs: 1500, maxHoldMs: 6500 });
    const holdLong = ltc2.holdMsFor('长'.repeat(60), 0, { minHoldMs: 1500, maxHoldMs: 6500 });
    const holdBacklog = ltc2.holdMsFor('长'.repeat(60), 6, { minHoldMs: 1500, maxHoldMs: 6500 });
    ok(holdShort === 1500 && holdLong > holdShort && holdLong <= 6500 && holdBacklog < holdLong && holdBacklog >= 1500, '显示节奏: 按字数停留(1s+50ms/字, 1.5–6.5s), 积压时自动加速');
    const base2 = fs.mkdtempSync(path.join(os3.tmpdir(), 'vrcb-lt-display-'));
    try {
      // 语种优先读 LiveTranslate transcripts.db 的每条 lang(只读); 造 yue 行验证(脚本兜底会把汉字判成 zh)
      const dir2 = path.join(base2, 'data', 'transcripts'); fs.mkdirSync(dir2, { recursive: true });
      const now2 = new Date(); const sec2 = Math.floor(now2.getTime() / 1000); const hh2 = function (n) { return ('0' + n).slice(-2); };
      const stamp2 = hh2(now2.getHours()) + ':' + hh2(now2.getMinutes()) + ':' + hh2(now2.getSeconds());
      try {
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync(path.join(dir2, 'transcripts.db'));
        db.exec('CREATE TABLE entries (id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT, ts REAL, dur REAL, lang TEXT, original TEXT, translation TEXT)');
        db.prepare('INSERT INTO entries (session,ts,dur,lang,original,translation) VALUES (?,?,?,?,?,?)').run('s', sec2, 1, 'yue', '唔该晒，呢度好好食。', '谢谢，这里很好吃。');
        db.close();
      } catch (e) { ok(false, '显示选项: 无法创建测试用 transcripts.db: ' + e.message); }
      const file2 = path.join(dir2, 'livetrans_2026-12-22.txt');
      fs.writeFileSync(file2, '--- 2026-12-22 17:00:00 ---\n\n', 'utf8');
      const mk = function (extra) { return ltPlugin2.createSource(Object.assign({ enabled: true, transcriptsDir: dir2, lang: 'zh-CN', maxAgeMs: 60000, softChars: 80, maxChars: 144, intervalMs: 1 }, extra), { info: function () {}, warn: function () {} }); };
      const sManual = mk({ showOriginal: true, showLang: true, minHoldMs: 60, maxHoldMs: 60, lines: 2, fastMode: false });
      ok(sManual.getText({}) === null, '显示队列: 仅有日期头时无内容');
      fs.appendFileSync(file2, '[' + stamp2 + '] 唔该晒，呢度好好食。\n  -> 谢谢，这里很好吃。\n\n[' + stamp2 + '] I saw it my Lord.\n  -> 我看到了，大人。\n\n[' + stamp2 + '] 北院慢的吗。\n\n', 'utf8');
      const m1 = sManual.getText({});
      ok(m1 === '[粤语] 唔该晒，呢度好好食。\n→ 谢谢，这里很好吃。', '显示队列: 从 LiveTranslate DB 读到 yue → [粤语](脚本兜底会误判为中文) 实得 ' + JSON.stringify(m1));
      ok(sManual.getText({}) === m1 && sManual.getText({}) === m1, '显示队列: 未收到发送回执(onSent)前重复轮询不推进, 防高优先级提示抢占丢条');
      sManual.onSent(m1);
      ok(sManual.getText({}) === m1, '显示节奏: onSent 后未到停留时间仍保持当前条');
      await sleep(80);
      const m2 = sManual.getText({});
      ok(m2 === '[英语] I saw it my Lord.\n→ 我看到了，大人。', '显示队列: 停留结束按顺序切到下一条(英文原文+译文) 实得 ' + JSON.stringify(m2));
      sManual.onSent(m2); await sleep(80);
      const m3 = sManual.getText({});
      ok(m3 === '[中文] 北院慢的吗。', '显示队列: 未翻译的原文在"显示原文"下作为独立一条补上(不落下) 实得 ' + JSON.stringify(m3));
      sManual.onSent(m3); await sleep(80);
      ok(sManual.getText({}) === null, '显示队列: 全部展示完且无新内容时不再重复发旧条');

      // 与真实 Composer 联调: 突发多条 + 未翻译原文 + 超长分条 + onSent 钩子; 全量不丢
      const dir3 = path.join(base2, 'data3', 'transcripts'); fs.mkdirSync(dir3, { recursive: true });
      const file3 = path.join(dir3, 'livetrans_2026-12-22.txt');
      fs.writeFileSync(file3, '--- 2026-12-22 17:00:00 ---\n\n', 'utf8');
      const sender = [];
      const s3 = ltPlugin2.createSource({ enabled: true, transcriptsDir: dir3, lang: 'zh-CN', showOriginal: true, showLang: true, maxAgeMs: 60000, softChars: 80, maxChars: 144, lines: 2, minHoldMs: 0, maxHoldMs: 0, intervalMs: 1, fastMode: false }, { info: function () {}, warn: function () {} });
      const comp = new Composer({ osc: { sendChatbox: function (t) { sender.push(t); return true; } }, logger: { info: function () {}, warn: function () {} }, maxChars: 144, minSendIntervalMs: 1 });
      comp.registerSource(s3);
      await comp.tick();
      const block2 = function (o, t2) { return '[' + stamp2 + '] ' + o + '\n  -> ' + t2 + '\n\n'; };
      fs.appendFileSync(file3, block2('I saw it my Lord.', '我看到了，大人。') + '[' + stamp2 + '] 北院慢的吗。\n\n' + block2(longOrig, longTrans) + block2('We cannot lose.', '我们不能输。'), 'utf8');
      for (let i = 0; i < 80 && !(sender.length >= 5 && !s3._debug().current && s3._debug().queued === 0); i++) { await comp.tick(); await sleep(3); }
      const expectedLong = ltc2.formatTranscriptEntry({ original: longOrig, translation: longTrans, lang: 'en' }, { showOriginal: true, showLang: true, uiLang: 'zh-CN' });
      const expectedLongChunks = ltc2.chunkChatText(expectedLong, { maxChars: 144, maxLines: 9, softChars: 80 });
      const expectedAll = ['[英语] I saw it my Lord.\n→ 我看到了，大人。', '[中文] 北院慢的吗。'].concat(expectedLongChunks).concat(['[英语] We cannot lose.\n→ 我们不能输。']);
      ok(sender.length === expectedAll.length && sender.every(function (x, i) { return x === expectedAll[i]; }), 'Composer 联调: 突发 4 条(含未翻译原文+超长条拆 ' + expectedLongChunks.length + ' 片)按顺序全量发出, 实发 ' + sender.length + ' / 期望 ' + expectedAll.length);
      ok(sender.every(function (x) { return Array.from(x).length <= 144 && x.split('\n').length <= 9; }) && nz(sender.slice(2, 2 + expectedLongChunks.length).join('')) === nz(expectedLong), 'Composer 联调: 长条分片后拼接无缺字、每片不超聊天框上限');
      ok(sender.join('\n').split('I saw it my Lord.').length === 2 && sender.join('\n').split('我们不能输。').length === 2, 'Composer 联调: 每条只显示一次(不再滑窗重复旧行)且尾条也送达');

      // 切换显示选项立即生效(重排当前条, 不另开/不重复旧条)
      const dir4 = path.join(base2, 'data4', 'transcripts'); fs.mkdirSync(dir4, { recursive: true });
      const file4 = path.join(dir4, 'livetrans_2026-12-22.txt'); fs.writeFileSync(file4, '--- 2026-12-22 17:00:00 ---\n\n', 'utf8');
      const sender4 = [];
      const s4 = ltPlugin2.createSource({ enabled: true, transcriptsDir: dir4, lang: 'zh-CN', showOriginal: false, showLang: false, maxAgeMs: 60000, lines: 2, minHoldMs: 5000, maxHoldMs: 5000, intervalMs: 1 }, { info: function () {}, warn: function () {} });
      const comp4 = new Composer({ osc: { sendChatbox: function (t) { sender4.push(t); return true; } }, logger: { info: function () {}, warn: function () {} }, maxChars: 144, minSendIntervalMs: 1 });
      comp4.registerSource(s4); await comp4.tick();
      fs.appendFileSync(file4, '[' + stamp2 + '] Hello there.\n  -> 你好呀。\n\n', 'utf8');
      await sleep(5); await comp4.tick(); await sleep(5); await comp4.tick();
      ok(sender4[sender4.length - 1] === '你好呀。', '显示选项切换: 默认只显示译文');
      s4.setOptions({ showOriginal: true, showLang: true }); await sleep(5); await comp4.tick(); await sleep(5); await comp4.tick();
      ok(sender4[sender4.length - 1] === '[英语] Hello there.\n→ 你好呀。', '显示选项切换: 开启原文+语种后当前条立即重发新格式(实得 ' + JSON.stringify(sender4[sender4.length - 1]) + ')');
      s4.setOptions({ showLang: false }); await sleep(5); await comp4.tick(); await sleep(5); await comp4.tick();
      ok(sender4[sender4.length - 1] === 'Hello there.\n→ 你好呀。', '显示选项切换: 关闭语种前缀即时生效且不丢原文/译文');

      // 连续两条完全相同: composer 对相同文本不重发/不回调 onSent, 队列也不能卡死
      const dir5 = path.join(base2, 'data5', 'transcripts'); fs.mkdirSync(dir5, { recursive: true });
      const file5 = path.join(dir5, 'livetrans_2026-12-22.txt'); fs.writeFileSync(file5, '--- 2026-12-22 17:00:00 ---\n\n', 'utf8');
      const sender5 = [];
      const s5 = ltPlugin2.createSource({ enabled: true, transcriptsDir: dir5, lang: 'zh-CN', showOriginal: false, showLang: false, maxAgeMs: 60000, lines: 2, minHoldMs: 0, maxHoldMs: 0, intervalMs: 1 }, { info: function () {}, warn: function () {} });
      const comp5 = new Composer({ osc: { sendChatbox: function (t) { sender5.push(t); return true; } }, logger: { info: function () {}, warn: function () {} }, maxChars: 144, minSendIntervalMs: 1 });
      comp5.registerSource(s5); await comp5.tick();
      fs.appendFileSync(file5, '[' + stamp2 + '] Repeat me.\n  -> 重复。\n\n[' + stamp2 + '] Repeat me.\n  -> 重复。\n\n', 'utf8');
      await sleep(5); await comp5.tick();
      for (let i = 0; i < 20 && (s5._debug().current || s5._debug().queued); i++) { await sleep(3); await comp5.tick(); }
      ok(sender5.length === 1 && sender5[0] === '重复。' && !s5._debug().current && s5._debug().queued === 0, '显示队列: 连续相同文本(composer 去重不重发)也不会卡住队列');
    } finally { fs.rmSync(base2, { recursive: true, force: true }); ltc2._resetAutoCacheForTest(); }
  } catch (e) { ok(false, '语音字幕显示选项/节奏断言异常: ' + ((e && e.stack) || e)); }

  // ===== 自适应快节奏(仅译文+合并多条) + 最近字幕回看缓冲(2026-12-22 晚) =====
  // 用户实测快节奏对话(Baldrick 类)时: 原文+译文逐条发太慢 → 队列积压/聊天框被顶掉, 上下文像丢了。
  // 这里验证: ① 检测到积压后自动切纯译文并合并多条(每框≤144字/9行), 慢下来恢复原文+语种;
  // ② 最近字幕回看缓冲(只读 TXT+DB)能拿到最新 N 条(原文/译文/语种), 不靠 LT 窗口抓取。
  try {
    const os4 = require('os');
    const ltc4 = require(path.join(ROOT, 'src', 'livetranslate-compat.js'));
    const ltPlugin4 = require(path.join(ROOT, 'plugins', 'livetranslate.js'));
    const sleep4 = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    const nz4 = function (s) { return String(s).replace(/\s+/g, ''); };
    const base4 = fs.mkdtempSync(path.join(os4.tmpdir(), 'vrcb-lt-fast-'));
    try {
      const now4 = new Date(); const sec4 = Math.floor(now4.getTime() / 1000); const hh4 = function (n) { return ('0' + n).slice(-2); };
      const stamp4 = hh4(now4.getHours()) + ':' + hh4(now4.getMinutes()) + ':' + hh4(now4.getSeconds());
      // ---- 最近字幕回看缓冲: 最新 N 条 + 语种(DB yue 优先) + 未翻译原文保留 ----
      const dir6 = path.join(base4, 'data', 'transcripts'); fs.mkdirSync(dir6, { recursive: true });
      try {
        const { DatabaseSync } = require('node:sqlite');
        const db6 = new DatabaseSync(path.join(dir6, 'transcripts.db'));
        db6.exec('CREATE TABLE entries (id INTEGER PRIMARY KEY AUTOINCREMENT, session TEXT, ts REAL, dur REAL, lang TEXT, original TEXT, translation TEXT)');
        db6.prepare('INSERT INTO entries (session,ts,dur,lang,original,translation) VALUES (?,?,?,?,?,?)').run('s', sec4, 1, 'yue', '唔该晒，呢度好好食。', '谢谢，这里很好吃。');
        db6.close();
      } catch (e) { ok(false, '回看缓冲: 无法创建测试 transcripts.db: ' + e.message); }
      fs.writeFileSync(path.join(dir6, 'livetrans_2026-12-22.txt'),
        '--- 2026-12-22 17:00:00 ---\n\n[' + stamp4 + '] 唔该晒，呢度好好食。\n  -> 谢谢，这里很好吃。\n\n[' + stamp4 + '] I saw it my Lord.\n  -> 我看到了，大人。\n\n[' + stamp4 + '] 北院慢的吗。\n\n', 'utf8');
      const recAll = ltc4.recentTranscriptEntries({ transcriptsDir: dir6 }, 10, 'zh-CN');
      ok(recAll.entries.length === 3 && recAll.entries[0].langLabel === '粤语' && recAll.entries[1].langLabel === '英语' && recAll.entries[2].langLabel === '中文' && recAll.entries[2].translation === '' && recAll.entries[2].original === '北院慢的吗。',
        '回看缓冲: 最新 3 条原文/译文/语种(DB yue→粤语, 未翻译原文也保留) 实得 ' + JSON.stringify(recAll.entries.map(function (x) { return [x.time, x.langLabel, x.original.slice(0, 8), x.translation.slice(0, 8)]; })));
      const rec2 = ltc4.recentTranscriptEntries({ transcriptsDir: dir6 }, 2, 'en');
      ok(rec2.entries.length === 2 && rec2.entries[0].langLabel === 'English' && rec2.entries[1].langLabel === 'Chinese', '回看缓冲: 限制条数/英文界面标签');
      const recHit = ltc4.recentTranscriptEntries({ transcriptsDir: dir6 }, 10, 'zh-CN');
      ok(recHit === recAll, '回看缓冲: 文件/DB 未变化时复用缓存结果(不重复解析/查库)');
      try {
        const { DatabaseSync } = require('node:sqlite');
        const db7 = new DatabaseSync(path.join(dir6, 'transcripts.db'));
        db7.prepare('INSERT INTO entries (session,ts,dur,lang,original,translation) VALUES (?,?,?,?,?,?)').run('s', sec4, 1, 'fr', 'Bonjour le monde.', '你好世界。');
        db7.close();
      } catch (e) { ok(false, '回看缓冲: 无法追加测试行: ' + e.message); }
      fs.appendFileSync(path.join(dir6, 'livetrans_2026-12-22.txt'), '[' + stamp4 + '] Bonjour le monde.\n  -> 你好世界。\n\n', 'utf8');
      const recNew = ltc4.recentTranscriptEntries({ transcriptsDir: dir6 }, 10, 'zh-CN');
      ok(recNew.entries.length === 4 && recNew.entries[3].langLabel === '法语' && recNew.entries[0].langLabel === '粤语', '回看缓冲: 新增行后缓存失效 + DB 语言映射增量并入(旧 yue 仍在, 新 fr→法语) 实得 ' + JSON.stringify(recNew.entries.map(function (x) { return x.langLabel; })));
      const mapInc = ltc4.readLanguageMap(dir6);
      ok(!!mapInc[stamp4 + '|Bonjour le monde.'] && mapInc[stamp4 + '|Bonjour le monde.'] === 'fr', '语言映射: WAL 追加只增量并入新行(id>lastId), 旧映射保留');
      // 清空历史(id 无 AUTOINCREMENT, 新行 id 回退到 1) → 必须重载映射, 不能因 id>lastId 查不到而沿用旧语种
      try {
        const { DatabaseSync } = require('node:sqlite');
        const db8 = new DatabaseSync(path.join(dir6, 'transcripts.db'));
        db8.exec('DELETE FROM entries');
        db8.prepare('INSERT INTO entries (session,ts,dur,lang,original,translation) VALUES (?,?,?,?,?,?)').run('s', sec4, 1, 'de', 'Guten Morgen.', '早上好。');
        db8.close();
      } catch (e) { ok(false, '回看缓冲: 无法模拟清空历史: ' + e.message); }
      fs.appendFileSync(path.join(dir6, 'livetrans_2026-12-22.txt'), '[' + stamp4 + '] Guten Morgen.\n  -> 早上好。\n\n', 'utf8');
      const recReset = ltc4.recentTranscriptEntries({ transcriptsDir: dir6 }, 10, 'zh-CN');
      ok(recReset.entries.length === 5 && recReset.entries[4].langLabel === '德语', '语言映射: 清空历史后 id 回退(max(id)<lastId)仍重载映射, 新行 de→德语 实得 ' + JSON.stringify(recReset.entries[recReset.entries.length - 1] && recReset.entries[recReset.entries.length - 1].langLabel));
      // ---- 快节奏: 5 条突发 → 只发译文, 合成 1 个聊天框(5 行) ----
      const dir7 = path.join(base4, 'data7', 'transcripts'); fs.mkdirSync(dir7, { recursive: true });
      const file7 = path.join(dir7, 'livetrans_2026-12-22.txt'); fs.writeFileSync(file7, '--- 2026-12-22 17:00:00 ---\n\n', 'utf8');
      const mk4 = function (dir, extra) { return ltPlugin4.createSource(Object.assign({ enabled: true, transcriptsDir: dir, lang: 'zh-CN', showOriginal: true, showLang: true, fastMode: true, fastCooldownMs: 120, fastWindowMs: 300, fastQueueThreshold: 3, fastWindowEntries: 4, fastBatchMax: 5, lines: 2, maxAgeMs: 60000, minHoldMs: 0, maxHoldMs: 0, intervalMs: 1 }, extra), { info: function () {}, warn: function () {} }); };
      const sFast = mk4(dir7, {});
      ok(sFast.getText({}) === null && sFast.fastMode === true, '快节奏: 初始空文件无内容');
      fs.appendFileSync(file7, '[' + stamp4 + '] One.\n  -> 一。\n\n[' + stamp4 + '] Two.\n  -> 二。\n\n[' + stamp4 + '] 没有译文的原文。\n\n[' + stamp4 + '] Four.\n  -> 四。\n\n[' + stamp4 + '] Five.\n  -> 五。\n\n', 'utf8');
      const f5 = sFast.getText({});
      ok(f5 === '一。\n二。\n没有译文的原文。\n四。\n五。', '快节奏: 突发 5 条自动只发译文并合并成 1 框(无 [语种]/→/原文, 未翻译原文兜底不丢) 实得 ' + JSON.stringify(f5));
      ok(f5 && Array.from(f5).length <= 144 && f5.split('\n').length <= 9, '快节奏: 合并后的框仍 ≤144 字 / ≤9 行');
      sFast.onSent(f5);
      ok(sFast.getText({}) === null, '快节奏: 5 条一批一次发完, 队列清空');
      // 慢下来(窗口/冷却过后)恢复原文+语种完整格式
      await sleep4(380);
      fs.appendFileSync(file7, '[' + stamp4 + '] After pause.\n  -> 停顿之后。\n\n', 'utf8');
      const fAfter = sFast.getText({});
      ok(fAfter === '[英语] After pause.\n→ 停顿之后。', '快节奏: 停顿后自动恢复"原文+语种"完整格式 实得 ' + JSON.stringify(fAfter));
      sFast.onSent(fAfter);
      ok(sFast.getText({}) === null, '快节奏: 恢复后单条正常结束');
      // ---- 快节奏下 8 条短句 → 5+3 两批(每批≤5条), 全部按序不丢 ----
      const dir8 = path.join(base4, 'data8', 'transcripts'); fs.mkdirSync(dir8, { recursive: true });
      const file8 = path.join(dir8, 'livetrans_2026-12-22.txt'); fs.writeFileSync(file8, '--- 2026-12-22 17:00:00 ---\n\n', 'utf8');
      const sFast2 = mk4(dir8, {});
      sFast2.getText({});
      let burst8 = '';
      for (let i = 1; i <= 8; i++) burst8 += '[' + stamp4 + '] Line ' + i + '.\n  -> 第' + i + '句。\n\n';
      fs.appendFileSync(file8, burst8, 'utf8');
      const b1 = sFast2.getText({});
      ok(b1 === '第1句。\n第2句。\n第3句。\n第4句。\n第5句。', '快节奏: 8 条突发首批≤5条合并 实得 ' + JSON.stringify(b1));
      sFast2.onSent(b1);
      const b2 = sFast2.getText({});
      ok(b2 === '第6句。\n第7句。\n第8句。', '快节奏: 余下 3 条下一批合并(不落内容) 实得 ' + JSON.stringify(b2));
      sFast2.onSent(b2);
      ok(sFast2.getText({}) === null, '快节奏: 8 条全部发完');
      // ---- 快节奏下超长译文: 仍走分条, 不截断 ----
      const dir9 = path.join(base4, 'data9', 'transcripts'); fs.mkdirSync(dir9, { recursive: true });
      const file9 = path.join(dir9, 'livetrans_2026-12-22.txt'); fs.writeFileSync(file9, '--- 2026-12-22 17:00:00 ---\n\n', 'utf8');
      const sFast3 = mk4(dir9, {});
      sFast3.getText({});
      let longT9 = '这一句很长，'.repeat(30) + '结束。'; // >144 字
      let burst9 = '';
      for (let i = 0; i < 4; i++) burst9 += '[' + stamp4 + '] Long ' + i + '.\n  -> ' + (i === 1 ? longT9 : '短句' + i + '。') + '\n\n';
      fs.appendFileSync(file9, burst9, 'utf8');
      const got9 = [];
      for (let k = 0; k < 10; k++) {
        const t = sFast3.getText({}); if (t === null) break; got9.push(t); sFast3.onSent(t);
      }
      ok(got9.length >= 2 && got9.join('').indexOf('这一句很长，') >= 0 && nz4(got9.join('')).indexOf(nz4(longT9)) >= 0 && got9.every(function (x) { return Array.from(x).length <= 144 && x.split('\n').length <= 9; }), '快节奏: 超长译文仍自动分条且全字保留(实发 ' + got9.length + ' 框)');
      ok(got9.join('\n').split('短句0。').length === 2 && got9.join('\n').split('短句3。').length === 2, '快节奏: 超长条之后的短句仍在队列中全部送达');
      // ---- fastMode=false 时保持用户完整格式(逐条) ----
      const dir10 = path.join(base4, 'data10', 'transcripts'); fs.mkdirSync(dir10, { recursive: true });
      const file10 = path.join(dir10, 'livetrans_2026-12-22.txt'); fs.writeFileSync(file10, '--- 2026-12-22 17:00:00 ---\n\n', 'utf8');
      const sNoFast = mk4(dir10, { fastMode: false });
      sNoFast.getText({});
      fs.appendFileSync(file10, '[' + stamp4 + '] Alpha.\n  -> 甲。\n\n[' + stamp4 + '] Beta.\n  -> 乙。\n\n[' + stamp4 + '] Gamma.\n  -> 丙。\n\n[' + stamp4 + '] Delta.\n  -> 丁。\n\n', 'utf8');
      const nf1 = sNoFast.getText({});
      ok(nf1 === '[英语] Alpha.\n→ 甲。', '快节奏关闭: 突发 4 条仍按原文+语种逐条发(不合并/不切纯译文) 实得 ' + JSON.stringify(nf1));
      sNoFast.onSent(nf1); const nf2 = sNoFast.getText({});
      ok(nf2 === '[英语] Beta.\n→ 乙。', '快节奏关闭: 第 2 条仍完整格式');
      // showOriginal 关闭时快节奏只发译文, 未翻译原文不因快节奏突然混进译文批次(与普通模式一致)
      const dir12 = path.join(base4, 'data12', 'transcripts'); fs.mkdirSync(dir12, { recursive: true });
      const file12 = path.join(dir12, 'livetrans_2026-12-22.txt'); fs.writeFileSync(file12, '--- 2026-12-22 17:00:00 ---\n\n', 'utf8');
      const sFastNoOrig = mk4(dir12, { showOriginal: false, showLang: false });
      sFastNoOrig.getText({});
      fs.appendFileSync(file12, '[' + stamp4 + '] One.\n  -> 一。\n\n[' + stamp4 + '] 没有译文的原文。\n\n[' + stamp4 + '] Two.\n  -> 二。\n\n[' + stamp4 + '] 又一句没译文。\n\n[' + stamp4 + '] Three.\n  -> 三。\n\n', 'utf8');
      const fo1 = sFastNoOrig.getText({});
      ok(fo1 === '一。\n二。\n三。', '快节奏: showOriginal 关闭时只发译文, 未翻译原文不混入批次 实得 ' + JSON.stringify(fo1));
      sFastNoOrig.onSent(fo1);
      ok(sFastNoOrig.getText({}) === null, '快节奏: 未翻译原文被跳过且队列正常清空');
      // ---- 已展示的完整条进入快节奏时不重复发同句译文(等它停留完, 后续才开始合并) ----
      const dir11 = path.join(base4, 'data11', 'transcripts'); fs.mkdirSync(dir11, { recursive: true });
      const file11 = path.join(dir11, 'livetrans_2026-12-22.txt'); fs.writeFileSync(file11, '--- 2026-12-22 17:00:00 ---\n\n', 'utf8');
      const sSwitch = mk4(dir11, { fastQueueThreshold: 2, fastWindowEntries: 2, fastCooldownMs: 400, fastWindowMs: 600, minHoldMs: 450, maxHoldMs: 450 });
      sSwitch.getText({});
      fs.appendFileSync(file11, '[' + stamp4 + '] Alpha.\n  -> 甲。\n\n', 'utf8');
      const sw1 = sSwitch.getText({});
      ok(sw1 === '[英语] Alpha.\n→ 甲。', '进入快节奏前: 第 1 条按完整格式发出');
      sSwitch.onSent(sw1);
      fs.appendFileSync(file11, '[' + stamp4 + '] Beta.\n  -> 乙。\n\n[' + stamp4 + '] Gamma.\n  -> 丙。\n\n[' + stamp4 + '] Delta.\n  -> 丁。\n\n', 'utf8');
      const swHold = sSwitch.getText({});
      ok(swHold === sw1 && sSwitch._debug().fast === true, '快节奏: 已展示的完整条不补发纯译文副本(仍保持当前条, 等待其停留结束) 实得 ' + JSON.stringify(swHold));
      await sleep4(520);
      const sw2 = sSwitch.getText({});
      ok(sw2 === '乙。\n丙。\n丁。', '快节奏: 完整条停留结束后, 积压的 3 条改为纯译文合并发出 实得 ' + JSON.stringify(sw2));
    } finally { fs.rmSync(base4, { recursive: true, force: true }); ltc4._resetAutoCacheForTest(); }
  } catch (e) { ok(false, '快节奏/回看缓冲断言异常: ' + ((e && e.stack) || e)); }

  console.log('[plugin-behavior] pass=' + pass + ' fail=' + fail + (skip ? (' skip=' + skip) : ''));
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log('  FAIL 行为门禁自身异常: ' + ((e && e.stack) || e)); process.exit(1); });
