'use strict';
// GCONF 配置契约门禁: 公开版默认配置必须自洽, 安全类开关必须默认开
//   坑源: config.default 漏 web.host -> 控制台显示 http://undefined:19190(条目 15);
//         新功能加了 config key 却没进默认配置 -> 公开版缺键(条目 31 的同类)
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const def = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.default.json'), 'utf8').replace(/^\uFEFF/, ''));

let fail = 0, warn = 0;
const say = (lv, msg) => { console.log('  ' + (lv === 'FAIL' ? 'FAIL' : lv === 'WARN' ? 'WARN' : 'OK  ') + ' ' + msg); if (lv === 'FAIL') fail++; if (lv === 'WARN') warn++; };
const get = (obj, dotted) => dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

// 1. 必备键(缺了会直接出可见故障)
const REQUIRED = ['osc.host', 'osc.port', 'web.host', 'web.port', 'web.lang', 'chatbox.maxChars', 'sources.pages.enabled', 'update.mirror'];
for (const k of REQUIRED) {
  if (get(def, k) === undefined) say('FAIL', '缺必备键 ' + k);
}
if (!fail) say('OK', '必备键齐全 (' + REQUIRED.length + ' 项)');

// 2. 安全类开关必须默认开启(用户口径: 涉及安全的功能强制开启安全开关)
const SECURITY_TRUE = ['ocrtl.security.promptDefense', 'ocrtl.security.jsonMode', 'ocrtl.security.outputSanitize', 'chatbox.swearFilter.enabled'];
for (const k of SECURITY_TRUE) {
  const v = get(def, k);
  if (v === true) say('OK', '安全开关默认开启: ' + k);
  else say('FAIL', '安全开关必须默认 true: ' + k + ' 现为 ' + JSON.stringify(v));
}

// 3. 公开版不得预置任何私有内容
for (const k of ['devchain', 'level1Password', 'gate']) if (def[k] !== undefined) say('FAIL', 'config.default 不得包含 ' + k);
if (JSON.stringify(def).match(/sk-[a-zA-Z0-9]{16,}/)) say('FAIL', 'config.default 含疑似 API key');
if (get(def, 'ocrtl.vision.apiKey') !== '') say('FAIL', 'ocrtl.vision.apiKey 必须为空字符串');

// 4. 新功能默认关闭(除安全开关外), 只允许白名单里的源默认开
const DEFAULT_ON_ALLOW = ['sources.pages', 'sources.hardware'];
for (const [name, s] of Object.entries(def.sources || {})) {
  const key = 'sources.' + name;
  if (s && s.enabled === true && !DEFAULT_ON_ALLOW.includes(key)) say('WARN', key + ' 默认开启(新功能应默认关闭, 确认这是有意的)');
}
say('OK', '默认开启的数据源: ' + Object.entries(def.sources || {}).filter(([, s]) => s && s.enabled).map(([n]) => n).join(', '));

// 5. 代码里读到但默认配置没有的键(只报 WARN, 供人工判断)
const srcFiles = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name === 'node_modules') continue; walk(p); } else if (e.name.endsWith('.js')) srcFiles.push(p); } })(path.join(ROOT, 'src'));
const seen = new Set();
for (const f of srcFiles) {
  const t = fs.readFileSync(f, 'utf8');
  for (const m of t.matchAll(/\bconfig\.([a-zA-Z_][\w]*)\.([a-zA-Z_][\w]*)/g)) seen.add(m[1] + '.' + m[2]);
}
const NOISE_K1 = new Set(['json', 'default', 'js', 'txt']);
const NOISE_K2 = new Set(['json', 'bak', 'length', 'map', 'filter', 'forEach', 'corrupt', 'push', 'slice']);
const missing = [...seen].filter((k) => {
  const [k1, k2] = k.split('.');
  if (NOISE_K1.has(k1) || NOISE_K2.has(k2)) return false;          // 'config.json.bak' 这类字符串字面量
  if (k.startsWith('sources.') || /^(plugins|pluginApprovals|pluginEnabled)\./.test(k)) return false;
  return get(def, k) === undefined;
});
if (missing.length) say('WARN', '代码读取但默认配置未定义(确认是否需要默认值): ' + missing.slice(0, 12).join(', '));
else say('OK', '代码读取的 config 键都有默认值');

// 6. 插件安全策略默认档(2026-09-03, F-20260903-01): 默认 = 宽松但审计可见; 收紧档是可选的一级开关
const PLUGIN_SEC_DEFAULT = { networkPolicy: 'whitelist', processPolicy: 'consent', fsWritePolicy: 'sandbox', fsReadPolicy: 'self', aiPolicy: 'allow' };
const PLUGIN_SEC_ENUMS = { networkPolicy: ['whitelist', 'localOnly', 'off'], processPolicy: ['consent', 'deny'], fsWritePolicy: ['sandbox', 'declared', 'deny'], fsReadPolicy: ['self', 'declared', 'deny'], aiPolicy: ['allow', 'localOnly', 'off'] };
const ps = get(def, 'plugins.security') || {};
let psBad = 0;
for (const k of Object.keys(PLUGIN_SEC_DEFAULT)) {
  if (ps[k] === undefined) { say('FAIL', 'plugins.security 缺 ' + k + '(默认 ' + PLUGIN_SEC_DEFAULT[k] + ')'); psBad++; }
  else if (ps[k] !== PLUGIN_SEC_DEFAULT[k]) say('WARN', 'plugins.security.' + k + ' 默认值=' + ps[k] + '(标准默认 ' + PLUGIN_SEC_DEFAULT[k] + '; 收紧档应由一级密码切换, 默认配置保持标准默认)');
}
for (const k of Object.keys(PLUGIN_SEC_ENUMS)) {
  if (ps[k] !== undefined && PLUGIN_SEC_ENUMS[k].indexOf(ps[k]) < 0) { say('FAIL', 'plugins.security.' + k + ' 非法枚举值 ' + ps[k]); psBad++; }
}
if (!psBad) say('OK', '插件安全策略默认档合规(whitelist/consent/sandbox/self)');

// 7. 主程序混音台默认段(2026-12-17): config.default 曾漏 mixer.* -> GCONF 4 条 WARN;
//    默认值必须与 src/audio/mixer-manager.js DEFAULTS / _normalize() 的 customs 形状一致, 且是"安全默认":
//    不预置用户设备/偏好, 不自动启用/不监听, systemCaptureDevice=__none__(防回授), 三路发送默认开(避免升级后无声)。
const MIXER_DEFAULTS = require(path.join(ROOT, 'src', 'audio', 'mixer-manager.js')).DEFAULTS;
const MIXER_CUSTOM_DEFAULT = { captureDevice: '', gain: 0.72, muted: false, solo: false, monitor: false, send: true };
let mxBad = 0;
const mx = def.mixer;
if (!mx || typeof mx !== 'object' || Array.isArray(mx)) { say('FAIL', 'config.default 缺 mixer 默认段'); mxBad++; }
else {
  for (const k of Object.keys(MIXER_DEFAULTS)) {
    if (mx[k] === undefined) { say('FAIL', 'mixer 缺默认键 ' + k); mxBad++; }
    else if (mx[k] !== MIXER_DEFAULTS[k]) { say('FAIL', 'mixer.' + k + ' 默认应为 ' + JSON.stringify(MIXER_DEFAULTS[k]) + ', 现为 ' + JSON.stringify(mx[k])); mxBad++; }
  }
  for (const k of Object.keys(mx)) {
    if (k !== 'customs' && !Object.prototype.hasOwnProperty.call(MIXER_DEFAULTS, k)) { say('FAIL', 'mixer 含 DEFAULTS 之外的多余键: ' + k); mxBad++; }
  }
  if (!Array.isArray(mx.customs) || !mx.customs.length) { say('FAIL', 'mixer.customs 至少要有 1 个空设备默认项'); mxBad++; }
  else {
    const c0 = mx.customs[0] || {};
    for (const k of Object.keys(MIXER_CUSTOM_DEFAULT)) {
      if (c0[k] !== MIXER_CUSTOM_DEFAULT[k]) { say('FAIL', 'mixer.customs[0].' + k + ' 应为 ' + JSON.stringify(MIXER_CUSTOM_DEFAULT[k]) + ', 现为 ' + JSON.stringify(c0[k])); mxBad++; }
    }
    mx.customs.forEach(function (c, i) {
      if (!c || typeof c.captureDevice !== 'string' || c.captureDevice !== '') { say('FAIL', 'mixer.customs[' + i + '] 不得预置用户设备名(应为空串)'); mxBad++; }
      else if (c.send !== true) { say('FAIL', 'mixer.customs[' + i + '].send 应默认 true'); mxBad++; }
    });
  }
}
if (!mxBad) say('OK', 'mixer 默认段齐全且与 DEFAULTS 一致(设备空 / layout B / preset custom / 不自动启用 / send true)');

// 8. 退役插件配置清理(2026-12-17): virtual-mixer 已归档, 旧配置在 pluginApprovals / pluginEnabled / plugins
//    三处残留会让启动反复报"自动启用失败: 插件不存在"。只清这个精确 id; 其它插件(含未知第三方)与其它配置原样保留。
const configio = require(path.join(ROOT, 'src', 'configio.js'));
const hasOwn = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
let mgBad = 0;
const legacy = {
  osc: { host: '127.0.0.1', port: 9000 },
  pluginApprovals: { 'virtual-mixer': { hash: 'old', at: 1 }, 'camera-path': { hash: 'keep', at: 2 }, 'third-party-x': { hash: 'keep', at: 3 } },
  pluginEnabled: ['friend-welcome', 'virtual-mixer', 'camera-path', 'virtual-mixer-lite', 'virtual-mixer', 'third-party-x'],
  plugins: { 'virtual-mixer': { micGainDb: 4 }, security: { networkPolicy: 'whitelist' }, 'camera-path': { preset: 'a' }, 'third-party-x': { custom: true } },
  mixer: { layout: 'B' },
  other: { nested: [1, 2, 3] }
};
const legacyBefore = JSON.stringify(legacy);
const r = configio.pruneRetiredPluginConfig(legacy);
if (!(r && r.changed === true)) { say('FAIL', '迁移: 有 virtual-mixer 残留时应 changed=true'); mgBad++; }
if (JSON.stringify(legacy) !== legacyBefore) { say('FAIL', '迁移: 纯函数不得修改入参'); mgBad++; }
if (JSON.stringify(r.config.pluginApprovals) !== JSON.stringify({ 'camera-path': { hash: 'keep', at: 2 }, 'third-party-x': { hash: 'keep', at: 3 } })) { say('FAIL', '迁移: 只清 pluginApprovals.virtual-mixer, 保留其它/未知插件授权'); mgBad++; }
if (JSON.stringify(r.config.pluginEnabled) !== JSON.stringify(['friend-welcome', 'camera-path', 'virtual-mixer-lite', 'third-party-x'])) { say('FAIL', '迁移: pluginEnabled 只移除精确的 virtual-mixer, 保留顺序、相似名与其它插件'); mgBad++; }
if (hasOwn(r.config.plugins, 'virtual-mixer') || !r.config.plugins.security || !r.config.plugins['camera-path'] || !r.config.plugins['third-party-x']) { say('FAIL', '迁移: 只清 plugins.virtual-mixer, 保留其它/未知第三方设置'); mgBad++; }
if (r.config.mixer !== legacy.mixer || r.config.other !== legacy.other || r.config.osc !== legacy.osc) { say('FAIL', '迁移: 其它配置段应原样保留'); mgBad++; }
const r2 = configio.pruneRetiredPluginConfig(r.config);
if (!(r2.changed === false && r2.config === r.config)) { say('FAIL', '迁移: 再跑一次必须幂等(changed=false 且原样返回)'); mgBad++; }
const onlyA = configio.pruneRetiredPluginConfig({ pluginApprovals: { 'virtual-mixer': { hash: 'x' } } });
const onlyE = configio.pruneRetiredPluginConfig({ pluginEnabled: ['virtual-mixer'] });
const onlyP = configio.pruneRetiredPluginConfig({ plugins: { 'virtual-mixer': {} } });
if (!(onlyA.changed && onlyE.changed && onlyP.changed)) { say('FAIL', '迁移: pluginApprovals / pluginEnabled / plugins 单独残留时应分别触发清理'); mgBad++; }
if (Object.keys(onlyA.config.pluginApprovals).length !== 0 || onlyE.config.pluginEnabled.length !== 0 || Object.keys(onlyP.config.plugins).length !== 0) { say('FAIL', '迁移: 只剩 virtual-mixer 时清空后应保留空对象/空数组'); mgBad++; }
const clean = { osc: { port: 9000 }, pluginApprovals: { 'third-party-x': {} }, pluginEnabled: ['friend-welcome'], plugins: { 'third-party-x': {} } };
const cleanBefore = JSON.stringify(clean);
const rc = configio.pruneRetiredPluginConfig(clean);
if (!(rc.changed === false && rc.config === clean && JSON.stringify(clean) === cleanBefore)) { say('FAIL', '迁移: 无残留时不得改配置/标记 changed'); mgBad++; }
if (!mgBad) say('OK', '退役插件迁移: 只清 virtual-mixer 三处残留, 保留其它/未知插件与配置, 幂等');

// 9. 迁移落盘 + 日志一次(2026-12-17): 在系统临时目录模拟旧 config.json -> 首次启动清理并写回一条 INFO;
//    第二次启动不再写、不再记日志。不接触真实 config.json。
let mgLogBad = 0;
let tmpDir = '';
try {
  const os = require('os');
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vrclb-gconf-'));
  const tmpCfg = path.join(tmpDir, 'config.json');
  const logs = { info: [], warn: [] };
  const fakeLogger = { info: (m) => logs.info.push(String(m)), warn: (m) => logs.warn.push(String(m)) };
  fs.writeFileSync(tmpCfg, JSON.stringify(legacy, null, 2), 'utf8');
  const migrated = configio.migrateRetiredPluginConfig(tmpCfg, legacy, fakeLogger);
  const onDisk = JSON.parse(fs.readFileSync(tmpCfg, 'utf8'));
  if (JSON.stringify(onDisk) !== JSON.stringify(migrated)) { say('FAIL', '迁移落盘: 写回内容应与返回配置一致'); mgLogBad++; }
  if (hasOwn(onDisk.pluginApprovals, 'virtual-mixer') || onDisk.pluginEnabled.indexOf('virtual-mixer') >= 0 || hasOwn(onDisk.plugins, 'virtual-mixer')) { say('FAIL', '迁移落盘: 三处残留未清干净'); mgLogBad++; }
  if (!onDisk.pluginApprovals['third-party-x'] || !onDisk.plugins['third-party-x'] || !onDisk.plugins.security || onDisk.pluginEnabled.indexOf('camera-path') < 0 || onDisk.mixer.layout !== 'B') { say('FAIL', '迁移落盘: 其它/未知插件或其它配置丢失'); mgLogBad++; }
  if (fs.existsSync(tmpCfg + '.tmp')) { say('FAIL', '迁移落盘: 不应残留 .tmp 文件'); mgLogBad++; }
  if (logs.info.length !== 1 || logs.warn.length !== 0) { say('FAIL', '迁移日志: 首次应恰好 1 条 INFO / 0 条 WARN, 实为 ' + logs.info.length + ' / ' + logs.warn.length); mgLogBad++; }
  else if (logs.info[0].indexOf('virtual-mixer') < 0 || logs.info[0].indexOf('授权 1') < 0 || logs.info[0].indexOf('启用 2') < 0 || logs.info[0].indexOf('插件设置 1') < 0) { say('FAIL', '迁移日志: 应说明清理了 virtual-mixer 的授权/启用/设置, 实为 ' + logs.info[0]); mgLogBad++; }
  const again = configio.migrateRetiredPluginConfig(tmpCfg, onDisk, fakeLogger);
  if (again !== onDisk || logs.info.length !== 1 || logs.warn.length !== 0) { say('FAIL', '迁移日志: 第二次启动不应再写/再记日志'); mgLogBad++; }
} catch (e) {
  say('FAIL', '迁移落盘测试异常: ' + ((e && e.message) || e)); mgLogBad++;
} finally {
  try { if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
}
if (!mgLogBad) say('OK', '退役插件迁移落盘: 首次启动清理三处并写回, 仅记 1 条 INFO; 再次启动幂等且不再记日志');

// 10. 本地 OCR 退役(2026-12-18 用户拍板): 默认配置不得再有 ocrregion 源 / ocrtl.mode;
//     旧配置里的源、识别方式字段与 ocrregion 插件记录要被清掉, 视觉/截图/安全等其它段保留。
let ocrBad = 0;
if (get(def, 'sources.ocrregion') !== undefined) { say('FAIL', 'config.default 仍含 sources.ocrregion(本地 OCR 已退役)'); ocrBad++; }
if (get(def, 'ocrtl.mode') !== undefined) { say('FAIL', 'config.default 仍含 ocrtl.mode(本地 OCR 已退役, 识别方式字段应删除)'); ocrBad++; }
const legacyOcr = {
  sources: { pages: { enabled: true }, hardware: { enabled: false }, ocrregion: { enabled: true, region: { title: 'LiveTranslate Subtitle' } } },
  ocrtl: { mode: 'ocr', delayMs: 5000, vision: { apiBase: 'https://api.deepseek.com', model: 'qwen-vl', promptMode: 'smart' }, capture: { mode: 'window', region: { x: 1, y: 2, w: 3, h: 4 } }, security: { promptDefense: true }, liveTranslateDir: 'C:\\keep' },
  pluginApprovals: { ocrregion: { hash: 'old', at: 1 }, 'camera-path': { hash: 'keep', at: 2 } },
  pluginEnabled: ['friend-welcome', 'ocrregion', 'camera-path', 'ocrregion'],
  plugins: { ocrregion: { lines: 2 }, 'camera-path': { preset: 'a' } },
  other: { nested: [1, 2] }
};
const legacyOcrBefore = JSON.stringify(legacyOcr);
const ro = configio.pruneRetiredOcrConfig(legacyOcr);
if (!(ro && ro.changed === true)) { say('FAIL', 'OCR 迁移: 有残留时应 changed=true'); ocrBad++; }
if (JSON.stringify(legacyOcr) !== legacyOcrBefore) { say('FAIL', 'OCR 迁移: 纯函数不得修改入参'); ocrBad++; }
if (hasOwn(ro.config.sources, 'ocrregion') || !ro.config.sources.pages || !ro.config.sources.hardware) { say('FAIL', 'OCR 迁移: 只清 sources.ocrregion, 保留其它数据源'); ocrBad++; }
if (hasOwn(ro.config.ocrtl, 'mode') || !ro.config.ocrtl.vision || !ro.config.ocrtl.capture || !ro.config.ocrtl.security || ro.config.ocrtl.liveTranslateDir !== 'C:\\keep' || ro.config.ocrtl.delayMs !== 5000) { say('FAIL', 'OCR 迁移: 只清 ocrtl.mode, 保留视觉/截图/安全/LiveTranslate 检测设置'); ocrBad++; }
if (hasOwn(ro.config.pluginApprovals, 'ocrregion') || ro.config.pluginEnabled.join(',') !== 'friend-welcome,camera-path' || hasOwn(ro.config.plugins, 'ocrregion') || !ro.config.plugins['camera-path']) { say('FAIL', 'OCR 迁移: 只清 ocrregion 的三处插件记录, 保留其它插件'); ocrBad++; }
if (ro.config.other !== legacyOcr.other) { say('FAIL', 'OCR 迁移: 其它配置段应原样保留'); ocrBad++; }
const ro2 = configio.pruneRetiredOcrConfig(ro.config);
if (!(ro2.changed === false && ro2.config === ro.config)) { say('FAIL', 'OCR 迁移: 再跑一次必须幂等'); ocrBad++; }
const onlySrc = configio.pruneRetiredOcrConfig({ sources: { ocrregion: {} } });
const onlyMode = configio.pruneRetiredOcrConfig({ ocrtl: { mode: 'vision', vision: { model: 'm' } } });
const onlyPlug = configio.pruneRetiredOcrConfig({ pluginApprovals: { ocrregion: {} }, pluginEnabled: ['ocrregion'], plugins: { ocrregion: {} } });
if (!(onlySrc.changed && onlyMode.changed && onlyPlug.changed) || onlySrc.config.sources.ocrregion || onlyMode.config.ocrtl.mode || onlyPlug.config.pluginEnabled.length) { say('FAIL', 'OCR 迁移: 单字段残留也应分别触发清理并保留空对象/空数组'); ocrBad++; }
const cleanOcr = { sources: { pages: {} }, ocrtl: { vision: { model: 'm' } }, pluginEnabled: ['friend-welcome'] };
const cleanOcrBefore = JSON.stringify(cleanOcr);
const roc = configio.pruneRetiredOcrConfig(cleanOcr);
if (!(roc.changed === false && roc.config === cleanOcr && JSON.stringify(cleanOcr) === cleanOcrBefore)) { say('FAIL', 'OCR 迁移: 无残留时不得改配置/标记 changed'); ocrBad++; }
if (!ocrBad) say('OK', '本地 OCR 退役: 默认配置无 ocrregion/mode; 旧配置清理源/识别方式/插件记录, 保留视觉设置, 幂等');

console.log('  ---- ' + fail + ' FAIL / ' + warn + ' WARN ----');
process.exit(fail ? 1 : 0);
