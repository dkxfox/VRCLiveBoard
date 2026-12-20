'use strict';
const { spawn } = require('child_process');
const path = require('path');
const { resolvePythonAsync, clearPythonCache } = require('../pyhelper');

function createSource(config, logger) {
  const s = { id: 'media', enabled: config.enabled !== false, priority: config.priority || 30, intervalMs: config.intervalMs || 2000, lastError: null, helperRunning: false, lastRaw: null };
  let latest = null;
  let latestAt = 0;
  let child = null;
  let restartTimer = null;
  let restartAttempts = 0;
  let startPromise = null;
  let startGen = 0;

  function usableTitle(title) {
    const s = String(title || '').trim();
    if (!s) return false;
    if (/^(app|file|https?|chrome|electron):\/\//i.test(s)) return false;
    if (/renderer\/index\.html|webcontentsid=|processGroupNS=|#\/screen-record/i.test(s)) return false;
    return true;
  }
  function clearRestart() {
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
  }
  function scheduleRestart() {
    if (!s.enabled || restartTimer) return;
    const delay = Math.min(60000, 2000 * Math.pow(2, Math.min(restartAttempts, 5)));
    restartAttempts++;
    restartTimer = setTimeout(function () { restartTimer = null; if (s.enabled) startHelper(); }, delay);
  }
  function stopHelper() {
    startGen++;
    clearRestart();
    const old = child;
    child = null;
    s.helperRunning = false;
    if (old) {
      try { old.removeAllListeners(); } catch (e) {}
      try { old.kill(); } catch (e) {}
    }
  }
  // 2026-12-20 性能修复:
  //  - 之前 createSource() 无条件 startHelper(), 即使 media.enabled=false 也常驻一个 Python(约 30–47MB)每 2 秒轮询 SMTC;
  //  - restart() 杀旧进程后立刻起新进程, 旧进程 exit 回调又把共享 child 置空并再排一个 5 秒重启 → 每次重启多留一个孤儿 Python;
  //  - resolvePython 同步阻塞启动; 现在改异步, 且禁用时不探测不启动。
  function startHelper() {
    if (!s.enabled || child || startPromise) return;
    const gen = ++startGen;
    startPromise = (async function () {
      let py = null;
      try { py = await resolvePythonAsync(path.join(__dirname, '..', '..')); } catch (e) {}
      if (gen !== startGen || !s.enabled || child) return;
      if (!py) { s.lastError = '媒体功能需要 Python(可在控制台"环境检测"一键安装便携版)'; return; }
      const script = path.join(__dirname, '..', 'helpers', 'smtc.py');
      let c = null;
      try {
        c = spawn(py, ['-u', script], { windowsHide: true, env: Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8' }) });
      } catch (e) { s.lastError = String(e.message); scheduleRestart(); return; }
      child = c;
      s.helperRunning = true;
      let buf = '';
      c.stdout.on('data', function (d) {
        if (child !== c) return;
        restartAttempts = 0;
        buf += d.toString('utf8');
        if (buf.length > 1048576) buf = buf.slice(-65536);   // 防异常长行/无换行输出把内存撑大
        let idx;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1);
          if (!line) continue;
          if (line.startsWith('{')) { s.lastRaw = line; }
          try { const o = JSON.parse(line); latest = (o && o.title && usableTitle(o.title)) ? o : null; latestAt = Date.now(); s.lastError = null; } catch (e) { /* 非 JSON 行, 忽略 */ }
        }
      });
      c.stderr.on('data', function () { /* 必须消费, 否则 stderr 管道写满会拖住 Python 助手 */ });
      c.on('error', function (e) { if (child !== c) return; s.lastError = 'SMTC 助手启动失败(需要 Python 与 winsdk): ' + e.message; });
      c.on('exit', function () {
        if (child !== c) return;
        child = null;
        s.helperRunning = false;
        if (s.enabled) scheduleRestart();
      });
    })().catch(function (e) { try { s.lastError = String(e && e.message || e); } catch (x) {} }).then(function () {
      startPromise = null;
      // 启动探测还在 await 时被 disable→enable 或 restart(): 这一代已作废, 由最新一代重新启动(否则会漏启)。
      if (gen !== startGen && s.enabled && !child) startHelper();
    });
  }

  s.setEnabled = function (on) {
    s.enabled = !!on;
    if (s.enabled) {
      if (!child) startHelper();
    } else {
      stopHelper();
      latest = null; latestAt = 0;
    }
  };
  s.restart = function () {
    clearPythonCache();
    stopHelper();
    latest = null; latestAt = 0; s.lastError = null; restartAttempts = 0;
    if (s.enabled) startHelper();
  };
  s.getText = async function (ctx) {
    if (!latest || Date.now() - latestAt > 6000) { ctx.vars.song = ''; ctx.vars.artist = ''; ctx.vars.album = ''; return null; }
    ctx.vars.song = latest.title; ctx.vars.artist = latest.artist || ''; ctx.vars.album = latest.album || '';
    return config.template;
  };
  s.stop = function () { s.enabled = false; stopHelper(); };
  if (s.enabled) startHelper();
  return s;
}
module.exports = { createSource };
