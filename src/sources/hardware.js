'use strict';
const { execFile } = require('child_process');
const os = require('os');

function smi() {
  return new Promise(function (resolve) {
    let done = false;
    const finish = function (v) { if (!done) { done = true; resolve(v); } };
    try {
      execFile('nvidia-smi', ['--query-gpu=temperature.gpu,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], { timeout: 4000, windowsHide: true }, function (err, stdout) {
        if (err || !stdout) return finish(null);
        const line = String(stdout).trim().split(/\r?\n/)[0];
        const p = line.split(',').map(function (s) { return s.trim(); });
        if (p.length < 4) return finish(null);
        finish({ temp: Math.round(Number(p[0])), util: Math.round(Number(p[1])), memUsedMb: Math.round(Number(p[2])), memTotalMb: Math.round(Number(p[3])) });
      });
    } catch (e) { finish(null); }
    setTimeout(function () { finish(null); }, 5000);
  });
}
function fmtK(v) {
  if (!v && v !== 0) return '--';
  const k = Number(v) / 1024;
  return k >= 1024 ? (k / 1024).toFixed(1) + 'M' : k.toFixed(0) + 'K';
}
// 网络计数: systeminformation.networkStats() 在 Windows 内部会同步执行 netstat/ipconfig, 本机实测单次
// 19.5 秒且阻塞事件循环 8.7 秒; 它对每 5 秒的变量刷新是灾难。改走异步 netstat -e 的总字节计数(实测 161ms,
// 不阻塞), 用两次采样的差值算速率。内存直接用 os.totalmem/freemem, 不再调 4 秒的 si.mem()。
let netPrev = null;
function netCounters() {
  return new Promise(function (resolve) {
    try {
      execFile('netstat.exe', ['-e'], { timeout: 4000, windowsHide: true }, function (err, stdout) {
        if (err || !stdout) return resolve(null);
        const lines = String(stdout).split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const m = /^\s*(?:Bytes|字节|位元組)\s+(\d+)\s+(\d+)\s*$/i.exec(lines[i]);
          if (m) return resolve({ rx: Number(m[1]), tx: Number(m[2]) });
        }
        resolve(null);
      });
    } catch (e) { resolve(null); }
  });
}
async function netSpeed() {
  const c = await netCounters();
  if (!c) return null;
  const now = Date.now();
  const prev = netPrev;
  netPrev = { rx: c.rx, tx: c.tx, at: now };
  if (!prev || now <= prev.at || c.rx < prev.rx || c.tx < prev.tx) return null;
  const sec = (now - prev.at) / 1000;
  return { down: (c.rx - prev.rx) / sec, up: (c.tx - prev.tx) / sec };
}
// 采集分档 + 结果共用(M-20260927-07 第五轮): 轻量项(CPU/内存/显卡)保持 5 秒; 慢档(网络计数/CPU 温度)30 秒,
// 中间沿用上次的值; 且 4 秒内两个调用方(常驻变量刷新 + 硬件源)共用同一次采集。
// 2026-12-17: 再加 in-flight 合并 —— 本机单次采集曾耗时 20~40 秒, 原来的 5 秒刷新会同时叠出多份采集。
const TTL_SLOW_MS = 30000;
const cache = { at: 0, slowAt: 0, v: {} };
function mark(name, t0) { try { require('../diagperf').mark({ at: t0, name: name, ms: Date.now() - t0 }); } catch (e) {} }

async function collectNow(opts) {
  const now = Date.now();
  const shareMs = (opts && typeof opts.maxAgeMs === 'number') ? opts.maxAgeMs : 0;
  if (cache.at && now - cache.at < shareMs) return Object.assign({}, cache.v);
  // 懒加载: 本机实测从 Z: 网络盘 require systeminformation 需 28~68 秒。硬件源和页面变量都不需要时,
  // 启动阶段不加载它(2026-12-17); 真正启用硬件源时才付出这段一次性加载成本。
  const si = require('systeminformation');
  const v = Object.assign({}, cache.v);
  const slowDue = !cache.slowAt || (now - cache.slowAt) >= TTL_SLOW_MS;
  let t0 = Date.now();
  try { const c = await si.currentLoad(); v.cpu_util = Math.round(c.currentLoad); } catch (e) { v.cpu_util = '--'; }
  try { const total = os.totalmem(), free = os.freemem(); v.mem_used = ((total - free) / 1073741824).toFixed(1); v.mem_total = (total / 1073741824).toFixed(1); } catch (e) { v.mem_used = '--'; v.mem_total = '--'; }
  let g = null;
  try { g = await smi(); } catch (e) { g = null; }
  if (g) { v.gpu_temp = g.temp; v.gpu_util = g.util; v.gpu_mem = (g.memUsedMb / 1024).toFixed(1) + '/' + (g.memTotalMb / 1024).toFixed(0) + 'G'; }
  else { v.gpu_temp = '--'; v.gpu_util = '--'; v.gpu_mem = '--'; }
  mark('硬件采集:轻量档(CPU/内存/显卡)', t0);
  if (slowDue) {
    t0 = Date.now();
    try { const t = await si.cpuTemperature(); v.cpu_temp = (t && (t.main || t.max)) ? Math.round(t.main || t.max) : '--'; } catch (e) { v.cpu_temp = '--'; }
    try { const n = await netSpeed(); v.net_down = n ? fmtK(n.down) : '--'; v.net_up = n ? fmtK(n.up) : '--'; } catch (e) { v.net_down = '--'; v.net_up = '--'; }
    mark('硬件采集:慢档(网络计数/CPU 温度)', t0);
    cache.slowAt = Date.now();
  }
  cache.at = Date.now(); cache.v = v;
  return Object.assign({}, v);
}
let collectInflight = null;
function collect(opts) {
  if (collectInflight) return collectInflight;
  collectInflight = collectNow(opts).then(function (v) { collectInflight = null; return v; }, function (e) { collectInflight = null; throw e; });
  return collectInflight;
}
function createSource(config) {
  const s = { id: 'hardware', enabled: config.enabled !== false, priority: config.priority || 10, intervalMs: config.intervalMs || 5000, lastError: null };
  s.getText = async function (ctx) {
    const v = await collect({ maxAgeMs: 4000 });   // 与常驻变量刷新共用同一次采集(见 collect 注释)
    Object.assign(ctx.vars, v);
    return config.template;
  };
  return s;
}
module.exports = { createSource, collect };
