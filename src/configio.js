'use strict';
// 配置读写加固: 启动带兜底(损坏不炸) + 原子写入(不截断)
const fs = require('fs');

function stripBom(s) { return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s; }
// 解析时剔除 __proto__/constructor 键(防原型污染注入)
function safeParse(s) { return JSON.parse(s, function (k, v) { return (k === '__proto__' || k === 'constructor') ? undefined : v; }); }

// 加载链: config.json -> config.json.bak -> config.default.json; 全程不抛异常(除三份全坏)
function loadConfig(configPath, defaultsPath, logger) {
  const warn = function (m) { if (logger && logger.warn) logger.warn(m); };
  for (const p of [configPath, configPath + '.bak', defaultsPath]) {
    try {
      const raw = fs.readFileSync(p, 'utf8');
      const cfg = safeParse(stripBom(raw));
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw new Error('非对象配置');
      if (p === configPath) {
        // 主配置完好: 顺手存一份 .bak 作为下次的救命档
        try { fs.writeFileSync(configPath + '.bak', raw, 'utf8'); } catch (e) {}
      } else {
        warn('[配置] 主配置损坏, 已用 ' + p + ' 恢复(请检查设置); 原损坏文件已存为 config.json.corrupt');
        try { fs.writeFileSync(configPath + '.corrupt', fs.readFileSync(configPath)); } catch (e) {}
        try { fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2), 'utf8'); } catch (e) {}
      }
      return cfg;
    } catch (e) { /* 继续下一份 */ }
  }
  throw new Error('config.json / .bak / config.default.json 全部无法解析');
}

// 原子写: 先写 .tmp 再 rename(Windows 下 rename 覆盖旧文件), 断电/崩溃不会截断主文件
function writeConfigAtomic(configPath, obj) {
  const tmp = configPath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, configPath);
  return true;
}

// 原地深合并(M-20260911-06): 导入配置时让改动立即作用到持有子对象引用的组件(webCfg / composer.swearFilter 等),
// 并且**不删除**内存里已有而导入文件里没有的键 —— 避免把运行中的整段配置抹掉。
function applyInPlace(target, src) {
  if (!target || typeof target !== 'object' || !src || typeof src !== 'object') return target;
  for (const k of Object.keys(src)) {
    if (k === '__proto__' || k === 'constructor') continue;
    const sv = src[k], tv = target[k];
    const sIsObj = sv && typeof sv === 'object' && !Array.isArray(sv);
    const tIsObj = tv && typeof tv === 'object' && !Array.isArray(tv);
    if (sIsObj && tIsObj) { applyInPlace(tv, sv); continue; }
    // 类型不符(例如拿数组去顶替一个对象段): 跳过而不是覆盖 —— 坏导入不能把运行中的配置打成残废
    if (tIsObj && !sIsObj) continue;
    target[k] = sv;
  }
  return target;
}

// 退役插件配置清理(2026-12-17): 旧 plugins/virtual-mixer 已归档, 混音台改由主程序
// src/audio/mixer-manager.js + config.mixer 段承载。旧 config.json 里残留在 pluginApprovals /
// pluginEnabled / plugins 三处的 virtual-mixer, 会让启动时反复尝试自动启用一个不存在的插件
// ("[插件] 自动启用失败 virtual-mixer: 插件不存在")。
// 只清这个确定退役的 id; 其它插件(包括未知第三方)与其它配置一律原样保留。
const RETIRED_PLUGIN_ID = 'virtual-mixer';

// 纯函数: 不改入参, 返回 { changed, removed, config }。
// removed 是移除计数: approvals = 授权记录数(0/1), enabled = 启用列表移除项数, settings = 插件设置数(0/1)。
function pruneRetiredPluginConfig(config) {
  const removed = { approvals: 0, enabled: 0, settings: 0 };
  const result = { changed: false, removed: removed, config: config };
  if (!config || typeof config !== 'object' || Array.isArray(config)) return result;
  let next = null;
  const out = function () { if (!next) next = Object.assign({}, config); return next; };

  // 1) pluginApprovals.virtual-mixer(授权记录)
  const approvals = Object.prototype.hasOwnProperty.call(config, 'pluginApprovals') ? config.pluginApprovals : null;
  if (approvals && typeof approvals === 'object' && !Array.isArray(approvals) && Object.prototype.hasOwnProperty.call(approvals, RETIRED_PLUGIN_ID)) {
    const copy = Object.assign({}, approvals);
    delete copy[RETIRED_PLUGIN_ID];
    out().pluginApprovals = copy;
    removed.approvals = 1;
  }

  // 2) pluginEnabled 里的 "virtual-mixer"(只按精确 id 过滤, 不动相似名/其它插件, 保留原顺序与重复项)
  if (Object.prototype.hasOwnProperty.call(config, 'pluginEnabled') && Array.isArray(config.pluginEnabled)) {
    const kept = config.pluginEnabled.filter(function (id) {
      if (id === RETIRED_PLUGIN_ID) { removed.enabled++; return false; }
      return true;
    });
    if (kept.length !== config.pluginEnabled.length) out().pluginEnabled = kept;
  }

  // 3) plugins.virtual-mixer(旧插件自己的设置; 主程序混音台配置在 mixer 段, 不在这里)
  const plugins = Object.prototype.hasOwnProperty.call(config, 'plugins') ? config.plugins : null;
  if (plugins && typeof plugins === 'object' && !Array.isArray(plugins) && Object.prototype.hasOwnProperty.call(plugins, RETIRED_PLUGIN_ID)) {
    const copy = Object.assign({}, plugins);
    delete copy[RETIRED_PLUGIN_ID];
    out().plugins = copy;
    removed.settings = 1;
  }

  if (next) { result.changed = true; result.config = next; }
  return result;
}

// 启动迁移入口: 清理 + 原子写回 config.json + 说明日志; 返回(可能已清理的)配置。
// 无残留时不写文件、不记日志(整个迁移只在首次启动出现一条 INFO); 写回失败不拦启动, 下次再试。
function migrateRetiredPluginConfig(configPath, config, logger) {
  const r = pruneRetiredPluginConfig(config);
  if (!r.changed) return config;
  let saveError = null;
  try { writeConfigAtomic(configPath, r.config); } catch (e) { saveError = e; }
  try {
    if (saveError) {
      if (logger && logger.warn) logger.warn('[配置] 已清理退役插件 ' + RETIRED_PLUGIN_ID + ' 的内存残留, 但写回 config.json 失败(下次启动重试): ' + ((saveError && saveError.message) || saveError));
    } else if (logger && logger.info) {
      logger.info('[配置] 已清理退役插件 ' + RETIRED_PLUGIN_ID + ' 的残留配置(授权 ' + r.removed.approvals + ' / 启用 ' + r.removed.enabled + ' / 插件设置 ' + r.removed.settings + ')并写回 config.json; 旧插件已归档, 混音台改由主程序 mixer 段承载');
    }
  } catch (e) { /* 日志失败不影响启动: 迁移已在内存生效, 写回结果以 saveError 为准 */ }
  return r.config;
}

// 退役本地 OCR 配置清理(2026-12-18): 用户拍板砍掉本地 tesseract 识别(截图翻译只走视觉模型, OCR 区域源取消)。
// 旧 config.json 残留的 sources.ocrregion、ocrtl.mode、ocrregion 的插件记录/设置要清掉, 避免界面/排查里
// 继续出现已不存在的开关; 其它配置段(视觉接口/截图区域/安全词库/LiveTranslate 检测)一律保留。
const RETIRED_OCR_ID = 'ocrregion';
function pruneRetiredOcrConfig(config) {
  const removed = { source: 0, mode: 0, approvals: 0, enabled: 0, settings: 0 };
  const result = { changed: false, removed: removed, config: config };
  if (!config || typeof config !== 'object' || Array.isArray(config)) return result;
  let next = null;
  const out = function () { if (!next) next = Object.assign({}, config); return next; };

  const sources = config.sources;
  if (sources && typeof sources === 'object' && !Array.isArray(sources) && Object.prototype.hasOwnProperty.call(sources, RETIRED_OCR_ID)) {
    const copy = Object.assign({}, sources);
    delete copy[RETIRED_OCR_ID];
    out().sources = copy;
    removed.source = 1;
  }
  const ocrtl = config.ocrtl;
  if (ocrtl && typeof ocrtl === 'object' && !Array.isArray(ocrtl) && Object.prototype.hasOwnProperty.call(ocrtl, 'mode')) {
    const copy = Object.assign({}, ocrtl);
    delete copy.mode;
    out().ocrtl = copy;
    removed.mode = 1;
  }
  const approvals = config.pluginApprovals;
  if (approvals && typeof approvals === 'object' && !Array.isArray(approvals) && Object.prototype.hasOwnProperty.call(approvals, RETIRED_OCR_ID)) {
    const copy = Object.assign({}, approvals);
    delete copy[RETIRED_OCR_ID];
    out().pluginApprovals = copy;
    removed.approvals = 1;
  }
  if (Object.prototype.hasOwnProperty.call(config, 'pluginEnabled') && Array.isArray(config.pluginEnabled)) {
    const kept = config.pluginEnabled.filter(function (id) { if (id === RETIRED_OCR_ID) { removed.enabled++; return false; } return true; });
    if (kept.length !== config.pluginEnabled.length) out().pluginEnabled = kept;
  }
  const plugins = config.plugins;
  if (plugins && typeof plugins === 'object' && !Array.isArray(plugins) && Object.prototype.hasOwnProperty.call(plugins, RETIRED_OCR_ID)) {
    const copy = Object.assign({}, plugins);
    delete copy[RETIRED_OCR_ID];
    out().plugins = copy;
    removed.settings = 1;
  }
  if (next) { result.changed = true; result.config = next; }
  return result;
}
function migrateRetiredOcrConfig(configPath, config, logger) {
  const r = pruneRetiredOcrConfig(config);
  if (!r.changed) return config;
  let saveError = null;
  try { writeConfigAtomic(configPath, r.config); } catch (e) { saveError = e; }
  try {
    if (saveError) {
      if (logger && logger.warn) logger.warn('[配置] 已清理退役本地 OCR 的内存残留, 但写回 config.json 失败(下次启动重试): ' + ((saveError && saveError.message) || saveError));
    } else if (logger && logger.info) {
      logger.info('[配置] 已清理退役本地 OCR 配置(ocrregion 源 ' + r.removed.source + ' / 识别方式字段 ' + r.removed.mode + ' / 授权 ' + r.removed.approvals + ' / 启用 ' + r.removed.enabled + ' / 插件设置 ' + r.removed.settings + ')并写回 config.json; 截图翻译已改为纯视觉模型');
    }
  } catch (e) {}
  return r.config;
}

module.exports = { loadConfig: loadConfig, writeConfigAtomic: writeConfigAtomic, safeParse: safeParse, applyInPlace: applyInPlace, pruneRetiredPluginConfig: pruneRetiredPluginConfig, migrateRetiredPluginConfig: migrateRetiredPluginConfig, pruneRetiredOcrConfig: pruneRetiredOcrConfig, migrateRetiredOcrConfig: migrateRetiredOcrConfig, RETIRED_PLUGIN_ID: RETIRED_PLUGIN_ID, RETIRED_OCR_ID: RETIRED_OCR_ID };
