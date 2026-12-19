'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');

// VRChat 状态检测(2026-12-19 重做):
// 旧实现只解析 output_log 里的 "OSC enabled: True" / "of type OSC on 9000"。
// 但 VRChat 的 Settings → Debug → Logging 有 Full / Errors Only / Off；本机就是 Errors Only
// (注册表 LOGGING_ENABLED=0)，output_log 里只有 Error 行，于是 OSC 永远显示未开、
// 好友欢迎(vrclog)也收不到 OnPlayerJoined。
// 现在 OSC 状态以 VRChat 自带的 OSCQuery HTTP 服务为准：
//   ① 用 VRChat 进程 PID 找它在本机监听的 TCP 端口(每次启动随机，本机实测 13609)；
//   ② GET http://127.0.0.1:<port>/HOST_INFO，返回 NAME="VRChat-Client-…" 与 OSC_PORT(9000)；
//   ③ 有 HOST_INFO 就说明 OSC/OSCQuery 正在运行，完全不依赖日志级别。
// 日志只在 Logging=Full 时作为兼容兜底，并把 logFull 返回给 UI 提示“仅错误日志会让好友欢迎收不到事件”。
// 所有探测都是异步的；5 秒节拍 + 3 秒缓存，避免阻塞主线程(2026-09 卡顿修复的教训)。

function vrcDir() {
  return path.join(process.env.USERPROFILE || os.homedir(), 'AppData', 'LocalLow', 'VRChat', 'VRChat');
}
function newestLog(dir) {
  let best = null;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return null; }
  for (const n of names) {
    if (!/^output_log_.*\.txt$/.test(n)) continue;
    const p = path.join(dir, n);
    try {
      const st = fs.statSync(p);
      if (!best || st.mtimeMs > best.mtimeMs) best = { path: p, mtimeMs: st.mtimeMs };
    } catch (e) {}
  }
  return best;
}
function looksLikeFullLog(text) {
  // 与 vrclog 的 [Behaviour] 行同口径：Full 日志会有 Debug/Info/Log 级别；Errors Only 只有 Error。
  return /(?:^|\n)\d{4}\.\d{2}\.\d{2}[ \t]+\d{2}:\d{2}:\d{2}[ \t]+(?:Debug|Info|Log)[ \t]+-/.test(String(text || ''));
}

// 读盘缓存(沿用 M-20260927-07): 5 秒节拍里主进程 + 页面会各调一次，文件没变且不到 2 秒就复用。
let logState = { key: null, at: 0, value: null };
function readLogInfo() {
  const log = newestLog(vrcDir());
  if (!log) return { running: false, oscEnabled: null, oscPort: null, oscqueryPort: null, fresh: false, logFull: null, logPath: null };
  const key = log.path + '|' + log.mtimeMs;
  const now = Date.now();
  if (logState.key === key && logState.value && now - logState.at < 2000) return logState.value;
  const fresh = now - log.mtimeMs < 5 * 60 * 1000;
  let oscEnabled = null;
  let oscPort = null;
  let oscqueryPort = null;
  let logFull = false;
  try {
    const text = fs.readFileSync(log.path, 'utf8');
    logFull = looksLikeFullLog(text);
    let m;
    const reOsc = /OSC[:\s]*enabled[:\s=]*(true|false)/gi;
    while ((m = reOsc.exec(text)) !== null) oscEnabled = String(m[1]).toLowerCase() === 'true';
    const reP = /(?:of type\s+)?OSC on\s+(\d+)/gi;
    while ((m = reP.exec(text)) !== null) oscPort = Number(m[1]);
    const reQ = /(?:of type\s+)?OSCQuery on\s+(\d+)/gi;
    while ((m = reQ.exec(text)) !== null) oscqueryPort = Number(m[1]);
  } catch (e) {}
  const res = { running: fresh, oscEnabled: oscEnabled, oscPort: oscPort, oscqueryPort: oscqueryPort, fresh: fresh, logFull: logFull, logPath: log.path };
  logState = { key: key, at: now, value: res };
  return res;
}

// ---------- 异步探测: VRChat OSCQuery /HOST_INFO ----------
function runCmd(file, args, timeoutMs) {
  return new Promise(function (resolve) {
    execFile(file, args, { encoding: 'utf8', windowsHide: true, timeout: timeoutMs || 6000, maxBuffer: 2 * 1024 * 1024 }, function (err, stdout) {
      resolve({ err: err || null, stdout: String(stdout || '') });
    });
  });
}
function parseHostInfo(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const name = String(obj.NAME || '');
  const oscPort = Number(obj.OSC_PORT);
  if (!/vrchat/i.test(name) || !Number.isFinite(oscPort) || oscPort <= 0 || oscPort > 65535) return null;
  return { name: name, oscPort: oscPort, oscIp: String(obj.OSC_IP || ''), transport: String(obj.OSC_TRANSPORT || '') };
}
function httpGetJson(port, reqPath, timeoutMs) {
  return new Promise(function (resolve) {
    let done = false;
    function finish(v) { if (done) return; done = true; resolve(v); }
    let req = null;
    try {
      req = http.get({ host: '127.0.0.1', port: Number(port), path: reqPath, headers: { Accept: 'application/json', Connection: 'close' } }, function (res) {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', function (c) { raw += c; if (raw.length > 65536) { try { req.destroy(); } catch (e) {} finish(null); } });
        res.on('end', function () {
          if (res.statusCode !== 200) return finish(null);
          try { finish(JSON.parse(raw)); } catch (e) { finish(null); }
        });
        res.on('error', function () { finish(null); });
      });
      req.setTimeout(timeoutMs || 900, function () { try { req.destroy(); } catch (e) {} finish(null); });
      req.on('error', function () { finish(null); });
    } catch (e) { finish(null); }
  });
}
async function probeOscQuery(port, timeoutMs) {
  const p = Number(port);
  if (!Number.isInteger(p) || p <= 0 || p > 65535) return null;
  const j = await httpGetJson(p, '/HOST_INFO', timeoutMs || 900);
  const h = parseHostInfo(j);
  if (!h) return null;
  return Object.assign({ port: p }, h);
}

function parseTasklistPids(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const m = /^"([^"]+)","(\d+)"/.exec(raw.trim());
    if (m && /^VRChat\.exe$/i.test(m[1])) out.push(Number(m[2]));
  }
  return out;
}
function parseTcpListen(text) {
  const rows = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const p = raw.trim().split(/\s+/);
    if (p.length < 5 || p[0] !== 'TCP' || p[3] !== 'LISTENING') continue;
    const m = /:(\d+)$/.exec(p[1]);
    const pid = Number(p[p.length - 1]);
    if (m && pid > 0) rows.push({ local: p[1], port: Number(m[1]), pid: pid });
  }
  return rows;
}
async function listVrcPids() {
  const r = await runCmd('tasklist', ['/FI', 'IMAGENAME eq VRChat.exe', '/FO', 'CSV', '/NH'], 5000);
  const pids = parseTasklistPids(r.stdout);
  return { ok: !r.err || pids.length > 0, pids: pids };
}
async function discoverOscQuery(pids) {
  const r = await runCmd('netstat', ['-ano', '-p', 'tcp'], 6000);
  if (r.err && !r.stdout) return null;
  const ports = [];
  for (const row of parseTcpListen(r.stdout)) {
    if (pids.indexOf(row.pid) < 0) continue;
    if (ports.indexOf(row.port) < 0) ports.push(row.port);
  }
  if (!ports.length) return null;
  const found = await Promise.all(ports.map(function (p) {
    return probeOscQuery(p, 750).then(function (h) { return h ? Object.assign({}, h, { port: p }) : null; });
  }));
  return found.find(Boolean) || null;
}

// 纯日志兜底(无异步结果时给 getVrcStatus 用)
function fallbackStatus() {
  const li = readLogInfo();
  return { running: !!li.running, oscEnabled: li.oscEnabled, oscPort: li.oscPort, oscqueryPort: li.oscqueryPort, fresh: !!li.fresh, logFull: li.logFull, logPath: li.logPath, source: li.oscEnabled !== null ? 'log' : 'none', processRunning: null, checkedAt: Date.now() };
}

let latest = null;
let latestAt = 0;
let inflight = null;
let cachedOscPort = 0;
const STATUS_CACHE_MS = 3000;

async function doRefresh() {
  const logInfo = readLogInfo();
  let oscQ = null;
  if (cachedOscPort) {
    const h = await probeOscQuery(cachedOscPort, 850);
    if (h) oscQ = Object.assign({}, h, { port: cachedOscPort });
    else cachedOscPort = 0;
  }
  let procs = null;
  if (!oscQ) {
    procs = await listVrcPids();
    if (procs.pids.length) {
      const f = await discoverOscQuery(procs.pids);
      if (f) { cachedOscPort = f.port; oscQ = f; }
    }
  }
  const processRunning = oscQ ? true : (procs && procs.ok ? procs.pids.length > 0 : null);
  // 进程可见时以进程为准；tasklist 拿不到时才退回日志新鲜度(旧口径)。
  const running = processRunning === true || (processRunning === null && !!logInfo.fresh);
  let oscEnabled = null, oscPort = null, oscqueryPort = null, source = 'none';
  if (oscQ) {
    oscEnabled = true; oscPort = oscQ.oscPort; oscqueryPort = oscQ.port; source = 'oscquery';
  } else if (logInfo.oscEnabled !== null) {
    oscEnabled = logInfo.oscEnabled; oscPort = logInfo.oscPort; oscqueryPort = logInfo.oscqueryPort; source = 'log';
  } else {
    oscEnabled = running ? false : null;
  }
  return { running: running, oscEnabled: oscEnabled, oscPort: oscPort, oscqueryPort: oscqueryPort, fresh: !!logInfo.fresh, logFull: logInfo.logFull, logPath: logInfo.logPath, source: source, processRunning: processRunning, checkedAt: Date.now() };
}

function refreshVrcStatus(opts) {
  const force = !!(opts && opts.force);
  if (inflight) return inflight;
  if (!force && latest && Date.now() - latestAt < STATUS_CACHE_MS) return Promise.resolve(latest);
  const p = doRefresh().then(function (res) {
    latest = res; latestAt = Date.now(); inflight = null;
    return res;
  }).catch(function () {
    inflight = null;
    const fb = fallbackStatus();
    latest = fb; latestAt = Date.now();
    return fb;
  });
  inflight = p;
  return p;
}
function getVrcStatus() {
  if (latest) return latest;
  return fallbackStatus();
}

module.exports = {
  getVrcStatus: getVrcStatus,
  refreshVrcStatus: refreshVrcStatus,
  __parseHostInfo: parseHostInfo,
  __parseTcpListen: parseTcpListen,
  __parseTasklistPids: parseTasklistPids,
  __looksLikeFullLog: looksLikeFullLog,
  __probeOscQuery: probeOscQuery,
  __resetForTest: function () { latest = null; latestAt = 0; inflight = null; cachedOscPort = 0; logState = { key: null, at: 0, value: null }; }
};
