'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { setAutostart, isEnabled } = require('../autostart');
const { diagnose } = require('../diagnose');
const { runOnce: runOcrTranslate, getLtStatus, listVisionModels, testVisionConnection } = require('../ocrtranslate');
const { recentTranscriptEntries } = require('../livetranslate-compat');
const { installPortablePython, existsPython, pyExe } = require('../portablepy');
const { resolvePythonAsync } = require('../pyhelper');
const { checkUpdate, compareVersions, fetchReleaseInfo } = require('../versioncheck');
const updateinfo = require('../updateinfo');
const { execFile, execFileSync, spawn } = require('child_process');
const { setConsoleVisible } = require('../consolewin');
const devgate = require('../devgate');
const swearfilter = require('../swearfilter');
const { DEFAULT_BLOCK_WORDS } = require('../ocrtranslate');
const market = require('../market');   // 插件市场客户端(M-20260911-51)

function createServer(opts) {
  const composer = opts.composer;
  const triggerEngine = opts.triggers || null;   // 输入触发器(M-20260928-01); 未注入时相关接口如实报不可用
  const dictation = opts.dictation || null;
  const actionSender = opts.actions || null;
  const ime = opts.ime || null;
  const mocap = opts.mocap || null;   // 动作播放(F-20260929-01 路线 B): VMD -> VMT 虚拟追踪器   // 内置输入法引擎(F-20260925-02 P2-a)   // 动作输出(F-20260928-01); 未注入时接口如实报不可用      // 语音听写(切片 2); 未注入或未启用时如实报不可用
  const logger = opts.logger;
  const webCfg = opts.web;
  const rootConfig = opts.config;
  const configPath = opts.configPath;
  const publicDir = path.join(__dirname, 'public');
  const projectRoot = path.join(__dirname, '..', '..');
  const envState = { running: false, msg: '', ok: null };
  const unlockState = { level1: false, level2: false }; // 会话级解锁, 重启自动恢复锁定
const PLUGIN_SEC_DEFAULTS = { networkPolicy: 'whitelist', processPolicy: 'consent', fsWritePolicy: 'sandbox', fsReadPolicy: 'self', aiPolicy: 'allow' };
function effPluginSec() {
  return Object.assign({}, PLUGIN_SEC_DEFAULTS, (rootConfig.plugins && rootConfig.plugins.security) || {});
}
  let gateFails = []; // 密码门失败时间戳(防爆破节流)
  const pluginManager = opts.pluginManager || null;
  const mixer = opts.mixer || null;
  const oscSender = opts.osc || null;
 // 统一退出/重启钩子: 由 src/main.js 负责停服务、杀 python 助手、释放端口后再退出(M-20260911-07)
 const onQuit = opts.onQuit || null;
 const onRestart = opts.onRestart || null;
  let actualWebPort = webCfg.port;

  // ===== 端口体检 =====
  // 异步执行 netstat: 原实现用 execFileSync, 端口体检期间会**卡住整个事件循环**(composer/OSC 一起停摆),
  // 而 netstat 在 Windows 上要几百毫秒(M-20260911-12)
  function netstatTable() {
    return new Promise(function (resolve, reject) {
      execFile('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true, timeout: 8000 }, function (err, raw) {
        if (err) return reject(err);
        const rows = [];
        for (const line of String(raw).split(/\r?\n/)) {
          const m = /^\s*(TCP|UDP)\s+(\S+)\s+(\S+)\s*(LISTENING|ESTABLISHED|\S*)?\s+(\d+)\s*$/.exec(line);
          if (m) rows.push({ proto: m[1], local: m[2], foreign: m[3], state: m[4] || '', pid: Number(m[5]) });
        }
        resolve(rows);
      });
    });
  }
  // 进程名缓存(2026-12-20 性能修复): 全量 tasklist 实测约 600ms, 而旧 portCheck 每 5 秒要跑两次全量 tasklist
  // + 两次 netstat (UDP9000 占用时更多), 页面状态栏一刷新就白烧半秒以上。
  // 现在 netstat 每次只跑一次; 名称只有缓存里出现"未知 PID"(通常是 VRChat 刚启动)才刷新一次, 缓存 120 秒。
  let procNameCache = { at: 0, map: {} };
  const PROC_NAME_TTL_MS = 120000;
  function pidNamesForce() {
    return new Promise(function (resolve) {
      const map = {};
      execFile('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 8000 }, function (err, raw) {
        if (err) noteFail('pidNames', err);
        else {
          for (const line of String(raw).split(/\r?\n/)) {
            const m = /^"([^"]+)","(\d+)"/.exec(line.trim());
            if (m) map[m[2]] = m[1];
          }
        }
        resolve(map);
      });
    });
  }
  async function getPidNames(force) {
    if (!force && Date.now() - procNameCache.at < PROC_NAME_TTL_MS) return procNameCache.map;
    const map = await pidNamesForce();
    procNameCache = { at: Date.now(), map: map };
    return map;
  }
  // 结果缓存 + in-flight 合并: 页面 5 秒轮询、/api/health、/api/diagnose 共用同一份快照; 8 秒 TTL 让 5 秒轮询
  // 至少有一半直接命中(实际重活变成约 10 秒一次), 也避免并发请求同时起 netstat/tasklist。
  let portCheckCache = { at: 0, value: null, inflight: null };
  const PORT_CHECK_TTL_MS = 8000;
  function portCheck(opts) {
    const force = !!(opts && opts.force);
    if (!force && portCheckCache.value && Date.now() - portCheckCache.at < PORT_CHECK_TTL_MS) return Promise.resolve(portCheckCache.value);
    if (portCheckCache.inflight) return portCheckCache.inflight;
    const p = doPortCheck().then(function (v) {
      portCheckCache = { at: Date.now(), value: v, inflight: null };
      return v;
    }, function (e) {
      portCheckCache.inflight = null;
      throw e;
    });
    portCheckCache.inflight = p;
    return p;
  }
  async function doPortCheck() {
    const out = { udp9000: null, tcpAround: [], vrc: null };
    let rows = [];
    try { rows = await netstatTable(); }
    catch (e) { out.udp9000 = { occupied: null, note: String(e.message) }; noteFail('portCheck', e); }
    if (!out.udp9000) out.udp9000 = { occupied: false };
    if (rows.length) {
      try {
        const udp = rows.find(function (r) { return r.proto === 'UDP' && /:9000$/.test(r.local); });
        if (udp) out.udp9000 = { occupied: true, pid: udp.pid, name: 'PID ' + udp.pid };
        else out.udp9000 = { occupied: false };
        for (const r of rows) {
          if (r.proto !== 'TCP' || r.state !== 'LISTENING') continue;
          const m = /:(\d+)$/.exec(r.local);
          if (!m) continue;
          const p = Number(m[1]);
          if (p >= 19180 && p <= 19230) out.tcpAround.push({ port: p, addr: r.local, pid: r.pid, name: 'PID ' + r.pid });
        }
        const needed = out.tcpAround.map(function (x) { return x.pid; });
        if (udp) needed.push(udp.pid);
        let names = needed.length ? await getPidNames(false) : {};
        if (needed.some(function (pid) { return !names[pid]; })) names = await getPidNames(true);
        if (udp && out.udp9000) out.udp9000.name = names[udp.pid] || ('PID ' + udp.pid);
        out.tcpAround.forEach(function (x) { x.name = names[x.pid] || ('PID ' + x.pid); });
      } catch (e) { noteFail('端口体检', e); }
    }
    try {
      const vrc = await require('../vrcstatus').refreshVrcStatus();
      out.vrc = { running: !!vrc.running, oscEnabled: vrc.oscEnabled === null || vrc.oscEnabled === undefined ? null : !!vrc.oscEnabled, oscPort: vrc.oscPort || null, oscqueryPort: vrc.oscqueryPort || null, logFull: vrc.logFull, source: vrc.source || 'none' };
    } catch(e){noteFail('端口体检',e);}
    return out;
  }

  function persist() {
    try { require('../configio').writeConfigAtomic(configPath, rootConfig); return true; } catch (e) { logger.error('config 写入失败: ' + e.message); return false; }
  }
  // ===== 启动彩蛋决策(设计稿 §4 状态机, M-20260911-50) =====
  // 单一来源: 桌面壳启动画面与网页控制台都问 /api/efx/boot —— 两套判定必然漂移, 而"已播记录"只有服务端能写回 config
  // 硬件加速档位(M-20260927-10): off(默认, 全部关闭/软件渲染) / decode(仅关闭视频硬解码) / auto(全开)。
// 2026-09-29 用户拍板: **默认全部关闭**(之前默认 auto)。
  // 旧键 desktop.softwareVideoDecode 是 1.4.6 之前的写法, 仍然认(等价 decode), 避免用户配置失效。
  function hwAccelMode() {
    const d = (rootConfig.desktop && typeof rootConfig.desktop === 'object') ? rootConfig.desktop : {};
    const m = String(d.hardwareAcceleration || '').toLowerCase();
    if (m === 'auto' || m === 'decode' || m === 'off') return m;
    return d.softwareVideoDecode === true ? 'decode' : 'off';
  }
  function efxCfg() {
    if (!rootConfig.efx || typeof rootConfig.efx !== 'object' || Array.isArray(rootConfig.efx)) rootConfig.efx = {};
    const e = rootConfig.efx;
    if (typeof e.enabled !== 'boolean') e.enabled = true;                        // 设计 §2: 「动效/启动动画」默认开
    // oncePerDay(2026-09-27 起**不再生效**): 用户拍板"当天每次启动都播", 判定里已不看这个字段; 保留仅为了兼容老配置(不再写默认值)
    // 启动画面时长上限(M-20260911-53): 素材可能长达一分钟, 而"启动画面挡住主窗口多久"必须有一个上限;
    // 0 = 不限(素材多长就播多长)。实测事故: 59s 视频把主窗口挡了近一分钟, 用户以为程序坏了。
    if (typeof e.splashMaxMs !== 'number' || !isFinite(e.splashMaxMs) || e.splashMaxMs < 0) e.splashMaxMs = 20000;
    if (!e.played || typeof e.played !== 'object' || Array.isArray(e.played)) e.played = {};
    // 静音播放(M-20260927-07 第六轮): 卡顿取证显示"数据早就缓冲满、丢帧却是每秒 30 帧一撮"——
    // 需要用"静音"来区分是"音频时钟被卡住"还是"解码/呈现跟不上", 所以给用户一个可配置的开关。
    if (typeof e.videoMute !== 'boolean') e.videoMute = false;
    return e;
  }
  function localDateStr() { const d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  // 2026-09-27 修(M-20260927-06): 原来只认 MM-DD, 而**默认路径**传进来的是 localDateStr() 的 'YYYY-MM-DD'
  //   → mmddOf 返回空串 → dayNumOf=-1 → efxInWindow 永远 false → 启动彩蛋**按日期从未真正播过**
  //   (开发测试页总显式传 date=MM-DD, 所以看起来正常)。现在与 parseDateArg 同口径: 两种写法都接受。
  function mmddOf(s) { const m = /^(?:\d{4}-)?(\d{2})-(\d{2})$/.exec(String(s || '').trim()); return m ? m[1] + '-' + m[2] : ''; }
  // 日期参数接受 MM-DD 与 YYYY-MM-DD 两种(M-20260911-54): 控制台的日期选择器(<input type="date">)给的是 ISO 形式,
  // 而判定原来只认 MM-DD —— 结果测试页模拟 6/15 时被当成"今天", 彩蛋永远不播。
  function parseDateArg(s) {
    const m = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    return m ? { mmdd: m[2] + '-' + m[3], iso: !!m[1] } : null;
  }
  function dayNumOf(s) { const m = /^(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? Number(m[1]) * 100 + Number(m[2]) : -1; }
  function efxInWindow(today, ev) {
    if (!ev) return false;
    const s = String(ev.start || ev.date || ''); const e2 = String(ev.end || ev.date || s);
    const t = dayNumOf(today), a = dayNumOf(s), b = dayNumOf(e2);
    if (t < 0 || a < 0 || b < 0) return false;
    return a <= b ? (t >= a && t <= b) : (t >= a || t <= b);                     // 支持跨年窗口(12-28 ~ 01-03)
  }
  // 本地事件表兜底(M-20260911-50): 仓库是公开的, "什么时候播什么"不能写进库里的 config.default.json;
  // 本地 assets\videos\events.json(gitignore) 有就用它 —— config 里的 specialEvents 优先, 本文件只在 config 为空时生效。
  function localSpecialEvents() {
    try {
      const f = path.join(__dirname, '..', '..', 'assets', 'videos', 'events.json');
      if (!fs.existsSync(f)) return [];
      const j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
      return Array.isArray(j.specialEvents) ? j.specialEvents : (Array.isArray(j) ? j : []);
    } catch (e) { return []; }
  }
  // 设计 §4 状态机(2026-09-27 调整): 命中特殊彩蛋窗口 → **开关开则每次启动都播**(用户要求去掉"每天只播一次"的限制;
  //   `efx.oncePerDay` 字段保留兼容但**不再生效**) / 开关关则本版本只强播一次;
  // 未命中 → 开关开走日常彩蛋或普通启动动画, 开关关则不播
  // dry=1: 只问不记(开发测试页的"今天会播什么"预览不能把彩蛋消耗掉)
  function efxDecision(dateArg, dry) {
    const e = efxCfg();
    const today = localDateStr();
    const raw = String(dateArg || '').trim();
    const parsed = raw ? parseDateArg(raw) : null;
    const asOf = raw || today;                       // 回传原始输入(便于测试页显示)
    const day = parsed ? parsed.mmdd : mmddOf(today); // 判定口径: 一律 MM-DD
    const stamp = day;                                // 记录口径: 同样 MM-DD(played 记录用, 供"开关关→强播一次"判定与排障)
    const dateInvalid = !!raw && !parsed;
    const cfgList = Array.isArray(rootConfig.specialEvents) ? rootConfig.specialEvents : [];
    const list = cfgList.length ? cfgList : localSpecialEvents();
    // 品牌门槛(2026-10-05 用户要求): 事件可带 brand 字段, 只在"客户端判定自己是该品牌"时才启动。
    // 例: 星轨茶会的周年视频只在 branding==='starry' 的包装里播。未带 brand 的事件不受影响。
    const curBrand = String(rootConfig.branding || '');
    let hit = null;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (!efxInWindow(day, it)) continue;
      const need = String((it && it.brand) || '');
      if (need && need !== curBrand) continue;         // 品牌不符 -> 跳过, 继续看后面的事件
      hit = it; break;
    }
    if (hit) {
      const id = String(hit.id || hit.video || 'special');
      const ver = Number(hit.version || 1) || 1;
      const key = id + '@' + ver;
      const rec = e.played[key] || null;
      const forced = !e.enabled;                                                 // 设计 §4: 开关关 → 到日期强播一次
      // 2026-09-27 用户拍板: **去掉"每天只播一次"** —— 窗口内只要开关是开的, 每次启动都播(不再看 playedToday)。
      // 记录仍然写(played 供"开关关→强播一次"判定与排障使用), 但不再用它拦播放。
      let play = true, reason;
      if (forced && rec && rec.forced) { play = false; reason = '开关关且本版本已强播过'; }
      else { reason = forced ? '开关关 → 强播一次' : '窗口内且开关开(每次启动都播)'; }
      if (play && !dry) { e.played[key] = { forced: forced || !!(rec && rec.forced), last: stamp }; persist(); }
      return { ok: true, dry: !!dry, source: cfgList.length ? 'config' : 'local', action: play ? 'special' : 'off', today: day, input: asOf, dateInvalid: dateInvalid, enabled: e.enabled, forced: forced, reason: reason, maxMs: e.splashMaxMs,
        event: play ? { id: id, version: ver, title: String(hit.title || ''), video: String(hit.video || ''), mode: String(hit.mode || 'video'), sound: String(hit.sound || ''), mute: !!e.videoMute, maxMs: e.splashMaxMs } : null };
    }
    if (!e.enabled) return { ok: true, dry: !!dry, action: 'off', today: day, input: asOf, dateInvalid: dateInvalid, enabled: false, forced: false, reason: '开关关且今天没有特殊彩蛋', event: null, maxMs: e.splashMaxMs };
    const daily = (Array.isArray(rootConfig.dailyEvents) ? rootConfig.dailyEvents : []).filter(function (d) { return efxInWindow(day, d); })[0] || null;
    return { ok: true, dry: !!dry, action: daily ? 'daily' : 'normal', today: day, input: asOf, dateInvalid: dateInvalid, enabled: true, forced: false, reason: daily ? '日常彩蛋窗口' : '普通启动动画', maxMs: e.splashMaxMs,
      event: daily ? { id: String(daily.id || 'daily'), version: Number(daily.version || 1) || 1, title: String(daily.title || ''), video: String(daily.asset || daily.video || ''), mode: 'daily', sound: String(daily.sound || '') } : null };
  }
  // 图片类静态资源: 用 ETag + no-cache 代替 no-store —— 每次仍向服务器校验(换图立刻生效),
  // 但内容没变就回 304(几百字节), 不必重下几十 KB~几 MB(M-20260911-11)
  const IMG_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.svg'];
  const IMG_CT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };
  function serveAsset(req, res, f) {
    const ext = path.extname(f).toLowerCase();
    if (IMG_EXT.indexOf(ext) < 0) return serveFile(res, f);
    fs.stat(f, function (err, st) {
      if (err) return json(res, 404, { ok: false });
      const etag = 'W/"' + st.size.toString(16) + '-' + Math.round(st.mtimeMs).toString(16) + '"';
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); return res.end(); }
      fs.readFile(f, function (e2, data) {
        if (e2) return json(res, 404, { ok: false });
        res.writeHead(200, { 'Content-Type': IMG_CT[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag, 'Content-Length': data.length });
        res.end(data);
      });
    });
  }
  function serveFile(res, f) {
    fs.readFile(f, function (err, data) {
      if (err) return json(res, 404, { ok: false });
      const ext = path.extname(f);
      const ct = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.css' ? 'text/css' : ext === '.js' ? 'application/javascript' : 'application/octet-stream';
      // no-store: 界面热更新必须每次都拿最新文件, 杜绝缓存旧页面
      res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'no-store' });
      res.end(data);
    });
  }
  // 统一的失败上报(与前端 apiFail 对称): 空 catch 会让故障彻底静默, 排查时只剩一句"没反应"。
  // 按位置去重, 同一处只报一次, 避免高频接口刷屏(M-20260911-12)
  const _failSeen = {};
  function noteFail(where, err) {
    try { const k = String(where); if (_failSeen[k]) return; _failSeen[k] = 1; } catch (e) { return; }
    try { logger.warn('[静默失败] ' + where + ': ' + String((err && err.message) || err)); } catch (e) {}
  }
  function json(res, code, o) {
    const b = JSON.stringify(o);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(b);
  }
  function needL1(res) {
    if (!unlockState.level1) { json(res, 403, { ok: false, error: '需要一级密码解锁' }); return true; }
    return false;
  }
  function originAllowed(req) {
    // 浏览器跨站 POST 必须拦截(恶意网页攻击面); 无 Origin 的非浏览器客户端(加密狗/curl/Node)放行
    const o = req.headers.origin || req.headers.referer || '';
    if (!o) return true;
    try {
      const u = new URL(o);
      return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1';
    } catch (e) { return false; }
  }
  function readBody(req, cb) {
    let b = '', done = false;
    function finish(body) { if (done) return; done = true; cb(body); }
    req.on('data', function (d) {
      if (done) return;
      b += d;
      // 超限: 清空并断开。必须仍然回调一次 —— 否则调用方永远等不到 body, 请求挂死(客户端只看到卡住)(M-20260911-12)
      if (b.length > 262144) { b = ''; try { req.destroy(); } catch(e){noteFail('finish',e);} finish(''); }
    });
    req.on('end', function () { finish(b); });
    req.on('error', function () { finish(''); });
    req.on('aborted', function () { finish(''); });
  }
  // 精确路由表(方法 -> 路径 -> 处理器): 由原来的 if/else 链抽成, 新增路由只需一行 on(...)
  const ROUTES = { GET: Object.create(null), POST: Object.create(null) };
  function on(method, p, fn) { ROUTES[method][p] = fn; }

  const server = http.createServer(function (req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    // 跨站防护: 浏览器发起的写操作必须来自本机页面(恶意网页拦截); 无 Origin 的本地客户端放行
    if (req.method === 'POST' && !originAllowed(req)) return json(res, 403, { ok: false, error: '已拒绝跨站请求' });
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return serveFile(res, path.join(publicDir, 'index.html'));
    if (req.method === 'GET' && url.pathname.indexOf('/api/') !== 0 && url.pathname !== '/') {
      // 静态资源(如 /lang.js): URL 解码 + 防目录穿越(禁 .. 与 / 与 \), 兼容中文/空格等文件名
      let rel;
      try { rel = decodeURIComponent(url.pathname.slice(1)); } catch (e) { rel = url.pathname.slice(1); }
      if (rel && rel.indexOf('..') < 0 && rel.indexOf('\\') < 0 && rel.indexOf('/') < 0) {
        const f = path.join(publicDir, rel);
        if (fs.existsSync(f)) return serveAsset(req, res, f);
      }
    }
    // 插件静态资源(需插件已启用): 前缀匹配, 不能进精确路由表
    if (req.method === 'GET' && url.pathname.startsWith('/plugin/')) {
      const id = url.pathname.slice('/plugin/'.length);
      const entry = pluginManager.entries.find(function (e) { return e.id === id; });
      if (!entry || !entry.plugin || !entry.plugin.page) return json(res, 404, { ok: false, error: '插件页面不存在' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(entry.plugin.page.html());
    }
    // ===== 路由表分发 =====
    const tbl = ROUTES[req.method];
    const hit = tbl && tbl[url.pathname];
    if (hit) return hit(req, res, url);
    json(res, 404, { ok: false });
  });
  // ===== 路由注册(GROUTE 口径清单: docs/ROUTES-BASELINE.json; 门禁等级变化会被该门禁拦下) =====
  on('GET', '/api/version', function (req, res, url) {
    try { const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')); return json(res, 200, { version: pkg.version || '0.0.0' }); }
    catch (e) { return json(res, 200, { version: 'unknown' }); }
  });
  // 包内 BUILD-INFO.json 记着这份安装是哪种口味(self-contained / lite) —— 检查更新要按它挑对应产物
  const readBuildInfo = function () {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'BUILD-INFO.json'), 'utf8')); } catch (e) { return null; }
  };
  on('GET', '/api/version/check', function (req, res, url) {
    const force = url.searchParams.get('force') === '1';
    checkUpdate(rootConfig, force).then(function (r) {
      let cur = '0.0.0';
      try { cur = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')).version || cur; } catch(e){noteFail('/api/version/check',e);}
      const newer = r.remote ? compareVersions(r.remote.version, cur) > 0 : false;
      const flavor = updateinfo.flavorOf(readBuildInfo());
      // entries = "这次更新会带来什么": 只列比当前版本新的历史条目(界面不用自己做版本数学)
      const entries = r.remote ? updateinfo.newerEntries(r.remote, cur, compareVersions) : [];
      const base = { ok: r.ok, current: cur, newer: newer, remote: r.remote, source: r.source, flavor: flavor, entries: entries, asset: null, assetSource: '', publishedAt: '', problems: [] };
      if (!newer) return json(res, 200, base);
      // 产物信息(体积/下载地址/哈希)是**可选增强**: 国内网络下 GitHub API 经常不通,
      // 拿不到也要能看"更新内容"与"打开下载页" —— 所以这里失败只记一条提示, 不改变 ok/newer。
      return fetchReleaseInfo(r.remote.version, flavor, (rootConfig.update || {})).then(function (info) {
        if (info) { base.asset = info.asset; base.assetSource = info.source; base.publishedAt = info.publishedAt; }
        else base.problems.push('没取到产物信息(GitHub API 不通?), 可点"打开下载页"手动下载');
        return json(res, 200, base);
      }, function (e) {
        base.problems.push('产物信息获取失败: ' + String(e.message));
        return json(res, 200, base);
      });
    }).catch(function (e) { return json(res, 200, { ok: false, error: String(e.message) }); });
    return;
  });
  on('GET', '/api/status', function (req, res, url) {
    return json(res, 200, Object.assign({ vrcOn: composer.vrcOn, vrc: composer.vrcInfo, time: Date.now() }, composer.status()));
  });
  on('GET', '/api/config', function (req, res, url) {
    const srcs = composer.sources.map(function (s) {
      const o = { id: s.id, enabled: s.enabled, priority: s.priority, intervalMs: s.intervalMs };
      if (s.id === 'livetranslate') { o.showOriginal = !!s.showOriginal; o.showLang = !!s.showLang; o.fastMode = !!s.fastMode; }
      return o;
    });
    let autostart = !!rootConfig.autostart;
    try { autostart = isEnabled(); } catch(e){noteFail('/api/config',e);}
    const v = (rootConfig.ocrtl && rootConfig.ocrtl.vision) || {};
    const cap = (rootConfig.ocrtl && rootConfig.ocrtl.capture) || {};
    const sec = (rootConfig.ocrtl && rootConfig.ocrtl.security) || {};
    const swf = (rootConfig.chatbox && rootConfig.chatbox.swearFilter) || {};
    // 空安全: 配置段缺失时宁可给空值, 也不能让这个高频接口抛未捕获异常(整个服务会因此不回包)
    const pgCfg = (rootConfig.sources && rootConfig.sources.pages) || {};
    return json(res, 200, { ui: (rootConfig.ui && typeof rootConfig.ui === 'object') ? rootConfig.ui : {}, pages: pgCfg.pages || [], rotationMs: pgCfg.rotationMs, sources: srcs, autostart: autostart, actions: actionSender ? { enabled: actionSender.status().enabled, allowLocalApi: actionSender.status().allowLocalApi } : null, desktop: { showConsole: !((rootConfig.desktop || {}).showConsole === false), hardwareAcceleration: hwAccelMode() }, lang: (rootConfig.web && rootConfig.web.lang) || 'zh-CN', ocrtl: { delayMs: (rootConfig.ocrtl || {}).delayMs || 5000, displayMs: (rootConfig.ocrtl || {}).displayMs || 8000, loops: (rootConfig.ocrtl || {}).loops || 2, vision: { apiBase: v.apiBase || '', model: v.model || 'deepseek-v4.1-flash', hasKey: !!v.apiKey, targetLang: v.targetLang || 'zh', promptMode: (v.promptMode === 'smart' ? 'smart' : 'full') }, capture: { mode: cap.mode || 'window', windowTitle: cap.windowTitle || 'VRChat', region: cap.region || { x: 0, y: 0, w: 0, h: 0 } }, security: { promptDefense: sec.promptDefense !== false, jsonMode: sec.jsonMode !== false, outputSanitize: sec.outputSanitize !== false, extraPrompt: sec.extraPrompt || '', blockWords: sec.blockWords && sec.blockWords.length ? sec.blockWords : DEFAULT_BLOCK_WORDS } }, swearFilter: { enabled: swf.enabled !== false, words: swf.words && swf.words.length ? swf.words : swearfilter.DEFAULTS }, pluginsSecurity: effPluginSec(), branding: (rootConfig.branding || 'default'), specialEvents: (rootConfig.specialEvents || []), efx: { enabled: efxCfg().enabled, oncePerDay: efxCfg().oncePerDay, splashMaxMs: efxCfg().splashMaxMs }, market: { indexUrl: ((rootConfig.market || {}).indexUrl || ''), revokeUrl: ((rootConfig.market || {}).revokeUrl || ''), installed: rootConfig.marketInstalled || {} } });
  });
  const route_v1_chatbox = function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const text = String(o.text || '').trim();
        if (!text) return json(res, 400, { ok: false, error: 'text 为空' });
        composer.pushTransient(text, Number(o.priority) || 80, Number(o.ttlMs) || 8000);
        return json(res, 200, { ok: true });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  };
  on('POST', '/v1/chatbox', route_v1_chatbox);
  on('POST', '/api/chatbox', route_v1_chatbox);
  on('POST', '/api/config', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const pg = (rootConfig.sources && rootConfig.sources.pages && typeof rootConfig.sources.pages === 'object') ? rootConfig.sources.pages : null;
        if (Array.isArray(o.pages)) {
          if (!pg) return json(res, 400, { ok: false, error: '配置缺少 sources.pages 段, 请检查 config.json' });
          pg.pages = o.pages.map(function (p) { return { text: String(p && p.text !== undefined ? p.text : p) }; });
        }
        if (o.rotationMs) {
          const rm = Number(o.rotationMs);
          if (rm >= 3000 && rm <= 300000) { if (!pg) return json(res, 400, { ok: false, error: '配置缺少 sources.pages 段' }); pg.rotationMs = rm; }
        }
        if (o.branding) rootConfig.branding = String(o.branding);
        // 2026-10-05 修(用户实测: 快捷开关改完重启就回默认):
        // 前端一直在 POST {ui:{dashHide:[...]}}(以及 {ui:{experimental:bool}}), 但**服务端从来没处理过 ui 段**,
        // 所以那些设置只活到刷新为止。这里补上并做基本校验(字符串数组、去重、限量)。
        if (o.ui && typeof o.ui === 'object') {
          rootConfig.ui = (rootConfig.ui && typeof rootConfig.ui === 'object') ? rootConfig.ui : {};
          if (Object.prototype.hasOwnProperty.call(o.ui, 'dashHide')) {
            const seen = new Set();
            rootConfig.ui.dashHide = (Array.isArray(o.ui.dashHide) ? o.ui.dashHide : [])
              .filter(function (x) { return typeof x === 'string' && x.length > 0 && x.length < 80 && !seen.has(x) && (seen.add(x), true); })
              .slice(0, 200);
          }
          if (Object.prototype.hasOwnProperty.call(o.ui, 'experimental')) rootConfig.ui.experimental = !!o.ui.experimental;
        }
        // 动作输出开关(F-20260928-01): 与 triggers 一样按子对象深合并, 免得提交子字段丢掉同段其它键
        if (o.actions !== undefined && o.actions && typeof o.actions === 'object' && actionSender) {
          rootConfig.actions = Object.assign({}, rootConfig.actions || {}, o.actions);
          actionSender.apply(rootConfig.actions);
        }
        if (o.specialEvents !== undefined) rootConfig.specialEvents = Array.isArray(o.specialEvents) ? o.specialEvents : [];
        if (Array.isArray(o.dailyEvents)) rootConfig.dailyEvents = o.dailyEvents;
        // 市场源可自定义(国内镜像/内网目录): 只收白名单字段, 空串=回落官方默认源
        if (o.market !== undefined && o.market && typeof o.market === 'object') {
          if (!rootConfig.market || typeof rootConfig.market !== 'object') rootConfig.market = {};
          if (o.market.indexUrl !== undefined) rootConfig.market.indexUrl = String(o.market.indexUrl || '');
          if (o.market.revokeUrl !== undefined) rootConfig.market.revokeUrl = String(o.market.revokeUrl || '');
        }
        // 更新源可自定义(国内镜像/内网目录, 与市场同口径): 只收白名单字段, 空串=回落官方默认源
        // 注: 这是"检查更新"的取数源, 不影响 releaseUrl 白名单 —— 镜像给不了可点的钓鱼链接(仍会被丢弃)
        if (o.update !== undefined && o.update && typeof o.update === 'object') {
          if (!rootConfig.update || typeof rootConfig.update !== 'object') rootConfig.update = {};
          if (o.update.mirror !== undefined) rootConfig.update.mirror = String(o.update.mirror || '');
          if (o.update.timeoutMs !== undefined) { const t = Number(o.update.timeoutMs); if (isFinite(t) && t >= 0 && t <= 60000) rootConfig.update.timeoutMs = Math.round(t); }
        }
        // 启动彩蛋开关(M-20260911-50): 只合并白名单字段,  played 记录允许测试页重置
        if (o.efx !== undefined && o.efx && typeof o.efx === 'object') {
          const e = efxCfg();
          if (o.efx.enabled !== undefined) e.enabled = !!o.efx.enabled;
          if (o.efx.oncePerDay !== undefined) e.oncePerDay = !!o.efx.oncePerDay;   // 兼容字段: 仍接受写入, 但判定不再读它(2026-09-27)
          if (o.efx.splashMaxMs !== undefined) { const m = Number(o.efx.splashMaxMs); if (isFinite(m) && m >= 0 && m <= 300000) e.splashMaxMs = m; }
          if (o.efx.played !== undefined && o.efx.played && typeof o.efx.played === 'object' && !Array.isArray(o.efx.played)) e.played = o.efx.played;
        }
        persist();
        return json(res, 200, { ok: true, pageCount: (pg && pg.pages ? pg.pages.length : 0) });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('GET', '/api/plugins', function (req, res, url) {
    const st = pluginManager ? pluginManager.status() : { plugins: [], audit: [], api: '2' };
    // F-20261014-01: 实验插件(manifest.experimental=true)只有打开「显示实验性功能」时才出现在列表里。
    //   只影响**显示**(插件本身的启用状态与安全策略不受影响)。
    const expOn = !!(rootConfig.ui && rootConfig.ui.experimental);
    if (!expOn && Array.isArray(st.plugins)) st.plugins = st.plugins.filter(function (p) { return !p.experimental; });
    return json(res, 200, st);
  });
  on('POST', '/api/plugins/enable', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const r = pluginManager.enable(o.id);
        if (r.ok) {
          const list = rootConfig.pluginEnabled || [];
          if (list.indexOf(o.id) < 0) list.push(o.id);
          rootConfig.pluginEnabled = list;
          persist();
        }
        return json(res, r.ok ? 200 : 400, r);
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/plugins/disable', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const r = pluginManager.disable(o.id);
        rootConfig.pluginEnabled = (rootConfig.pluginEnabled || []).filter(function (x) { return x !== o.id; });
        persist();
        return json(res, 200, r);
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/plugins/approve', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const entry = pluginManager.entries.find(function (e) { return e.id === o.id; });
        if (!entry) return json(res, 404, { ok: false, error: '插件不存在(请先把插件文件夹放进 plugins 目录后刷新)' });
        rootConfig.pluginApprovals = rootConfig.pluginApprovals || {};
        // 审批记录用全目录哈希(M-20260911-34): 插件里任何文件被改都会使授权失效
        rootConfig.pluginApprovals[o.id] = { hash: pluginManager.hashPlugin(entry), at: Date.now() };
        entry.approved = true;
        persist();
        return json(res, 200, { ok: true });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/plugins/import', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        if (!o.path) return json(res, 400, { ok: false, error: '请填写 zip 文件完整路径' });
        const r = pluginManager.importZip(String(o.path));
        return json(res, r.ok ? 200 : 400, r);
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/plugins/call', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const entry = pluginManager.entries.find(function (e) { return e.id === o.id; });
        if (!entry || !entry.plugin || !entry.plugin.api || typeof entry.plugin.api[o.method] !== 'function') {
          return json(res, 400, { ok: false, error: '该插件不支持此操作' });
        }
        // 只读 API(status/getRows/cameraState 等)之前也会 persist(): 相机控制台每 1–2 秒轮询就同步重写 23KB config。
        // 2026-12-20 性能修复: 对比调用前后的设置快照, 只有真的改了配置才落盘。
        let beforeSettings = '';
        try { beforeSettings = JSON.stringify(entry.settings || {}); } catch (e) {}
        Promise.resolve(entry.plugin.api[o.method](o.args || {})).then(function (r) {
          let afterSettings = '';
          try { afterSettings = JSON.stringify(entry.settings || {}); } catch (e) {}
          rootConfig.plugins = rootConfig.plugins || {};
          rootConfig.plugins[o.id] = entry.settings;
          if (afterSettings !== beforeSettings) persist();
          json(res, 200, r);
        }).catch(function (e) { json(res, 400, { ok: false, error: String(e.message) }); });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  // ===== 混音台主程序 API(M2) =====
  function needMixer(res) {
    if (!mixer) { json(res, 503, { ok: false, error: 'MIXER_NOT_READY' }); return true; }
    return false;
  }
  on('GET', '/api/mixer/status', function (req, res, url) {
    if (needMixer(res)) return;
    try { return json(res, 200, mixer.status()); } catch (e) { return json(res, 500, { ok: false, error: String(e.message || e) }); }
  });
  on('GET', '/api/mixer/devices', function (req, res, url) {
    if (needMixer(res)) return;
    mixer.devices().then(function (d) { json(res, 200, d); }).catch(function (e) { json(res, 500, { ok: false, error: String(e.message || e) }); });
  });
  on('POST', '/api/mixer/config', function (req, res, url) {
    if (needMixer(res)) return;
    readBody(req, function (b) {
      try {
        var body = JSON.parse(b || '{}');
        var cfg = mixer.setConfig(body.cfg || body);
        persist();
        return json(res, 200, { ok: true, config: cfg });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
    });
  });
  on('POST', '/api/mixer/preset', function (req, res, url) {
    if (needMixer(res)) return;
    readBody(req, function (b) {
      try { var body = JSON.parse(b || '{}'); return json(res, 200, mixer.applyPreset(body.name || body.preset)); }
      catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
    });
  });
  on('POST', '/api/mixer/channel', function (req, res, url) {
    if (needMixer(res)) return;
    readBody(req, function (b) {
      try {
        var patch = JSON.parse(b || '{}');
        var cfg = mixer.setChannel(patch);
        persist();
        return json(res, 200, { ok: true, config: cfg });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
    });
  });
  on('POST', '/api/mixer/monitor', function (req, res, url) {
    if (needMixer(res)) return;
    readBody(req, function (b) {
      var body; try { body = JSON.parse(b || '{}'); } catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
      mixer.setMonitor(body.device || body.monitorOutputDevice || '').then(function (r) { json(res, 200, r); }).catch(function (e) { json(res, 400, { ok: false, error: String(e.message || e) }); });
    });
  });
  on('POST', '/api/mixer/start', function (req, res, url) {
    if (needMixer(res)) return;
    mixer.start().then(function (r) { json(res, 200, r); }).catch(function (e) { json(res, 400, { ok: false, error: String(e.message || e) }); });
  });
  on('POST', '/api/mixer/stop', function (req, res, url) {
    if (needMixer(res)) return;
    try { return json(res, 200, mixer.stop()); } catch (e) { return json(res, 500, { ok: false, error: String(e.message || e) }); }
  });
  on('GET', '/api/mixer/meter', function (req, res, url) {
    if (needMixer(res)) return;
    mixer.meter().then(function (r) { json(res, 200, r); }).catch(function (e) { json(res, 500, { ok: false, error: String(e.message || e) }); });
  });
  on('POST', '/api/mixer/pick-file', function (req, res, url) {
    if (needMixer(res)) return;
    var electron;
    try { electron = require('electron'); } catch (e) { electron = null; }
    if (!electron || !electron.dialog) return json(res, 501, { ok: false, error: 'PICKER_UNAVAILABLE' });
    try {
      electron.dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'flac', 'aif', 'aiff', 'wma'] }] }).then(function (r) {
        if (r.canceled || !r.filePaths || !r.filePaths.length) return json(res, 200, { ok: false, canceled: true });
        return json(res, 200, { ok: true, path: r.filePaths[0] });
      }).catch(function (e) { json(res, 500, { ok: false, error: String(e.message || e) }); });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message || e) }); }
  });
  on('POST', '/api/mixer/cue', function (req, res, url) {
    if (needMixer(res)) return;
    readBody(req, function (b) {
      var args; try { args = JSON.parse(b || '{}'); } catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
      mixer.cue(args).then(function (r) { json(res, 200, r); }).catch(function (e) { json(res, 400, { ok: false, error: String(e.message || e) }); });
    });
  });
  on('POST', '/api/mixer/cue/play-slot', function (req, res, url) {
    if (needMixer(res)) return;
    readBody(req, function (b) {
      var args; try { args = JSON.parse(b || '{}'); } catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
      mixer.cuePlaySlot(args.index, args).then(function (r) { json(res, 200, r); }).catch(function (e) { json(res, 400, { ok: false, error: String(e.message || e) }); });
    });
  });
  on('POST', '/api/mixer/cue/stop-slot', function (req, res, url) {
    if (needMixer(res)) return;
    readBody(req, function (b) {
      try { var args = JSON.parse(b || '{}'); return json(res, 200, mixer.cueStopSlot(args.index)); }
      catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
    });
  });
  on('POST', '/api/mixer/cue/flags', function (req, res, url) {
    if (needMixer(res)) return;
    readBody(req, function (b) {
      try { var body = JSON.parse(b || '{}'); return json(res, 200, mixer.setCueFlags(body)); }
      catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
    });
  });
  on('POST', '/api/mixer/cue/track-gain', function (req, res, url) {
    if (needMixer(res)) return;
    readBody(req, function (b) {
      try { var body = JSON.parse(b || '{}'); return json(res, 200, mixer.setCueTrackGain(body.index, body.gainDb)); }
      catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
    });
  });
  on('POST', '/api/mixer/cue/gain', function (req, res, url) {
    if (needMixer(res)) return;
    readBody(req, function (b) {
      try { var body = JSON.parse(b || '{}'); mixer.setCueGain(body.gain).then(function (r) { json(res, 200, r); }).catch(function (e) { json(res, 400, { ok: false, error: String(e.message || e) }); }); }
      catch (e) { json(res, 400, { ok: false, error: String(e.message || e) }); }
    });
  });
  on('POST', '/api/mixer/cue/stop', function (req, res, url) { if (needMixer(res)) return; try { return json(res, 200, mixer.cueStop()); } catch (e) { return json(res, 500, { ok: false, error: String(e.message || e) }); } });
  on('POST', '/api/mixer/cue/clear', function (req, res, url) { if (needMixer(res)) return; try { return json(res, 200, mixer.cueClear()); } catch (e) { return json(res, 500, { ok: false, error: String(e.message || e) }); } });
  on('GET', '/api/mixer/cue/status', function (req, res, url) { if (needMixer(res)) return; mixer.cueStatus().then(function (r) { json(res, 200, r); }).catch(function (e) { json(res, 500, { ok: false, error: String(e.message || e) }); }); });
  on('GET', '/api/mixer/latency', function (req, res, url) { if (needMixer(res)) return; mixer.latencyTest().then(function (r) { json(res, 200, r); }).catch(function (e) { json(res, 500, { ok: false, error: String(e.message || e) }); }); });

  on('GET', '/api/plugins/asset', function (req, res, url) {
    const id = url.searchParams.get('id');
    const file = url.searchParams.get('file');
    const entry = pluginManager.entries.find(function (e) { return e.id === id; });
    if (!entry) return json(res, 404, { ok: false, error: '插件不存在' });
    // 允许子目录(如 vendor/xlsx.full.min.js), 但必须落在插件目录内(防目录穿越)
    const rel = String(file || '').replace(/\\/g, '/');
    const root = path.resolve(entry.dir);
    const p = path.resolve(root, rel);
    if (p !== root && !p.startsWith(root + path.sep)) return json(res, 403, { ok: false, error: '非法路径' });
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return json(res, 404, { ok: false, error: '文件不存在' });
    const ext = path.extname(p).toLowerCase();
    const ct = ext === '.xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': ct, 'Content-Disposition': 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(path.basename(p)) });
    return res.end(fs.readFileSync(p));
  });
  on('POST', '/api/plugins/import-config', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const entry = pluginManager.entries.find(function (e) { return e.id === o.id; });
        if (!entry || !entry.plugin || !entry.plugin.importRows) return json(res, 400, { ok: false, error: '该插件不支持文件导入' });
        const buf = Buffer.from(String(o.fileBase64 || ''), 'base64');
        const XLSX = require(path.join(entry.dir, 'vendor', 'xlsx.js'));
        const wb = XLSX.read(buf, { type: 'buffer' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true });
        const r = entry.plugin.importRows(rows);
        rootConfig.plugins = rootConfig.plugins || {};
        rootConfig.plugins[o.id] = entry.settings;
        persist();
        if (entry.enabled) {
          pluginManager.disable(o.id);
          const rr = pluginManager.enable(o.id);
          if (!rr.ok) return json(res, 400, rr);
        }
        return json(res, 200, { ok: true, count: r.count });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/plugins/restart', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const entry = pluginManager.entries.find(function (e) { return e.id === o.id; });
        if (!entry) return json(res, 404, { ok: false, error: '插件不存在' });
        if (entry.enabled) {
          pluginManager.disable(o.id);
          const r = pluginManager.enable(o.id);
          if (!r.ok) return json(res, 400, r);
        }
        return json(res, 200, { ok: true });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/plugins/scan', function (req, res, url) {
    try {
      const n = pluginManager.scan();
      return json(res, 200, { ok: true, count: n });
    } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
  });
  on('POST', '/api/plugins/remove', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        pluginManager.disable(o.id);
        const entry = pluginManager.entries.find(function (e) { return e.id === o.id; });
        let movedDir = '';
        if (entry) {
          // 删除 = 移到回收目录(M-20260911-47): 界面上一键删除不该造成不可恢复的数据丢失,
          // 用户把插件改坏/删错了还能从 _removed-plugins 里捞回来(打包时该目录被排除)
          try {
            const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const trash = path.join(projectRoot, '_removed-plugins');
            fs.mkdirSync(trash, { recursive: true });
            const dest = path.join(trash, String(o.id) + '-' + stamp);
            fs.renameSync(entry.dir, dest);
            movedDir = dest;
          } catch (e2) {
            noteFail('/api/plugins/remove', e2);
            try { fs.rmSync(entry.dir, { recursive: true, force: true }); } catch (e3) { noteFail('/api/plugins/remove', e3); }
          }
        }
        rootConfig.pluginApprovals = rootConfig.pluginApprovals || {};
        delete rootConfig.pluginApprovals[o.id];
        rootConfig.pluginEnabled = (rootConfig.pluginEnabled || []).filter(function (x) { return x !== o.id; });
        persist();
        pluginManager.scan();
        return json(res, 200, { ok: true, moved: movedDir });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('GET', '/api/plugins/panel', function (req, res, url) {
    const id = url.searchParams.get('id');
    return json(res, 200, pluginManager.panelHtml(id) || null);
  });
  on('POST', '/api/plugins/config', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const entry = pluginManager.entries.find(function (e) { return e.id === o.id; });
        if (entry) {
          // 按 manifest.settings 归一(2026-09-20): ① secret 字段传空串 = "不改"(界面不回显密钥, 用户只填想改的);
          // ② number/bool 按声明类型收敛, 免得字符串/undefined 进配置; ③ 不在 schema 里的键(如卡片优先级)原样通过。
          const schema = Array.isArray(entry.manifest.settings) ? entry.manifest.settings : [];
          const patch = {};
          const cfg = o.cfg || {};
          for (const k of Object.keys(cfg)) {
            const f = schema.find(function (x) { return x && x.key === k; });
            const v = cfg[k];
            if (f && f.secret && (v === '' || v === null || v === undefined)) continue;   // 留空 = 不修改
            if (f && f.type === 'number') { const n = Number(v); patch[k] = isFinite(n) ? n : (Number(f.default) || 0); continue; }
            if (f && f.type === 'bool') { patch[k] = !!(v === true || v === 'true' || v === 1 || v === '1'); continue; }
            patch[k] = (typeof v === 'string') ? v.trim() : v;
          }
          entry.settings = entry.settings || {}; Object.assign(entry.settings, patch);
          rootConfig.plugins = rootConfig.plugins || {}; rootConfig.plugins[o.id] = entry.settings; persist();
        }
        return json(res, 200, { ok: true });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  // 打开插件文件夹(2026-09-19 用户建议): 参数为空 —— 只开固定的 <程序目录>/plugins,
  // 不接受任何路径(否则等于给了一个"打开任意路径"的接口)。VRCB_NO_SHELL=1 时只回路径不弹窗
  // (门禁/无人值守环境用: 否则每次跑冒烟都会在用户桌面弹出资源管理器)。
  on('POST', '/api/plugins/open-dir', function (req, res, url) {
    try {
      const dir = path.join(projectRoot, 'plugins');
      if (!fs.existsSync(dir)) return json(res, 400, { ok: false, error: '插件目录不存在' });
      if (process.env.VRCB_NO_SHELL === '1') return json(res, 200, { ok: true, dir: dir, skipped: true });
      if (process.env.VRCB_EMBEDDED === '1') {
        try { require('electron').shell.openPath(dir); } catch (e) { noteFail('/api/plugins/open-dir', e); }
      } else {
        spawn('cmd.exe', ['/c', 'start', '', dir], { windowsHide: true, detached: true }).unref();
      }
      logger.info('[plugins] 打开插件文件夹: ' + dir);
      return json(res, 200, { ok: true, dir: dir });
    } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
  });

  // 打开插件提供的本机/局域网 http 页面(2026-10-30, camera-path 局域网控制台用):
  // 只允许 http(s) + 本机/私网地址, 防止被当成"打开任意协议/任意站点"的跳板。
  on('POST', '/api/plugins/open-url', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const raw = String(o.url || '').trim();
        let u = null;
        try { u = new URL(raw); } catch (e) { return json(res, 400, { ok: false, error: 'URL 无效' }); }
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return json(res, 403, { ok: false, error: '只允许 http/https 地址' });
        const h = u.hostname;
        const isPrivate = (h === 'localhost' || h === '127.0.0.1' || h === '::1' ||
          /^10\.\d+\.\d+\.\d+$/.test(h) || /^192\.168\.\d+\.\d+$/.test(h) ||
          /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(h) || /^169\.254\.\d+\.\d+$/.test(h));
        if (!isPrivate) return json(res, 403, { ok: false, error: '只允许打开本机/局域网地址' });
        if (process.env.VRCB_NO_SHELL === '1' || process.env.VRCB_HEADLESS_TEST === '1') return json(res, 200, { ok: true, url: u.href, skipped: true });
        try { require('electron').shell.openExternal(u.href); } catch (e) { noteFail('/api/plugins/open-url', e); }
        logger.info('[plugins] 打开页面: ' + u.href);
        return json(res, 200, { ok: true, url: u.href });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });

  // 插件市场(1.4.0 MVP, M-20260911-51): 目录与吊销来自 GitHub + jsDelivr(与 versioncheck 同源双源/白名单),
  // 安装永远走 manager.importZip(解包防线 + id 白名单)与既有的红窗审批 —— 市场不绕过任何一道门槛
  on('GET', '/api/market', function (req, res, url) {
    return market.getCatalog(rootConfig, false).then(function (cat) {
      const plugins = pluginManager ? pluginManager.status().plugins : [];
      const items = market.mergeWithInstalled(cat, plugins);
      return json(res, 200, {
        ok: true,
        schema: cat.index ? cat.index.schema : 0,
        updated: cat.index ? cat.index.updated : '',
        source: cat.source || '',
        cached: !!cat.cached,
        problems: (cat.problems || []).slice(0, 8),
        revoked: (cat.revoke || []).map(function (r) { return { id: r.id, versions: r.versions, reason: r.reason }; }),
        installedMeta: rootConfig.marketInstalled || {},
        items: items
      });
    }).catch(function (e) { noteFail('/api/market', e); return json(res, 500, { ok: false, error: String(e.message) }); });
  });
  on('POST', '/api/market/refresh', function (req, res, url) {
    if (!originAllowed(req)) return json(res, 403, { ok: false, error: '已拒绝跨站请求' });
    return market.getCatalog(rootConfig, true).then(function (cat) {
      return json(res, 200, { ok: !!cat.index, source: cat.source || '', count: cat.index ? cat.index.items.length : 0, problems: (cat.problems || []).slice(0, 8) });
    }).catch(function (e) { return json(res, 500, { ok: false, error: String(e.message) }); });
  });
  on('POST', '/api/market/install', function (req, res, url) {
    return readBody(req, function (body) {
      if (!originAllowed(req)) return json(res, 403, { ok: false, error: '已拒绝跨站请求' });
      try {
        const o = JSON.parse(body || '{}');
        const id = String(o.id || '');
        if (!pluginManager) return json(res, 400, { ok: false, error: '插件管理器未就绪' });
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return json(res, 400, { ok: false, error: '插件 id 非法' });
        market.install(rootConfig, pluginManager, id, String(o.version || '')).then(function (r) {
          if (!r.ok) return json(res, 400, r);
          persist();
          logger.info('市场安装: ' + r.id + '@' + r.version + ' (' + r.tier + ')');
          return json(res, 200, r);
        }).catch(function (e) { return json(res, 500, { ok: false, error: String(e.message) }); });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });

  on('POST', '/api/ocrtl-vision', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const c = rootConfig.ocrtl = rootConfig.ocrtl || {};
        const v = c.vision = c.vision || {};
        if (o.apiBase !== undefined) v.apiBase = String(o.apiBase || '');
        if (o.apiKey !== undefined) v.apiKey = String(o.apiKey || '');
        if (o.model !== undefined) v.model = String(o.model || '');
        if (o.targetLang !== undefined) v.targetLang = String(o.targetLang || 'zh');
        // 翻译范围两档(2026-09-12): full=画面全部文字 / smart=只翻关键正文(简介、说明、作者留言)
        // 白名单校验: 非法值忽略(与上面 mode 同口径), 免得把拼错的值写进配置
        if (o.promptMode !== undefined && ['full', 'smart'].indexOf(String(o.promptMode)) >= 0) v.promptMode = String(o.promptMode);
        // 倒计时/显示时长/循环轮数要落盘: 面板上的值都读自 config, 只读不写等于改了没改。
        // 本地 OCR 已退役(2026-12-18), 不再有 mode/识别方式字段。
        const clampN = function (n, lo, hi, dft) { const x = Number(n); return isFinite(x) ? Math.min(hi, Math.max(lo, x)) : dft; };
        if (o.delayMs !== undefined) c.delayMs = clampN(o.delayMs, 1000, 60000, c.delayMs || 5000);
        if (o.displayMs !== undefined) c.displayMs = clampN(o.displayMs, 3000, 120000, c.displayMs || 8000);
        if (o.loops !== undefined) c.loops = Math.round(clampN(o.loops, 1, 10, c.loops || 2));
        persist();
        // 回传生效值, 让界面显示的就是真正存下来的(越界会被夹回来)
        return json(res, 200, { ok: true, ocrtl: { delayMs: c.delayMs || 5000, displayMs: c.displayMs || 8000, loops: c.loops || 2, promptMode: (v.promptMode === 'smart' ? 'smart' : 'full') } });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  // 本地视觉模型辅助(2026-12-18): 只读当前表单字段, 不落盘; 读取模型只允许回环地址; 测试只发合成图.
  function visionWithOverrides(o) {
    const cur = ((rootConfig.ocrtl || {}).vision) || {};
    const v = Object.assign({}, cur);
    if (o.apiBase !== undefined) v.apiBase = String(o.apiBase || '').trim();
    if (o.model !== undefined) v.model = String(o.model || '').trim();
    if (o.apiKey !== undefined && String(o.apiKey || '') !== '') v.apiKey = String(o.apiKey);
    if (o.targetLang !== undefined && o.targetLang) v.targetLang = String(o.targetLang);
    return v;
  }
  on('POST', '/api/ocrtl-vision/models', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        return listVisionModels(visionWithOverrides(o)).then(function (models) {
          return json(res, 200, { ok: true, models: models });
        }).catch(function (e) { return json(res, 400, { ok: false, error: String(e.message) }); });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/ocrtl-vision/test', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        return testVisionConnection(rootConfig.ocrtl || {}, visionWithOverrides(o)).then(function (r) {
          return json(res, 200, r);
        }).catch(function (e) { return json(res, 400, { ok: false, error: String(e.message) }); });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/lang', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const allowed = ['zh-CN', 'zh-TW', 'en'];
        if (allowed.indexOf(o.lang) < 0) return json(res, 400, { ok: false, error: '不支持的语言' });
        rootConfig.web.lang = o.lang;
        try {
          const lsrc = composer.sources.find(function (s) { return s.id === 'livetranslate'; });
          if (lsrc && typeof lsrc.setOptions === 'function') lsrc.setOptions({ lang: o.lang });
        } catch (e) {}
        persist();
        return json(res, 200, { ok: true });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('GET', '/api/env', function (req, res, url) {
    // 2026-12-20 性能修复: 原实现同步 execFileSync('python',['-V']) + resolvePython() 探测便携 Python(冷时数秒~20秒),
    // 页面加载时直接把整个事件循环卡住。改为异步探测/共享缓存, 页面先到先渲染, 环境卡稍后补上。
    const sysPy = new Promise(function (resolve) {
      try {
        execFile('python', ['-V'], { timeout: 15000, windowsHide: true, encoding: 'utf8' }, function (err, stdout, stderr) {
          if (err) resolve({ found: false, version: null });
          else resolve({ found: true, version: String(stdout || stderr || '').trim() });
        });
      } catch (e) { resolve({ found: false, version: null }); }
    });
    const cableP = mixer ? mixer.cableStatus().catch(function (e) { return { ok: false, ready: false, error: String(e.message || e) }; }) : Promise.resolve({ ok: false, ready: false, error: 'MIXER_NOT_READY' });
    return Promise.all([sysPy, resolvePythonAsync(projectRoot).catch(function () { return null; }), cableP]).then(function (vals) {
      const systemPy = vals[0], pyCmd = vals[1], cable = vals[2];
      return json(res, 200, {
        node: { ok: true, version: process.version },
        systemPython: systemPy,
        portablePython: existsPython(projectRoot),
        media: { ok: !!pyCmd, pythonCmd: pyCmd },
        livetranslate: getLtStatus(rootConfig.ocrtl || {}),
        cable: cable,
        install: envState
      });
    }).catch(function (e) { return json(res, 500, { ok: false, error: String(e.message) }); });
  });
  on('GET', '/api/env/cable', function (req, res, url) {
    if (!mixer) return json(res, 503, { ok: false, error: 'MIXER_NOT_READY' });
    mixer.cableStatus(true).then(function (r) { json(res, 200, r); }).catch(function (e) { json(res, 500, { ok: false, error: String(e.message || e) }); });
  });
  on('POST', '/api/env/install-python', function (req, res, url) {
    if (envState.running) return json(res, 409, { ok: false, error: '正在安装中' });
    envState.running = true; envState.msg = '准备中...'; envState.ok = null;
    installPortablePython(projectRoot, logger, function (m) { envState.msg = m; }).then(function (r) {
      envState.running = false;
      envState.ok = r.ok;
      envState.msg = r.ok ? '安装完成, 正在重启听歌功能...' : ('安装失败: ' + r.error);
      if (r.ok) {
        const media = composer.sources.find(function (s) { return s.id === 'media'; });
        if (media && media.restart) { try { media.restart(); envState.msg = '安装完成, 听歌功能已启用'; } catch(e){noteFail('端口体检',e);} }
      }
    });
    return json(res, 200, { ok: true, started: true });
  });
  on('POST', '/api/env/install-winsdk', function (req, res, url) {
    const root = path.join(__dirname, '..');
    let py = null;
    if (existsPython(root)) py = pyExe(root);
    else {
      try {
        const chk = execFileSync('python', ['-c', 'import sys; print(sys.version.split()[0])'], { timeout: 20000, windowsHide: true, encoding: 'utf8' });
        if (String(chk).trim()) py = 'python';
      } catch(e){noteFail('/api/env/install-winsdk',e);}
    }
    if (!py) return json(res, 500, { ok: false, error: '未找到可用 Python: 请先点环境检测里的 Python 一键安装按钮(便携版), 完成后再装 winsdk' });
    const steps = [
      ['-m', 'pip', 'install', '--upgrade', 'pip', 'setuptools', 'wheel', '--no-input', '--timeout', '60'],
      ['-m', 'pip', 'install', 'winsdk', '--no-input', '--timeout', '60', '--only-binary', ':all:']
    ];
    let step = 0;
    const runNext = function () {
      if (step >= steps.length) {
        execFile(py, ['-c', 'import winsdk; print("winsdk-ok")'], { timeout: 30000, windowsHide: true }, function (e2, so) {
          if (e2 || String(so).indexOf('winsdk-ok') < 0) return json(res, 500, { ok: false, error: 'winsdk 安装后验证失败, 请重试; 仍失败可先装便携版 Python(自带 winsdk)' });
          const media = composer.sources.find(function (s) { return s.id === 'media'; });
          if (media && media.restart) { try { media.restart(); } catch(e3){noteFail('端口体检',e3);} }
          json(res, 200, { ok: true });
        });
        return;
      }
      const args = steps[step];
      step++;
      execFile(py, args, { timeout: 600000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, function (err, stdout, stderr) {
        if (err) {
          const tail = String(stderr || '').split(/\r?\n/).filter(Boolean).slice(-6).join(' | ');
          return json(res, 500, { ok: false, error: 'winsdk 安装失败(' + (step === 2 ? '安装' : '升级 pip') + '步骤): ' + tail.slice(-280) + '。若为网络错误: 可先点环境检测的 Python 一键安装按钮(便携版自带 winsdk)' });
        }
        runNext();
      });
    };
    runNext();
    return;
  });
  // 启动彩蛋: "决策即记录"(设计 §4/§5) —— 桌面壳启动画面与网页控制台共用同一个判定; ?date=MM-DD / YYYY-MM-DD 供开发测试页模拟日期
  on('GET', '/api/efx/boot', function (req, res, url) {
    try {
      // 这个 GET 会写回"已播"状态 → 与 POST /api/config 同一道跨站围栏(恶意网页不能替用户消耗掉彩蛋)
      if (!originAllowed(req)) return json(res, 403, { ok: false, error: '已拒绝跨站请求' });
      const sp = url.searchParams || new URLSearchParams();
      return json(res, 200, efxDecision(sp.get('date') || '', !!(sp.get('dry') && sp.get('dry') !== '0')));
    }
    catch (e) { noteFail('/api/efx/boot', e); return json(res, 500, { ok: false, error: String(e.message) }); }
  });
  on('POST', '/api/special/upload', function (req, res, url) {
    const name = String(req.headers['x-filename'] || ('video-' + Date.now() + '.mp4')).replace(/[\\/:*?"<>|]/g, '_');
    const dir = path.join(__dirname, '..', '..', 'assets', 'videos');
    try { fs.mkdirSync(dir, { recursive: true }); } catch(e){noteFail('/api/special/upload',e);}
    const chunks = []; let total = 0;
    req.on('data', function (c) { chunks.push(c); total += c.length; if (total > 300 * 1024 * 1024) { json(res, 413, { ok: false, error: '视频超过 300MB 上限' }); req.destroy(); } });
    req.on('end', function () {
      const buf = Buffer.concat(chunks);
      const f = path.join(dir, name);
      try { fs.writeFileSync(f, buf); json(res, 200, { ok: true, file: 'assets/videos/' + name, size: buf.length }); }
      catch (e) { json(res, 400, { ok: false, error: String(e.message) }); }
    });
    return;
  });
  on('GET', '/api/special/video', function (req, res, url) {
    const rel = (url.searchParams && url.searchParams.get('file')) || ((rootConfig.specialVideo && rootConfig.specialVideo.file) || '');
    if (!rel) return json(res, 404, { ok: false, error: '未配置特殊彩蛋视频' });
    // 安全: 本接口只服务工程内 assets/ 下的彩蛋视频(上传接口写入的也是 assets/videos/)。
    // 防 ../ 与绝对路径导致的本机任意文件读 —— 注意 config.json 就在工程根内, 只挡"根外"挡不住它(M-20260911-02)
    const rootDir = path.resolve(__dirname, '..', '..');
    const assetsDir = path.join(rootDir, 'assets');
    const f = path.resolve(rootDir, rel);
    if (f !== assetsDir && f.indexOf(assetsDir + path.sep) !== 0) return json(res, 403, { ok: false, error: '路径非法' });
    return fs.stat(f, function (err, stat) {
      if (err) return json(res, 404, { ok: false });
      const total = stat.size; const range = req.headers.range; let start = 0, end = total - 1; let ranged = false;
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        if (m) {
          if (m[1] === '' && m[2] !== '') { const n = parseInt(m[2], 10) || 0; start = Math.max(0, total - n); end = total - 1; } // 后缀区间 bytes=-N
          else { if (m[1]) start = parseInt(m[1], 10) || 0; end = m[2] ? (parseInt(m[2], 10) || 0) : total - 1; }
          // 区间不可满足(如 bytes=5000-100)按 HTTP 规范回 416; 原实现会算出负 Content-Length, createReadStream 直接抛错且响应永不结束(M-20260911-12)
          if (start < 0 || start >= total || end < start) { res.writeHead(416, { 'Content-Range': 'bytes */' + total, 'Accept-Ranges': 'bytes' }); return res.end(); }
          if (end >= total) end = total - 1;
          ranged = true; // 只有真正解析出合法区间才回 206; 非法 Range 头按规范忽略
        }
      }
      const ct = path.extname(f).toLowerCase() === '.webm' ? 'video/webm' : 'video/mp4';
      // 响应完成计时(M-20260927-07): 排查要看"服务端这一次视频响应有没有卡"(与页面端 waiting/stalled 对照)
      // 投递曲线(M-20260927-07): 每 200ms 记一次 socket 已写字节数 —— "数据是持续流还是中途断供"只有这条曲线说得清
      let iv = null;
      try {
        const t0 = Date.now(); const marks = [];
        iv = setInterval(function () { try { marks.push({ ms: Date.now() - t0, bw: res.socket ? res.socket.bytesWritten : 0 }); if (marks.length > 400) marks.shift(); } catch (e) {} }, 200);
        res.on('finish', function () { try { clearInterval(iv); require('../diagperf').videoMark({ t0: t0, at: t0, ms: Date.now() - t0, ranged: ranged, bytes: (ranged ? (end - start + 1) : total), status: res.statusCode, marks: marks }); } catch (e) {} });
        res.on('close', function () { try { clearInterval(iv); } catch (e) {} });
      } catch (e) {}
      if (ranged) res.writeHead(206, { 'Content-Range': 'bytes ' + start + '-' + end + '/' + total, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Content-Type': ct });
      else res.writeHead(200, { 'Content-Length': total, 'Content-Type': ct, 'Accept-Ranges': 'bytes' });
      // 2026-12-20 资源释放: 原 .pipe(res) 在客户端拖动进度条/中途断开时不销毁读流, 文件 fd 可能留到 GC;
      // 用 pipeline: 任一端出错/关闭都会同时销毁文件流与响应, 回调里再兜底清 200ms 采样定时器。
      let rs = null;
      try { rs = ranged ? fs.createReadStream(f, { start: start, end: end }) : fs.createReadStream(f); }
      catch (e) { if (iv) { try { clearInterval(iv); } catch (x) {} } try { res.destroy(); } catch (x) {} return; }
      require('stream').pipeline(rs, res, function () { if (iv) { try { clearInterval(iv); } catch (e) {} iv = null; } });
    });
  });
  on('GET', '/api/icon', function (req, res, url) {
    const iconPath = path.join(__dirname, '..', '..', '软件图标.png');
    return serveFile(res, iconPath);
  });
  on('GET', '/api/ocrtl-lt', function (req, res, url) {
    const st = getLtStatus(rootConfig.ocrtl || {});
    // 最近字幕回看缓冲(?recent=N, 2026-12-22): 只读 TXT 尾部 + DB 语种, 聊天框被顶掉时可回看上下文。
    let recentParam = null;
    try { recentParam = url.searchParams ? url.searchParams.get('recent') : null; } catch (e) {}
    if (recentParam !== null && recentParam !== undefined && recentParam !== '') {
      try {
        const lsrc = (rootConfig.sources && rootConfig.sources.livetranslate) || {};
        const r = recentTranscriptEntries({
          transcriptsDir: lsrc.transcriptsDir || '',
          liveTranslateDir: (rootConfig.ocrtl && rootConfig.ocrtl.liveTranslateDir) || ''
        }, Number(recentParam) || 20, (rootConfig.web && rootConfig.web.lang) || 'zh-CN');
        st.recent = (r && r.entries) || [];
        st.recentFile = (r && r.file) || null;
      } catch (e) { st.recent = []; st.recentFile = null; noteFail('/api/ocrtl-lt?recent', e); }
    }
    return json(res, 200, st);
  });
  on('GET', '/api/capture/preview', function (req, res, url) {
    const { getCaptureHost } = require('../capturehost');
    const tmp = path.join(projectRoot, '.ocr-preview.png');
    getCaptureHost(logger).capture({ mode: 'screen', scale: 1, maxdim: 1600, out: tmp }).then(function (out) {
      if (String(out || '').indexOf('CAPTURE-FAIL') >= 0) {
        try { fs.unlinkSync(tmp); } catch (e2) { noteFail('/api/capture/preview', e2); }
        return json(res, 500, { ok: false, error: '截图失败(沙箱或权限限制), 可稍后重试' });
      }
      if (!fs.existsSync(tmp)) return json(res, 500, { ok: false, error: '截图失败: 无输出' });
      fs.readFile(tmp, function (e3, data) {
        try { fs.unlinkSync(tmp); } catch (e4) { noteFail('端口体检', e4); }
        if (e3) return json(res, 500, { ok: false, error: '读取截图失败' });
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        return res.end(data);
      });
    }, function (err) {
      try { fs.unlinkSync(tmp); } catch (e2) { noteFail('端口体检', e2); }
      return json(res, 500, { ok: false, error: '截图失败: ' + (err ? err.message : '无输出') });
    });
    return;
  });
  on('POST', '/api/capture/set', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        rootConfig.ocrtl = rootConfig.ocrtl || {};
        const cap = rootConfig.ocrtl.capture = rootConfig.ocrtl.capture || {};
        if (o.mode && ['window', 'region', 'screen'].indexOf(o.mode) >= 0) cap.mode = o.mode;
        if (!cap.mode) cap.mode = 'window';
        if (o.windowTitle !== undefined) cap.windowTitle = String(o.windowTitle || 'VRChat');
        if (o.region) {
          cap.region = {
            x: Math.max(0, Math.round(Number(o.region.x) || 0)),
            y: Math.max(0, Math.round(Number(o.region.y) || 0)),
            w: Math.max(0, Math.round(Number(o.region.w) || 0)),
            h: Math.max(0, Math.round(Number(o.region.h) || 0))
          };
        }
        persist();
        return json(res, 200, { ok: true, capture: cap });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/ocrtl', function (req, res, url) {
    return readBody(req, function (body) {
      let overrides = {};
      try { overrides = JSON.parse(body || '{}'); } catch(e){noteFail('/api/ocrtl',e);}
      runOcrTranslate(rootConfig.ocrtl || {}, composer, logger, overrides).then(function (r) { json(res, 200, r); });
    });
  });
  on('GET', '/api/devgate/status', function (req, res, url) {
    const dc = rootConfig.devchain;
    const g = rootConfig.gate || {};
    const lockLeft = (g.l1LockUntil && Date.now() < g.l1LockUntil) ? Math.ceil((g.l1LockUntil - Date.now()) / 1000) : 0;
    return json(res, 200, { level1: unlockState.level1, level2: unlockState.level2, l1LockRemainingSec: lockLeft, devRemaining: (dc && dc.remaining !== undefined) ? dc.remaining : null });
  });
  on('POST', '/api/devgate/verify', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const now = Date.now();
        const gate = rootConfig.gate || (rootConfig.gate = { l1Fails: 0, l1LockUntil: 0, l1LockCount: 0 });
        const o = JSON.parse(body || '{}');
        const lv = Number(o.level) === 2 ? 2 : 1;
        // 一级锁死(限时阶梯, 落盘): 锁定期内连正确密码也拒; L2 开发者密码不受影响(备用钥匙)
        if (lv === 1 && gate.l1LockUntil && now < gate.l1LockUntil) {
          return json(res, 423, { ok: false, error: '一级密码已锁定', lockRemainingSec: Math.ceil((gate.l1LockUntil - now) / 1000) });
        }
        // 简单防爆破: 失败次数 10 次/10 秒 节流(本地进程本可读配置文件, 这里防自动化脚本)
        gateFails = (gateFails || []).filter(function (t2) { return now - t2 < 10000; });
        // 锁死期间 L2(开发者备用钥匙)不受普通节流影响; 平时仍按 10次/10秒 节流
        if (gateFails.length >= 10 && !(lv === 2 && gate.l1LockUntil && now < gate.l1LockUntil)) return json(res, 429, { ok: false, error: '尝试过于频繁, 请稍后再试' });
        if (lv === 2) {
          if (!rootConfig.devchain) {
            try {
              const cur = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
              if (cur && cur.devchain) rootConfig.devchain = cur.devchain;
            } catch(e){noteFail('端口体检',e);}
          }
          const r = devgate.verifyDev(o.code, rootConfig.devchain);
          if (!r.ok) { gateFails.push(Date.now()); return json(res, 400, { ok: false, error: r.reason }); }
          rootConfig.devchain = r.newState;
          // L2 是备用钥匙: 成功即清零一级锁死状态
          gate.l1Fails = 0; gate.l1LockUntil = 0; gate.l1LockCount = 0;
          persist();
          unlockState.level1 = true;
          unlockState.level2 = true;
          return json(res, 200, { ok: true, level1: true, level2: true });
        }
        if (!devgate.verifyL1(o.code, rootConfig.level1Password)) {
          gateFails.push(Date.now());
          gate.l1Fails = (gate.l1Fails || 0) + 1;
          if (gate.l1Fails >= 10) {
            // 阶梯锁死: 第 1 次锁 5 分钟, 第 2 次 30 分钟, 之后 24 小时(落盘, 重启不清零)
            gate.l1LockCount = (gate.l1LockCount || 0) + 1;
            const mins = gate.l1LockCount === 1 ? 5 : (gate.l1LockCount === 2 ? 30 : 1440);
            gate.l1LockUntil = Date.now() + mins * 60000;
            gate.l1Fails = 0;
            persist();
            return json(res, 423, { ok: false, error: '一级密码已锁定', lockRemainingSec: mins * 60 });
          }
          persist();
          return json(res, 400, { ok: false, error: '密码不正确或未注册' });
        }
        gate.l1Fails = 0; gate.l1LockUntil = 0; gate.l1LockCount = 0;
        persist();
        unlockState.level1 = true;
        return json(res, 200, { ok: true, level1: unlockState.level1, level2: unlockState.level2 });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/security', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const hasPs = !!(o.pluginsSecurity && typeof o.pluginsSecurity === 'object');
        const hasOther = Object.keys(o).some(function (k) { return k !== 'pluginsSecurity'; });
        // 提示词防线等一级字段仍一级; 插件安全策略 0 级可"单向收紧 + 恢复默认"(条目 98 用户拍板)
        if (hasOther && !unlockState.level1) return json(res, 403, { ok: false, error: '需要一级密码解锁' });
        if (hasPs) {
          rootConfig.plugins = rootConfig.plugins || {};
          const ps = rootConfig.plugins.security = Object.assign({}, PLUGIN_SEC_DEFAULTS, rootConfig.plugins.security || {});
          // 宽松 -> 严格 顺序; 0 级只允许向后收紧或回到默认值(默认 = 安全基线, 公开版无一级密码也不会被自己锁死)
          const ORDER = { networkPolicy: ['whitelist', 'localOnly', 'off'], processPolicy: ['consent', 'deny'], fsWritePolicy: ['declared', 'sandbox', 'deny'], fsReadPolicy: ['declared', 'self', 'deny'], aiPolicy: ['allow', 'localOnly', 'off'] };
          for (const k of Object.keys(ORDER)) {
            if (o.pluginsSecurity[k] === undefined) continue;
            const v = o.pluginsSecurity[k];
            const list = ORDER[k];
            const idx = list.indexOf(v);
            if (idx < 0) return json(res, 400, { ok: false, error: '插件安全策略非法值: ' + k + '=' + v });
            if (!unlockState.level1) {
              const curIdx = list.indexOf(ps[k]);
              if (idx < curIdx && v !== PLUGIN_SEC_DEFAULTS[k]) return json(res, 403, { ok: false, error: '插件安全策略只能单向收紧: ' + k + ' 从 ' + ps[k] + ' 放宽到 ' + v + ' 需要一级密码解锁(恢复默认 ' + PLUGIN_SEC_DEFAULTS[k] + ' 除外)' });
            }
            ps[k] = v;
          }
        }
        let sec = null;
        if (hasOther) {
          rootConfig.ocrtl = rootConfig.ocrtl || {};
          sec = rootConfig.ocrtl.security = rootConfig.ocrtl.security || {};
          if (o.promptDefense !== undefined) sec.promptDefense = o.promptDefense !== false;
          if (o.jsonMode !== undefined) sec.jsonMode = o.jsonMode !== false;
          if (o.outputSanitize !== undefined) sec.outputSanitize = o.outputSanitize !== false;
          if (o.extraPrompt !== undefined) sec.extraPrompt = String(o.extraPrompt || '').slice(0, 2000);
          if (Array.isArray(o.addWords)) {
            sec.blockWords = sec.blockWords && sec.blockWords.length ? sec.blockWords : DEFAULT_BLOCK_WORDS.slice();
            for (const w of o.addWords) { const s = String(w).trim(); if (s && sec.blockWords.indexOf(s) < 0) sec.blockWords.push(s); }
          }
        }
        persist();
        return json(res, 200, { ok: true, security: sec, pluginsSecurity: effPluginSec() });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/security-words', function (req, res, url) {
    if (!unlockState.level2) return json(res, 403, { ok: false, error: '需要开发者密码解锁' });
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        rootConfig.ocrtl = rootConfig.ocrtl || {};
        const sec = rootConfig.ocrtl.security = rootConfig.ocrtl.security || {};
        if (Array.isArray(o.words)) sec.blockWords = o.words.map(function (s) { return String(s).trim(); }).filter(Boolean);
        if (o.resetDefaults === true) sec.blockWords = DEFAULT_BLOCK_WORDS.slice();
        persist();
        return json(res, 200, { ok: true, blockWords: sec.blockWords || DEFAULT_BLOCK_WORDS });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/swearfilter', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        // 开关 = 零级; 加词 = 一级
        if (Array.isArray(o.addWords) && !unlockState.level1) return json(res, 403, { ok: false, error: '需要一级密码解锁' });
        rootConfig.chatbox = rootConfig.chatbox || {};
        rootConfig.chatbox.swearFilter = rootConfig.chatbox.swearFilter || {};
        if (o.enabled !== undefined) rootConfig.chatbox.swearFilter.enabled = o.enabled === true;
        if (Array.isArray(o.addWords)) {
          const wf = rootConfig.chatbox.swearFilter;
          wf.words = wf.words && wf.words.length ? wf.words : swearfilter.DEFAULTS.slice();
          for (const w of o.addWords) { const s = String(w).trim(); if (s && wf.words.indexOf(s) < 0) wf.words.push(s); }
        }
        persist();
        return json(res, 200, { ok: true, swearFilter: rootConfig.chatbox.swearFilter });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/swearfilter-words', function (req, res, url) {
    if (!unlockState.level2) return json(res, 403, { ok: false, error: '需要开发者密码解锁' });
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        rootConfig.chatbox = rootConfig.chatbox || {};
        rootConfig.chatbox.swearFilter = rootConfig.chatbox.swearFilter || {};
        if (Array.isArray(o.words)) {
          rootConfig.chatbox.swearFilter.words = o.words.map(function (s) { return String(s).trim(); }).filter(Boolean);
        }
        if (o.resetDefaults === true) rootConfig.chatbox.swearFilter.words = swearfilter.DEFAULTS.slice();
        persist();
        return json(res, 200, { ok: true, swearFilter: rootConfig.chatbox.swearFilter });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('GET', '/api/logs', function (req, res, url) {
    return json(res, 200, { lines: logger.tail(Number(url.searchParams.get('tail')) || 200) });
  });
  // 硬件加速档位(桌面壳在 ready 之前读同一个字段决定开关, 所以这里只负责"存", 生效要重启)
  on('POST', '/api/desktop/hw-accel', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const m = String(o.mode || '').toLowerCase();
        if (m !== 'auto' && m !== 'decode' && m !== 'off') return json(res, 400, { ok: false, error: 'mode 必须是 auto / decode / off' });
        rootConfig.desktop = rootConfig.desktop || {};
        rootConfig.desktop.hardwareAcceleration = m;
        try { delete rootConfig.desktop.softwareVideoDecode; } catch (e) {}   // 旧键退场, 免得两个开关打架
        persist();
        return json(res, 200, { ok: true, mode: m, active: (process.env.VRCB_HW_MODE || 'unknown'), restartRequired: true });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/desktop/console', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        rootConfig.desktop = rootConfig.desktop || {};
        rootConfig.desktop.showConsole = o.visible !== false;
        persist();
        const cwRes = setConsoleVisible(rootConfig.desktop.showConsole);
        const done = function (info) { return json(res, 200, { ok: true, showConsole: rootConfig.desktop.showConsole, note: (info && (info.note || info.error)) || '' }); };
        if (cwRes && typeof cwRes.then === 'function') return cwRes.then(done, function (e) { return json(res, 200, { ok: true, showConsole: rootConfig.desktop.showConsole, note: '窗口操作失败: ' + e.message }); });
        return done(null);
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/desktop/quit', function (req, res, url) {
    json(res, 200, { ok: true });
    if (onQuit) return setTimeout(function () { try { onQuit(); } catch (e) { logger.error('退出失败: ' + e.message); process.exit(0); } }, 300);
    return setTimeout(function () {
      try {
        if (process.env.VRCB_EMBEDDED === '1') require('electron').app.quit();
        else process.exit(0);
      } catch (e) { process.exit(0); }
    }, 300);
  });
  on('POST', '/api/desktop/restart', function (req, res, url) {
    json(res, 200, { ok: true });
    // 重启前先走统一退出: 否则新进程可能抢不到端口, 被端口回退推到别的端口,
    // 而桌面壳还指向旧端口 → 白屏(M-20260911-07 与 M-20260911-08 的组合问题)
    const relaunch = function () {
      try {
        if (process.env.VRCB_EMBEDDED === '1') {
          require('electron').app.relaunch();
          require('electron').app.exit(0);
        } else {
          spawn(process.execPath, [path.join(__dirname, '..', 'main.js')], { cwd: projectRoot, stdio: 'inherit', detached: true }).unref();
          process.exit(0);
        }
      } catch (e) { process.exit(0); }
    };
    if (onRestart) return setTimeout(function () { try { onRestart(relaunch); } catch (e) { logger.error('重启失败: ' + e.message); relaunch(); } }, 300);
    return setTimeout(relaunch, 300);
  });
  on('POST', '/api/devdocs/open', function (req, res, url) {
    try {
      const dir = path.join(projectRoot, '开发者文档');
      if (process.env.VRCB_EMBEDDED === '1') {
        // 桌面版: 用 Electron 原生 API 打开资源管理器(可靠, 窗口会前置)
        try { require('electron').shell.openPath(dir); } catch(e2){noteFail('/api/devdocs/open',e2);}
      } else {
        // 纯 Node 版: cmd /c start 打开文件夹
        spawn('cmd.exe', ['/c', 'start', '', dir], { windowsHide: true, detached: true }).unref();
      }
      return json(res, 200, { ok: true, dir: dir });
    } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
  });
  // 桌面壳的 GPU 状态(M-20260927-07): 排查"彩蛋视频每几秒卡一下"时必须知道**运行中的壳**走的是硬件还是软件解码 ——
  // 网页版(纯 Node)没有 Electron 栈, 直接回 available:false。只读、不含任何凭据。
  function shellGpuStatus() {
    try {
      const el = require('electron');
      if (el && typeof el === 'object' && el.app && typeof el.app.getGPUFeatureStatus === 'function') {
        const st = el.app.getGPUFeatureStatus() || {};
        return { available: true, platform: process.platform, featureStatus: st, software: String(st.video_decode || '').indexOf('software') >= 0 || String(st.gpu_compositing || '').indexOf('software') >= 0 };
      }
      return { available: false, reason: '非 Electron 模式(网页版没有 GPU 栈)' };
    } catch (e) { return { available: false, reason: '读取 Electron GPU 状态失败: ' + e.message }; }
  }
  // 播放期性能取证(M-20260927-07): GET 取报告(同时落盘 logs/perf-*.json); POST 收页面端送回的 <video> 证据
  on('GET', '/api/diag/perf', function (req, res, url) {
    let d = null;
    try { d = require('../diagperf'); } catch (e) { return json(res, 200, { ok: false, error: '取证模块不可用: ' + e.message }); }
    const rep = d.report();
    try { if (rep && rep.report && composer && composer.sources) { rep.report.sources = composer.sources.map(function (s) { return { id: s.id, enabled: !!s.enabled, intervalMs: s.intervalMs, priority: s.priority, pollError: s._pollError || null }; }); } } catch (e) {}
    return json(res, 200, rep);
  });
  on('POST', '/api/diag/perf', function (req, res, url) {
    return readBody(req, function (body) {
      let d = null;
      try { d = require('../diagperf'); } catch (e) { return json(res, 200, { ok: false, error: '取证模块不可用: ' + e.message }); }
      try {
        const o = JSON.parse(body || '{}');
        if (o && o.arm) return json(res, 200, d.arm(o.arm));   // 手动续航: POST {"arm":300}
        return json(res, 200, d.clientReport(o));
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  // ===== 输入触发器(M-20260928-01, F-20260925-02 切片 1) =====
  // 只监听 VRChat 回传的 OSC 参数(不发送任何东西), 把「握拳/松开」这类动作变成 开始说话/发送/取消。
  on('GET', '/api/triggers', function (req, res, url) {
    if (!triggerEngine) return json(res, 200, { ok: false, error: '触发器模块不可用(非标准启动)' });
    return json(res, 200, Object.assign({ ok: true, asr: dictation ? dictation.status() : null }, triggerEngine.status()));
  });
  on('POST', '/api/triggers', function (req, res, url) {
    return readBody(req, function (body) {
      if (!triggerEngine) return json(res, 200, { ok: false, error: '触发器模块不可用(非标准启动)' });
      try {
        const o = JSON.parse(body || '{}');
        const st = triggerEngine.apply(o);
        // 嵌套对象必须深合并(2026-09-28 踩坑): 之前直接 Object.assign 把整个 asr 段换成补丁,
        // 于是 {mineOnly:true} 一提交就把 enabled/engine 丢掉 -> 引擎还在听, 但主进程读不到开关 -> "只有第一次好用"。
        const patch = Object.assign({}, o);
        if (patch.asr !== undefined) patch.asr = Object.assign({}, (rootConfig.triggers && rootConfig.triggers.asr) || {}, patch.asr);
        rootConfig.triggers = Object.assign({}, rootConfig.triggers || {}, patch);
        if (patch.asr !== undefined && dictation) dictation.apply(patch.asr);
        persist();
        return json(res, 200, Object.assign({ ok: true, asr: dictation ? dictation.status() : null }, st));
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/triggers/learn', function (req, res, url) {
    return readBody(req, function (body) {
      if (!triggerEngine) return json(res, 200, { ok: false, error: '触发器模块不可用(非标准启动)' });
      try {
        const o = JSON.parse(body || '{}');
        const st = o.stop ? triggerEngine.learnStop() : triggerEngine.learnStart(o.seconds);
        return json(res, 200, Object.assign({ ok: true }, st));
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  // 自测入口: 不走网络直接喂一条参数变化(控制台"测试一次"按钮用; 只在本机可达)
  on('POST', '/api/triggers/simulate', function (req, res, url) {
    return readBody(req, function (body) {
      if (!triggerEngine) return json(res, 200, { ok: false, error: '触发器模块不可用(非标准启动)' });
      try {
        const o = JSON.parse(body || '{}');
        if (!o.param) return json(res, 400, { ok: false, error: 'param 为空' });
        return json(res, 200, Object.assign({ ok: true }, triggerEngine.inject(o.param, o.value)));
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  // ===== 动作输出(反向 OSC, F-20260928-01 切片 1)=====
  // 只驱动本机玩家; 默认关闭, 外部软件调用还要单独开 allowLocalApi; 轴/按钮一律自动复位。
  // ===== 内置输入法(拼音 -> 候选词, F-20260925-02 P2-a)=====
  // 零级: 只本机; 覆盖层键盘与网页都调它, 候选排序统一在这里, 不依赖系统输入法。
  on('GET', '/api/pinyin', function (req, res, url) {
    if (!ime) return json(res, 200, { ok: false, error: '输入法引擎不可用(非标准启动)' });
    if (typeof ime.kickWarmup === 'function') ime.kickWarmup();   // 首次输入才加载整句引擎(不再阻塞启动)
    try {
      const keys = url.searchParams.get('keys') || '';
      const n = Number(url.searchParams.get('n') || 7);
      // t9=1: 走九键(数字串按前缀匹配), 见 F-20260929-04; 默认仍是全拼
      const t9 = url.searchParams.get('t9') === '1';
      let list = t9 ? ime.t9Candidates(keys, n) : ime.candidates(keys, n);
      // lang: 界面语言是繁體时把候选转成繁体(见 F-20260929-05); 简体/英文不转换
      const lang = String(url.searchParams.get('lang') || '');
      const tw = /^(zh-)?(tw|hant|hk|mo)$/i.test(lang);
      if (tw) list = ime.toTW(list);
      return json(res, 200, { ok: true, keys: keys, t9: t9, tw: tw, candidates: list });
    } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  });
  on('POST', '/api/pinyin/learn', function (req, res, url) {
    return readBody(req, function (body) {
      if (!ime) return json(res, 200, { ok: false, error: '输入法引擎不可用(非标准启动)' });
      if (typeof ime.kickWarmup === 'function') ime.kickWarmup();
      try {
        const o = JSON.parse(body || '{}');
        const r = ime.learn(o.word);
        return json(res, r.ok ? 200 : 400, r);
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  // ===== 动作播放(F-20260929-01 路线 B) =====
  // 只播 assets/motions 下的 .vmd; 目标是 VMT(默认 127.0.0.1:39570)。仅本机。
  on('GET', '/api/mocap', function (req, res, url) {
    if (!mocap) return json(res, 200, { ok: false, error: '动作服务不可用(非标准启动)' });
    try { return json(res, 200, mocap.status()); } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  });
  on('POST', '/api/mocap', function (req, res, url) {
    return readBody(req, function (body) {
      if (!mocap) return json(res, 200, { ok: false, error: '动作服务不可用(非标准启动)' });
      let o = {};
      try { o = JSON.parse(body || '{}'); } catch (e) { return json(res, 400, { ok: false, error: 'BAD_JSON' }); }
      const act = String(o.action || '');
      if (act === 'start') {
        mocap.start(o.file, { port: o.port, hz: o.hz }).then(function (r) {
          if (r && r.ok) logger.info("[动作] 开始播放 " + r.file + " (" + r.durationSec.toFixed(1) + " 秒 -> " + r.port + ")");
          else logger.warn("[动作] 启动失败: " + ((r && r.error) || "未知"));
          json(res, r && r.ok ? 200 : 400, r);
        }).catch(function (e) { json(res, 500, { ok: false, error: String(e.message) }); });
        return;
      }
      if (act === 'stop') { const r = mocap.stop('手动停止'); logger.info('[动作] 已停止'); return json(res, 200, r); }
      if (act === 'hold') {
        // 定住不动(校准全身追踪用): 复用播放器实例但如果没在播就先起一个
        const r = mocap.hold ? mocap.hold(o.sec) : { ok: false, error: '不支持' };
        return json(res, r.ok ? 200 : 400, r);
      }
      return json(res, 400, { ok: false, error: 'UNKNOWN_ACTION' });
    });
  });
  // 词库迁移(F-20260929-03 切片 3): 状态 + 导入(只本机; 数据只落本地 logs/)
  on('GET', '/api/pinyin/dict', function (req, res, url) {
    if (!ime) return json(res, 200, { ok: false, error: '输入法引擎不可用(非标准启动)' });
    try { return json(res, 200, ime.dictStatus()); } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
  });
  on('POST', '/api/pinyin/import', function (req, res, url) {
    return readBody(req, function (body) {
      if (!ime) return json(res, 200, { ok: false, error: '输入法引擎不可用(非标准启动)' });
      let o = {};
      try { o = JSON.parse(body || '{}'); } catch (e) { return json(res, 400, { ok: false, error: 'BAD_JSON' }); }
      if (o.clear === true) { try { return json(res, 200, ime.userDict.clear()); } catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); } }
      const text = String(o.text || '');
      if (!text.trim()) return json(res, 400, { ok: false, error: "EMPTY" });
      if (text.length > 8388608) return json(res, 413, { ok: false, error: "TOO_LARGE" });
      try { const r = ime.importUserDict(text, String(o.source || '').slice(0, 80) || 'import'); return json(res, r.ok ? 200 : 400, r); }
      catch (e) { return json(res, 500, { ok: false, error: String(e.message) }); }
    });
  });
  on('GET', '/api/actions', function (req, res, url) {
    if (!actionSender) return json(res, 200, { ok: false, error: '动作模块不可用(非标准启动)' });
    return json(res, 200, Object.assign({ ok: true }, actionSender.status()));
  });
  on('POST', '/api/actions', function (req, res, url) {
    return readBody(req, function (body) {
      if (!actionSender) return json(res, 200, { ok: false, error: '动作模块不可用(非标准启动)' });
      try {
        const o = JSON.parse(body || '{}');
        if (!o.action) return json(res, 400, { ok: false, error: 'action 为空' });
        // 走 HTTP 进来的都算"外部软件调用" -> 必须显式打开 allowLocalApi
        const r = actionSender.send(o.action, { value: o.value, holdMs: o.holdMs, hold: o.hold, external: true });
        return json(res, r.ok ? 200 : (r.code || 400), r);
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/actions/release', function (req, res, url) {
    if (!actionSender) return json(res, 200, { ok: false, error: '动作模块不可用(非标准启动)' });
    return json(res, 200, Object.assign({ ok: true }, actionSender.resetAll('接口调用')));
  });
  on('GET', '/api/diagnose', function (req, res, url) {
    return diagnose({ config: rootConfig, composer: composer }).then(function (r) { return portCheck({ force: true }).then(function (pc) { r.ports = pc; r.gpu = shellGpuStatus(); r.hwAccel = { mode: hwAccelMode(), active: (process.env.VRCB_HW_MODE || 'unknown(非桌面壳)') }; json(res, 200, r); }); }).catch(function (e) { json(res, 500, { ok: false, error: String(e.message) }); });
  });
  on('POST', '/api/autostart', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const on = !!o.enabled;
        const r = setAutostart(on, opts.projectDir, logger);
        if (r.ok) { rootConfig.autostart = on; persist(); }
        return json(res, r.ok ? 200 : 500, r);
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/sources', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const src = composer.sources.find(function (s) { return s.id === o.id; });
        if (!src) return json(res, 404, { ok: false, error: '未知数据源: ' + o.id });
if (o.enabled !== undefined) {
src.enabled = !!o.enabled;
if (typeof src.setEnabled === 'function') src.setEnabled(!!o.enabled);   // 媒体助手: 关掉就真的杀 Python, 打开才启动(2026-12-20)
if (rootConfig.sources[src.id]) rootConfig.sources[src.id].enabled = !!o.enabled;
}
        if (o.priority !== undefined) {
          const p = Math.min(999, Math.max(-999, Math.round(Number(o.priority) || 0)));
          src.priority = p;
          rootConfig.sources = rootConfig.sources || {};
          if (rootConfig.sources[src.id]) rootConfig.sources[src.id].priority = p;
        }
        // LiveTranslate 语音字幕显示选项(2026-12-22): 原文 / 原文语种。即时作用于字幕源, 同时持久化到 config.json。
        let ltDisplay = null;
        if (src.id === 'livetranslate') {
          rootConfig.sources = rootConfig.sources || {};
          rootConfig.sources.livetranslate = rootConfig.sources.livetranslate || {};
          const patch = {};
          if (o.showOriginal !== undefined) { src.showOriginal = !!o.showOriginal; rootConfig.sources.livetranslate.showOriginal = !!o.showOriginal; patch.showOriginal = !!o.showOriginal; }
          if (o.showLang !== undefined) { src.showLang = !!o.showLang; rootConfig.sources.livetranslate.showLang = !!o.showLang; patch.showLang = !!o.showLang; }
          if (o.fastMode !== undefined) { src.fastMode = !!o.fastMode; rootConfig.sources.livetranslate.fastMode = !!o.fastMode; patch.fastMode = !!o.fastMode; }
          if (Object.keys(patch).length && typeof src.setOptions === 'function') src.setOptions(patch);
          ltDisplay = { showOriginal: !!src.showOriginal, showLang: !!src.showLang, fastMode: !!src.fastMode };
        }
        persist();
        return json(res, 200, Object.assign({ ok: true, id: src.id, enabled: src.enabled, priority: src.priority }, ltDisplay || {}));
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
    // ===== 网络端口(零级, 无需密码; POST 统一走顶部跨站守卫) =====
  on('GET', '/api/config/export', function (req, res, url) {
    if (needL1(res)) return;
    return json(res, 200, { ok: true, filename: 'VRCLiveBoard-config-' + new Date().toISOString().slice(0, 10) + '.json', config: rootConfig });
  });
  on('POST', '/api/config/import', function (req, res, url) {
    if (needL1(res)) return;
    return readBody(req, function (body) {
      try {
        const o = require('../configio').safeParse(body || '{}');
        // 兼容两种形状: 控制台导出的信封 {ok,filename,config} 与用户直接拖进来的裸 config.json
        const cfg = (o && typeof o === 'object' && o.config && typeof o.config === 'object') ? o.config : o;
        if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return json(res, 400, { ok: false, error: '无效配置' });
        // 必须长得像真配置: 至少一个核心段, 且它必须是**对象**(数组不算)。
        // 控制台 GET /api/config 返回的是扁平视图(sources 是数组), 拿它当导入源会顶掉配置段(M-20260911-06)
        const coreObj = ['web', 'osc', 'chatbox', 'sources'].some(function (k) { return cfg[k] && typeof cfg[k] === 'object' && !Array.isArray(cfg[k]); });
        if (!coreObj) return json(res, 400, { ok: false, error: '无效配置(缺少核心字段)' });
        // 导入前先把当前配置留档 config.json.bak, 防止编码损坏后无回滚
        try { fs.writeFileSync(configPath + '.bak', fs.readFileSync(configPath)); } catch(e){noteFail('网络端口(零级, 无需密码; P',e);}
        // 必须同时更新内存: 只写文件的话, 之后任何一次 persist() 都会用旧内存把导入结果覆盖掉(M-20260911-06)
        require('../configio').applyInPlace(rootConfig, cfg);
        if (!persist()) return json(res, 500, { ok: false, error: '配置写入失败' });
        logger.info('配置已从控制台导入并应用(重启后完全生效)');
        return json(res, 200, { ok: true, needRestart: true });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
    // 前端错误上报(诊断用): 页面 JS 报错写进日志, 便于远程排障
  on('POST', '/api/fe-err', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        logger.warn('[前端] ' + String(o.msg || '未知错误') + (o.line ? ' @line ' + o.line : '') + (o.ua ? ' | ' + String(o.ua).slice(0, 80) : ''));
      } catch(e){noteFail('/api/fe-err',e);}
      return json(res, 200, { ok: true });
    });
  });
  on('GET', '/api/ports', function (req, res, url) {
    const oscCfg = rootConfig.osc || {};
    return json(res, 200, {
      web: { configured: webCfg.port, actual: actualWebPort, host: webCfg.host },
      osc: { host: oscCfg.host || '127.0.0.1', port: oscCfg.port || 9000 },
      oscIn: { port: (rootConfig.oscIn && rootConfig.oscIn.port) || 9001 }
    });
  });
  on('POST', '/api/ports/osc', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const p = Math.round(Number(o.port));
        if (!(p >= 1 && p <= 65535)) return json(res, 400, { ok: false, error: '端口需在 1-65535' });
        rootConfig.osc = rootConfig.osc || {};
        rootConfig.osc.port = p;
        persist();
        if (!oscSender) return json(res, 200, { ok: true, port: p, applied: false, note: '已保存, 重启后生效' });
        return oscSender.setRemote(rootConfig.osc.host, p).then(function (r) {
          if (r && r.ok) { logger.info('OSC 发送端口已热切换为 ' + p + '(无需重启)'); return json(res, 200, { ok: true, port: p, applied: true }); }
          return json(res, 500, { ok: false, error: (r && r.error) || '切换失败' });
        });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('POST', '/api/ports/web', function (req, res, url) {
    return readBody(req, function (body) {
      try {
        const o = JSON.parse(body || '{}');
        const p = Math.round(Number(o.port));
        if (!(p >= 1 && p <= 65535)) return json(res, 400, { ok: false, error: '端口需在 1-65535' });
        rootConfig.web.port = p;
        persist();
        return json(res, 200, { ok: true, port: p, needRestart: true });
      } catch (e) { return json(res, 400, { ok: false, error: String(e.message) }); }
    });
  });
  on('GET', '/api/ports/check', function (req, res, url) {
    const fresh = url && url.searchParams && url.searchParams.get('fresh') === '1';
    return portCheck({ force: fresh }).then(function (r) { json(res, 200, r); }).catch(function (e) { json(res, 500, { ok: false, error: String(e.message) }); });
  });
    // 健康总览: 一次返回控制台需要的一屏体检数据(零级)
  on('GET', '/api/health', function (req, res, url) {
    const fresh = url && url.searchParams && url.searchParams.get('fresh') === '1';
    return portCheck({ force: fresh }).then(async function (pc) {
      let pkgV = 'unknown';
      try { pkgV = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')).version; } catch(e){noteFail('/api/health',e);}
      let ltFound = false; try { const lt = getLtStatus(rootConfig.ocrtl || {}); ltFound = !!(lt && lt.found); } catch(e){noteFail('/api/health',e);}
      let py = null; try { py = await resolvePythonAsync(projectRoot); } catch(e){noteFail('/api/health',e);}
      const pls = pluginManager ? pluginManager.entries : [];
      return json(res, 200, {
        version: pkgV,
        web: { host: webCfg.host, configured: webCfg.port, actual: actualWebPort },
        osc: { host: (rootConfig.osc || {}).host || '127.0.0.1', port: (rootConfig.osc || {}).port || 9000 },
        udp9000: pc.udp9000,
        vrc: pc.vrc,
        deps: { python: !!py, livetranslate: ltFound },
        plugins: { total: pls.length, enabled: pls.filter(function (e2) { return e2.enabled; }).length, errors: pls.filter(function (e2) { return e2.error; }).length }
      });
    }).catch(function (e) { json(res, 500, { ok: false, error: String(e.message) }); });
  });

  return {
    start: function () {
      return new Promise(function (resolve, reject) {
        let port = webCfg.port;
        let attempts = 0;
        function tryListen() {
          server.once('error', function (e) {
            if (e.code === 'EADDRINUSE' && attempts < 10) { attempts++; port++; logger.warn('端口 ' + (port - 1) + ' 被占用,改用 ' + port); tryListen(); }
            else reject(e);
          });
          server.listen(port, webCfg.host, function () {
            actualWebPort = port;
            if (port !== webCfg.port) logger.warn('网页控制台: http://' + webCfg.host + ':' + port + '(原端口 ' + webCfg.port + ' 被占用)');
            else logger.info('网页控制台: http://' + webCfg.host + ':' + port);
            resolve(port);
          });
        }
        tryListen();
      });
    },
    // 退出时排空 keep-alive 连接(M-20260911-36): 只 close 的话, 桌面壳持有的 keep-alive 连接会让回调迟迟不触发,
    // 每次退出都要靠 main.js 的 1.5s 竞态兜底(白等一秒半)
    stop: function () { return new Promise(function (r) { try { if (server.closeAllConnections) server.closeAllConnections(); } catch (e) {} server.close(r); }); }
  };
}
module.exports = { createServer };
