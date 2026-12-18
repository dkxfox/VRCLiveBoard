'use strict';
// GPLUG 插件门禁: 单一源 + manifest 契约 + 更新包版本一致
//   规则来源(用户拍板 2026-09-01): plugins\ 是唯一源; 官方可选插件\ 只是"打包时生成的误删恢复备份",
//   仓库里不得存在第二份插件代码(历史上双副本导致每次改动要手工同步两处, 见 DEV-NOTES 72/73/76)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..', '..');
const PLUGINS = path.join(ROOT, 'plugins');
const OPTIONAL = path.join(ROOT, '官方可选插件');
const SUPPORTED_API = ['2.0.0'];

let fail = 0, warn = 0;
const say = (ok, msg) => { console.log('  ' + (ok === 'FAIL' ? 'FAIL' : ok === 'WARN' ? 'WARN' : 'OK  ') + ' ' + msg); if (ok === 'FAIL') fail++; if (ok === 'WARN') warn++; };

// 1. 单一源
const stray = fs.existsSync(OPTIONAL) ? fs.readdirSync(OPTIONAL, { withFileTypes: true }).filter((e) => e.isDirectory()) : [];
if (stray.length) say('FAIL', '官方可选插件\\ 里存在插件目录(应由打包生成, 仓库只留说明): ' + stray.map((e) => e.name).join(', '));
else say('OK', '插件单一源: 官方可选插件\\ 无重复代码');

// 2. 每个插件的 manifest 契约
const dirs = fs.readdirSync(PLUGINS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
console.log('[GPLUG plugin-check] 目录插件 ' + dirs.length + ' 个: ' + dirs.join(', '));
const manifests = {};
// 0. 授权哈希覆盖面自检(M-20260911-34): 全目录口径下, 只改非 index.js 文件也必须让哈希变化
(function () {
  const H = require(path.join(ROOT, 'src', 'pluginsys', 'hash.js'));
  const src = path.join(PLUGINS, 'friend-welcome');
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'vrcb-hash-'));
  (function copy(a, b) {
    for (const it of fs.readdirSync(a, { withFileTypes: true })) {
      const s = path.join(a, it.name), d = path.join(b, it.name);
      if (it.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copy(s, d); } else fs.copyFileSync(s, d);
    }
  })(src, tmp);
  const i1 = H.hashIndex(tmp), d1 = H.hashDir(tmp);
  fs.writeFileSync(path.join(tmp, 'cdp-other.js'), '// 只改这个文件, index.js 不动\n');
  const i2 = H.hashIndex(tmp), d2 = H.hashDir(tmp);
  if (i1 !== i2) say('FAIL', '授权哈希自检异常: 没动 index.js 却让旧口径哈希变了');
  else if (d1 === d2) say('FAIL', '授权哈希覆盖面不足: 改了非 index.js 文件, 全目录哈希没有变化');
  else say('OK', '授权哈希覆盖整个插件目录(改非 index.js 也会失效), 旧口径仍被兼容接受');
  fs.rmSync(tmp, { recursive: true, force: true });
})();
for (const id of dirs) {
  const dir = path.join(PLUGINS, id);
  const mp = path.join(dir, 'manifest.json');
  if (!fs.existsSync(mp)) { say('FAIL', id + ': 缺 manifest.json'); continue; }
  let m;
  try { m = JSON.parse(fs.readFileSync(mp, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { say('FAIL', id + ': manifest.json 解析失败 ' + e.message); continue; }
  let bodyHash = '';
  try { bodyHash = require(path.join(ROOT, 'src', 'pluginsys', 'hash.js')).hashPlugin(dir, m); } catch (e) {}
  manifests[id] = { m: m, bodyHash: bodyHash };
  const problems = [];
  if (m.id !== id) problems.push('manifest.id(' + m.id + ') 与目录名不符');
  if (!/^\d+\.\d+\.\d+$/.test(String(m.version || ''))) problems.push('version 不是 x.y.z');
  if (!SUPPORTED_API.includes(String(m.api || ''))) problems.push('api ' + m.api + ' 不在支持列表 ' + SUPPORTED_API.join('/'));
  if (!m.name) problems.push('缺 name');
  if (typeof m.permissions !== 'object' || m.permissions === null) problems.push('缺 permissions 声明(契约式权限的审计依据)');
  if (!fs.existsSync(path.join(dir, 'index.js'))) problems.push('缺 index.js 入口');
  if (m.ai !== undefined) {
    if (typeof m.ai !== 'object' || m.ai === null || !Array.isArray(m.ai.tasks)) problems.push('ai 声明必须是 { tasks: [...] }');
    else for (const t of m.ai.tasks) { if (t !== 'translate' && t !== 'chat') problems.push('ai.tasks 非法任务: ' + t + '(允许 translate/chat)'); }
  }
  // F-20261014-01: manifest.actions(控制台按钮 -> 插件方法)的静态校验。
  //   安全底线 = "只允许声明过的名字被调用", 所以这里挡住三类: 格式非法 / 危险原型名 / 重名。
  if (m.actions !== undefined) {
    if (!Array.isArray(m.actions)) problems.push('actions 必须是数组');
    else {
      const seen = new Set();
      const DANGEROUS = new Set(['constructor', 'prototype', '__proto__', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'apply', 'call', 'bind']);
      for (const a of m.actions) {
        if (typeof a !== 'object' || a === null) { problems.push('actions 项必须是对象'); continue; }
        const nm = String(a.name || '');
        if (!/^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(nm)) problems.push('actions.name 非法: ' + JSON.stringify(nm));
        else if (DANGEROUS.has(nm)) problems.push('actions.name 命中危险原型名: ' + nm);
        if (seen.has(nm)) problems.push('actions.name 重名: ' + nm);
        seen.add(nm);
        if (!a.label) problems.push('actions[' + nm + '] 缺 label(控制台按钮要显示)');
        if (a.confirm !== undefined && typeof a.confirm !== 'boolean') problems.push('actions[' + nm + '].confirm 必须是布尔');
      }
      if (m.actions.length > 12) problems.push('actions 超过 12 个(插件卡放不下)');
    }
  }
  // vendor 依赖真实存在(cpexcel 那类坑)
  const idx = fs.existsSync(path.join(dir, 'index.js')) ? fs.readFileSync(path.join(dir, 'index.js'), 'utf8') : '';
  for (const rel of [...idx.matchAll(/require\(\s*['"]\.\/([^'"]+)['"]\s*\)/g)].map((x) => x[1])) {
    const target = path.join(dir, rel.endsWith('.js') ? rel : rel + '.js');
    if (!fs.existsSync(target)) problems.push('index.js 引用了不存在的文件: ' + rel);
  }
  if (problems.length) say('FAIL', id + ': ' + problems.join('; '));
  else say('OK', id + ' v' + m.version + ' (api ' + m.api + ', 授权哈希 ' + m.id + '@' + m.version + '|' + m.api + '|' + bodyHash.slice(0, 8) + '...)');
}

// 3. 更新包版本一致
const updDir = path.join(ROOT, 'dist', '插件更新包');
if (fs.existsSync(updDir)) {
  for (const f of fs.readdirSync(updDir).filter((x) => x.endsWith('.zip'))) {
    const mm = f.match(/^(.+)-(\d+\.\d+\.\d+)/);
    if (!mm) { say('WARN', '更新包命名无法解析版本: ' + f); continue; }
    const [, id, ver] = mm;
    if (!manifests[id]) { say('WARN', '更新包 ' + f + ' 对应的插件不在 plugins\\'); continue; }
    if (manifests[id].m.version !== ver) say('WARN', '更新包 ' + f + ' 版本(' + ver + ')落后于源码(' + manifests[id].m.version + '), 发布前需重建');
    else say('OK', '更新包 ' + f + ' 与源码版本一致');
  }
}

// 4. config.default.json 里的预置授权哈希必须与当前版本对得上
const def = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.default.json'), 'utf8'));
for (const [id, ent] of Object.entries(def.pluginApprovals || {})) {
  const rec = manifests[id];
  const m = rec && rec.m;
  const want = m ? m.id + '@' + m.version + '|' + m.api + '|' + rec.bodyHash : null;
  if (!m) say('WARN', 'config.default 预置了未知插件的授权: ' + id);
  else if (ent.hash !== want) say('FAIL', 'config.default 预置授权哈希过期: ' + id + ' 有 ' + ent.hash + ', 应为 ' + want);
}

// 5. 插件自带离线单测(2026-09-25 纳入门禁): 每个插件若有 test/run-all.js 就跑一遍, 失败即门禁失败。
//    以前只校验 manifest 契约, 插件里 300+ 条断言从不进门禁 —— 结果实机上连着踩坑(设置不生效/弹幕被挡), 那些断言本该抓住。
const testRunner = path.join(PLUGINS, 'bilibili-live', 'test', 'run-all.js');
if (fs.existsSync(testRunner)) {
  const r = require('child_process').spawnSync(process.execPath, [testRunner], { stdio: 'inherit' });
  const tail = (r.stdout && typeof r.stdout === 'string') ? '' : '';
  if (r.status === 0) say('OK', '插件离线单测通过(bilibili-live/test/run-all.js)' + tail);
  else say('FAIL', '插件离线单测失败: 退出码 ' + r.status);
}

// 6. 状态映射: manifest.ai 必须归并进 status().permissions.ai(M-20260927-03, 2026-09-27)
//    前端 app.js 按 p.permissions.ai 判定"AI 能力高危(需输入插件名确认)"并显示 AI 项;
//    只回 manifest.permissions 的话, AI 插件既不显示、也不走高危档 —— 属安全 UX 的静默降级。
const { permsViewOf, PluginManager } = require(path.join(ROOT, 'src', 'pluginsys', 'manager.js'));
const pvAi = permsViewOf({ permissions: { process: true }, ai: { tasks: ['translate', 'chat'] } });
say(pvAi.ai && pvAi.ai.tasks && pvAi.ai.tasks.length === 2 ? true : 'FAIL', '状态映射: manifest.ai → permissions.ai(审批窗 AI 显示/高危判定依赖它)');
say(pvAi.process === true ? true : 'FAIL', '状态映射: 原 permissions 字段未被覆盖(process 仍在)');
say(!permsViewOf({ permissions: {} }).ai ? true : 'FAIL', '状态映射: 未声明 ai 的插件不产生 permissions.ai(不误判高危)');
say(!permsViewOf({ ai: { tasks: [] } }).ai ? true : 'FAIL', '状态映射: ai.tasks 为空数组时同样不产生(与前端判定一致)');
say(Object.keys(permsViewOf(null)).length === 0 ? true : 'FAIL', '状态映射: manifest 缺失时安全回退为空对象');

// 6b. 行为级: status() 真的把 manifest.ai 映射出来了(不只是纯函数写对)
const os = require('os');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vrcb-plgstatus-'));
try {
  const demoDir = path.join(tmpRoot, 'ai-demo');
  fs.mkdirSync(demoDir, { recursive: true });
  fs.writeFileSync(path.join(demoDir, 'manifest.json'), JSON.stringify({ id: 'ai-demo', name: 'AI 演示', version: '1.0.0', author: 'gate', api: '2.0.0', permissions: { process: false }, ai: { tasks: ['translate'] } }, null, 2));
  fs.writeFileSync(path.join(demoDir, 'index.js'), 'module.exports = function () { return { apply: function () {}, dispose: function () {} }; };\n');
  const noop = function () {};
  const mgr = new PluginManager({ root: tmpRoot, composer: null, logger: { info: noop, warn: noop, error: noop }, approvals: {}, security: function () { return null; }, aiConfig: function () { return null; } });
  const one = (mgr.status().plugins || []).filter(function (p) { return p.id === 'ai-demo'; })[0];
  if (one && one.permissions && one.permissions.ai && one.permissions.ai.tasks && one.permissions.ai.tasks[0] === 'translate') say(true, 'status() 行为: 真实构造 PluginManager, 声明 ai 的插件带 permissions.ai');
  else say('FAIL', 'status() 行为: 声明 ai 的插件没有带 permissions.ai —— 审批窗会漏掉 AI 高危确认与 AI 显示');
} catch (e) {
  say('FAIL', 'status() 行为断言自身出错: ' + e.message);
} finally {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (e) {}
}

// 7. 开发夹具的出厂保险(2026-09-27): conflict-test* 是**全权限**的手工测试夹具(用法见 plugins/conflict-test/README.md),
//    必须**永不进包**。把"排除清单还完整"变成断言 —— 只靠人记得改 pack-exclude, 迟早会漏(2026-09-27 就漏过一次 _db.js)。
try {
  const pe = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'pack-exclude.json'), 'utf8'));
  const dirs = Array.isArray(pe.dirs) ? pe.dirs : [];
  const pats = Array.isArray(pe.forbiddenNamePatterns) ? pe.forbiddenNamePatterns : [];
  const fixtures = Object.keys(manifests).filter((id) => /^conflict-test/.test(id));
  if (!fixtures.length) say('WARN', '没有找到 conflict-test* 夹具(手册与 README 的引用会失效)');
  for (const id of fixtures) {
    const want = ('plugins\\' + id).toLowerCase();
    const inDirs = dirs.some((d) => String(d).replace(/\//g, '\\').toLowerCase() === want);
    const inPats = pats.some((p) => { try { return new RegExp(p, 'i').test('plugins/' + id + '/manifest.json'); } catch (e) { return false; } });
    say(inDirs && inPats ? true : 'FAIL', '夹具出厂保险 ' + id + ': pack-exclude 目录' + (inDirs ? ' ✓' : ' **缺**') + ' / 禁入正则' + (inPats ? ' ✓' : ' **缺**') + (inDirs && inPats ? '' : ' —— 缺一样就会被打进发布包'));
  }
} catch (e) { say('FAIL', '读取 pack-exclude.json 失败(夹具保险无法校验): ' + e.message); }

// 8. 本地 OCR 已退役(2026-12-18 用户拍板: 多模态视觉模型精度更好, 不再保留本地后备):
//    区域 OCR 源不得回来, 依赖不得再引入 tesseract, 截图翻译代码不得再引用本地 OCR。
try {
  say(!fs.existsSync(path.join(PLUGINS, 'ocrregion.js')) ? true : 'FAIL', '本地 OCR 已退役: plugins/ocrregion.js 不存在');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const allDeps = Object.assign({}, pkg.dependencies || {}, pkg.devDependencies || {});
  say(!Object.keys(allDeps).some(function (k) { return /tesseract/i.test(k); }) ? true : 'FAIL', '本地 OCR 依赖已移除: package.json 不含 tesseract.js / @tesseract.js-data/*');
  const refs = ['src/ocrtranslate.js', 'src/web/server.js', 'src/web/public/app.js', 'src/web/public/index.html']
    .map(function (f) { return fs.readFileSync(path.join(ROOT, f), 'utf8'); }).join('\n');
  say(!/require\(['"]tesseract\.js['"]\)|@tesseract\.js-data|\.ocr-langs/.test(refs) ? true : 'FAIL', '截图翻译不再引用本地 OCR(tesseract / 语言包)');
} catch (e) { say('FAIL', '本地 OCR 退役断言异常: ' + e.message); }

console.log('  ---- ' + (fail ? fail + ' FAIL' : '0 FAIL') + ' / ' + warn + ' WARN ----');
process.exit(fail ? 1 : 0);
