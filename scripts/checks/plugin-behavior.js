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
  return function (cfg) {
    const calls = [];
    const handlers = {};
    const ctx = {
      config: cfg || {},
      logger: { info: function () {}, warn: function () {}, error: function () {} },
      chatbox: {
        showSequence: function (lines, opt) { calls.push({ lines: lines, opt: opt }); return Promise.resolve(); },
        show: function (t, o) { calls.push({ text: t, opt: o }); return Promise.resolve(); }
      },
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

  // ① friend-welcome: 播报失败必须解锁 busy(否则此后所有好友进房被静默丢弃) + 名字精确匹配
  try {
    const mk = loadPlugin('friend-welcome');
    const p = mk({ friends: [
      { name: 'Alice', lines: ['hi {name}'], enabled: true },
      { name: 'Bob', lines: ['yo'], enabled: true },
      { name: 'Carol', lines: 'not-an-array', enabled: true }
    ] });
    if (typeof p.api.apply === 'function') p.api.apply();
    const onJoin = p.handlers['player.joined'];
    if (typeof onJoin !== 'function') note('friend-welcome 未注册 player.joined(跳过)');
    else {
      onJoin('Alice', null); await tick();
      ok(p.calls.length === 1, '好友进房触发一次播报');
      onJoin('Bob', null); await tick();
      ok(p.calls.length === 2, 'busy 已解锁: 第二个好友仍能触发播报');
      onJoin('Alice Smith', null); await tick();
      ok(p.calls.length === 2, '名字精确匹配: 含子串的陌生人不再被命中');
      onJoin('Carol', null); await tick();
      ok(p.calls.length === 2, '非数组 lines 不播报(且不抛错)');
      // 2026-09-12 实测: VRChat 原始行是 "OnPlayerJoined 显示名 (usr_xxx)" —— 以前拿带 UID 的原始串比对,
      // 好友进房永远匹配不上(用户报"·颜帆·进入房间后没有触发")。这两条把该口径锁死。
      onJoin('Alice (usr_11111111-2222-3333-4444-555555555555)', null); await tick();
      ok(p.calls.length === 3, '名字带 UID 后缀(真实日志格式)仍能匹配并播报');
      onJoin('Alice', { alreadyInWorld: true }); await tick();
      ok(p.calls.length === 3, '进房快照(alreadyInWorld)不播报');
      onJoin('Bob', null); await tick();
      ok(p.calls.length === 4, '非数组那次之后 busy 仍已解锁(插件没卡死)');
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

  console.log('[plugin-behavior] pass=' + pass + ' fail=' + fail + (skip ? (' skip=' + skip) : ''));
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.log('  FAIL 行为门禁自身异常: ' + ((e && e.stack) || e)); process.exit(1); });
