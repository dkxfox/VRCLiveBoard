'use strict';
const path = require('path');
const { execFileSync, execFile } = require('child_process');
const cache = new Map();
const inflight = new Map();
let generation = 0;
const POSITIVE_TTL_MS = 30 * 60 * 1000;
const NEGATIVE_TTL_MS = 5 * 60 * 1000;

// 解析可用的 Python(用于 SMTC 媒体助手):
// 1) 系统 python 且 winsdk 可用 -> python
// 2) 便携 .pydist/python.exe 且 winsdk 可用 -> 便携路径
// 3) 都没有 -> null(媒体功能降级, 控制台环境卡提示安装)
function resolvePython(projectRoot) {
  // 2026-12-17: 本机便携 Python 在 Z:, import winsdk 实测 18.8s、整个探测约 21.6s。
  // 原先 /api/env、/api/health、诊断、媒体启动每次都会同步重跑, 把主进程事件循环卡住 20s。
  // 结果按 (项目根目录) 缓存; 环境安装完成后由 media.restart() 清缓存重新探测。
  const key = String(projectRoot || '');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.value ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS)) return hit.value;
  let found = null;
  const candidates = ['python', path.join(projectRoot, '.pydist', 'python.exe')];
  for (const c of candidates) {
    try {
      const out = execFileSync(c, ['-c', 'import winsdk; print("ok")'], { timeout: 20000, windowsHide: true, encoding: 'utf8' });
      if (String(out).indexOf('ok') >= 0) { found = c; break; }
    } catch (e) { /* 下一个 */ }
  }
  cache.set(key, { value: found, at: Date.now() });
  return found;
}
function clearPythonCache() { cache.clear(); generation++; }
// 异步口径(2026-12-20): /api/env、/api/health、媒体助手启动都改走这里 —— 冷启动探测(便携 Python import winsdk
// 可能 3–20 秒)不再同步卡死主进程事件循环; 同一项目的并发探测合并; 结果仍与同步口径共享缓存。
function resolvePythonAsync(projectRoot) {
  const key = String(projectRoot || '');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.value ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS)) return Promise.resolve(hit.value);
  if (inflight.has(key)) return inflight.get(key);
  const myGen = generation;
  const run = function (cmd) {
    return new Promise(function (resolve) {
      try {
        execFile(cmd, ['-c', 'import winsdk; print("ok")'], { timeout: 20000, windowsHide: true, encoding: 'utf8' }, function (err, out) {
          resolve(!err && String(out || '').indexOf('ok') >= 0);
        });
      } catch (e) { resolve(false); }
    });
  };
  const p = (async function () {
    let found = null;
    for (const c of ['python', path.join(projectRoot, '.pydist', 'python.exe')]) {
      if (await run(c)) { found = c; break; }
    }
    if (myGen === generation) cache.set(key, { value: found, at: Date.now() });
    return found;
  })();
  inflight.set(key, p);
  return p.then(function (v) {
    if (inflight.get(key) === p) inflight.delete(key);
    return v;
  }, function () {
    if (inflight.get(key) === p) inflight.delete(key);
    return null;
  });
}
module.exports = { resolvePython, resolvePythonAsync, clearPythonCache };
