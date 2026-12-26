'use strict';
// G-BOOT 前端启动可执行性: 用 DOM 桩件在 node vm 里把 lang.js + app.js 真正跑一遍
//   坑源: 启动动画是个 async IIFE, 里面 var t 遮蔽了全局取词函数 t → 每次加载都静默抛错、
//         动画从未播放, 而当时的语法/静态门禁全绿(M-20260911-01)。静态检查查不出"能不能跑起来"。
//   三道断言: ①顶层加载无异常 ②加载后无 unhandledRejection(async IIFE 的静默失败都在这里现形)
//             ③启动动画各品牌分支能正确调用 simpleBoot / starryBoot
//   桩件口径: 按 index.html 里真实存在的 id 给元素桩, 不存在的给 null —— 这样"无守卫地取一个不存在的 id"
//             会真的抛错(正是要抓的), 而正常的 if(\$('x')) 守卫写法不受影响。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..', '..');
const PUB = path.join(ROOT, 'src', 'web', 'public');
const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8');
const ids = new Set();
for (const mm of html.matchAll(/\bid="([^"]+)"/g)) ids.add(mm[1]);

// 真实 DOM 会给 style.cssText 做 CSS 解析(内置样式随后可读), 桩件必须照做,
// 否则"初始透明态"这类断言根本读不到(2026-09-11 踩过)
function mkStyle() {
  const st = { setProperty(k, v) { st[k] = v; }, removeProperty(k) { delete st[k]; } };
  Object.defineProperty(st, 'cssText', {
    get() { return st._t || ''; },
    set(v) {
      st._t = String(v);
      String(v).split(';').forEach(function (d) {
        const i = d.indexOf(':');
        if (i > 0) { const k = d.slice(0, i).trim(); const val = d.slice(i + 1).trim(); if (k) st[k] = val; }
      });
    }
  });
  return st;
}
function el(tag) {
  const e = {
    tagName: String(tag || 'div').toUpperCase(), style: mkStyle(),
    dataset: {}, children: [], _text: '', _html: '', _v: '', _c: false,
    options: [], selectedIndex: 0, files: [], naturalWidth: 100, naturalHeight: 100,
    classList: (function () { const set = new Set(); return { add(c) { set.add(c); }, remove(c) { set.delete(c); }, contains(c) { return set.has(c); }, toggle(c, force) { const want = force === undefined ? !set.has(c) : !!force; if (want) set.add(c); else set.delete(c); return want; } }; })(),
    appendChild(c) { e.children.push(c); return c; }, removeChild() {}, insertBefore() {}, remove() {},
    addEventListener(type, fn) { if (!e._ev) e._ev = {}; e._ev[type] = fn; }, removeEventListener() {}, dispatchEvent() {},
    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
    // 真实 DOM 里 innerHTML 之后 querySelector 是查得到的; 返回 null 会让 plgCard 之类误报(桩件噪声)
    querySelector(sel) { if (!e._qs) e._qs = {}; if (!e._qs[sel]) e._qs[sel] = el('div'); return e._qs[sel]; },
    querySelectorAll() { return []; },
    focus() {}, blur() {}, click() {}, contains() { return false; },
    // canvas 2D 上下文桩: fx.js(AGC 源码月面背景)会同步调用一些 ctx 方法, 返回 null 会误报
    getContext() { return { canvas: e, globalAlpha: 1, globalCompositeOperation: '', fillStyle: '', strokeStyle: '', lineWidth: 1, shadowBlur: 0, shadowColor: '', filter: '',
      clearRect() {}, fillRect() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, arc() {}, ellipse() {},
      save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, setTransform() {}, drawImage() {},
      fillText() {}, measureText(s) { return { width: String(s).length * 6 }; },
      createLinearGradient() { return { addColorStop() {} }; }, createRadialGradient() { return { addColorStop() {} }; },
      getImageData() { return { data: [] }; }, putImageData() {} }; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 }; }
  };
  Object.defineProperty(e, 'textContent', { get() { return e._text; }, set(v) { e._text = String(v); } });
  Object.defineProperty(e, 'innerHTML', {
    get() { return e._html; },
    set(v) {
      e._html = String(v);
      // 真实 DOM 里给 innerHTML 赋值会替换掉所有子节点 —— 桩件必须照做, 否则"重建后旧节点应消失"这类断言永远失败
      e.children.length = 0;
      if (e._qs) e._qs = {};
      // 极简解析: 只认 class="x" 与 style="..." 的配对, 让门禁能断言 innerHTML 构建出来的内容
      // (本项目的卡片/面板大量用 innerHTML 拼, 不解析就只能断言到"外层存在"这一层)
      if (!e._qs) e._qs = {};
      const re = /<([a-zA-Z][\w-]*)([^>]*)>/g;
      let m;
      while ((m = re.exec(e._html)) !== null) {
        const tag = m[1].toLowerCase(), attrs = m[2];
        const cls = (attrs.match(/class="([^"]*)"/) || [])[1];
        const st = (attrs.match(/style="([^"]*)"/) || [])[1];
        const srcAttr = (attrs.match(/src="([^"]*)"/) || [])[1];
        const child = el(tag);
        if (st) child.style.cssText = st;
        if (srcAttr) child.src = srcAttr;
        if (cls) for (const c of cls.split(/\s+/)) if (c) e._qs['.' + c] = child;
        if (!e._qs[tag]) e._qs[tag] = child;
      }
    }
  });
  Object.defineProperty(e, 'value', { get() { return e._v; }, set(v) { e._v = String(v); } });
  Object.defineProperty(e, 'checked', { get() { return e._c; }, set(v) { e._c = !!v; } });
  return e;
}
const byId = {}; // 同一 id 的桩件实例缓存(要在断言里检查渲染结果, 所以必须模块级)
function makeSandbox() {
  for (const k of Object.keys(byId)) delete byId[k]; // 每个沙箱独立的元素实例
  const sb = {
    console, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    localStorage: (function () { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; })(),
    navigator: { clipboard: { writeText: async () => {} }, userAgent: 'gate' },
    location: { search: '', href: 'http://127.0.0.1/', hash: '' },
    innerWidth: 1280, innerHeight: 800, outerWidth: 1280, outerHeight: 800, devicePixelRatio: 1, // fx.js 会读这几个浏览器全局
    URLSearchParams, Blob: function () {}, FileReader: function () {}, XMLHttpRequest: function () {},
    URL: { createObjectURL: () => '', revokeObjectURL() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    // 打桩数据必须像真的: 初始化里的渲染函数大多在 await 之后才跑, 数据太薄就永远跑不到渲染路径
    // (2026-09-11 教训: 数据源表体为空这类回归, 桩件返回 {} 时完全测不出来)
    fetch: async (u) => {
      const s = String(u);
      const J = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
      if (s.indexOf('/api/status') >= 0) return J({ vrcOn: false, vrc: { running: false, oscEnabled: false }, time: 1, current: { text: 'x' }, sources: [{ id: 'hardware', enabled: true, priority: 10, intervalMs: 2000 }, { id: 'pages', enabled: true, priority: 5, intervalMs: 8000 }, { id: 'media', enabled: false, priority: 30, intervalMs: 2000 }] });
      if (s.indexOf('/api/plugins') >= 0) return J([{ id: 'friend-welcome', name: 'friend-welcome', version: '1.3.0', enabled: true, approved: true, permissions: {}, description: 'd' }]);
      if (s.indexOf('/api/config') >= 0) return J({ pages: [{ text: 'hello' }], rotationMs: 8000, sources: [], lang: 'zh-CN', ocrtl: {}, swearFilter: {}, pluginsSecurity: {}, branding: 'normal' });
      if (s.indexOf('/api/logs') >= 0) return J({ lines: ['[INFO] x'], tail: ['[INFO] x'] });
      if (s.indexOf('/api/env') >= 0) return J({ node: { version: '24' }, systemPython: null, portablePython: null, media: false, livetranslate: false });
      if (s.indexOf('/api/version') >= 0) return J({ version: '1.3.2', newer: false });
      return J({});
    },
    alert() {}, confirm: () => true, prompt: () => null,
    document: {
      // 同一 id 返回同一实例: 这样门禁能在初始化跑完后检查"渲染进去了没有"
      getElementById: (id) => { if (!ids.has(id)) return null; if (!byId[id]) byId[id] = el('div'); return byId[id]; },
      createElement: (t) => el(t),
      querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, removeEventListener() {},
      body: el('body'), documentElement: el('html'), head: el('head'), title: ''
    }
  };
  sb.window = sb; sb.self = sb; sb.globalThis = sb;
  return sb;
}
const problems = [];
const pageErrs = [];   // 2026-10-05: 必须在模块级 —— 之前声明在 try 块内, 汇总处看不见, 一引用就抛错,
                       // 结果"有异常"打印了、process.exitCode 那行却没跑到, 退出码仍是 0(反证才发现)
// 2026-09-25: 每个沙箱都要先执行 lang.js —— 浏览器里它在 <head> 最先加载, 而 app.js/app-security.js 都依赖 tr()。
// (此前阶段 2/3 只跑 ui 文件, 靠 app-security.js 自己定义 tr 才没暴露; tr 归位到 lang.js 后必须显式补上。)
const LANG_SRC = fs.readFileSync(path.join(PUB, 'lang.js'), 'utf8');
function runUi(sbx, files) { vm.runInNewContext(LANG_SRC, sbx, { filename: 'lang.js' }); for (const fp of files) vm.runInNewContext(fs.readFileSync(fp, 'utf8'), sbx, { filename: path.basename(fp) }); return sbx; }
const sb = makeSandbox();
const rejections = [];
process.on('unhandledRejection', function (e) { rejections.push(e && e.message ? e.message : String(e)); });
try {
  vm.runInNewContext(fs.readFileSync(path.join(PUB, 'lang.js'), 'utf8'), sb, { filename: 'lang.js' });
  // 取词函数必须在这一刻就可用(lang.js 在 <head> 最先加载): app.js 会在 app-security.js 之前就有可能调 tr,
  // 而 app-security.js 才是最后执行的那个 —— 2026-09-25 实机症状就是 "[前端] Promise拒绝: tr is not defined"。
  {
    const trEarly = sb.window && sb.window.tr;
    if (typeof trEarly !== 'function') problems.push('lang.js 执行后 tr 还不可用(app.js 比它晚、却又依赖它)');
    else if (trEarly('bootTagline') === 'bootTagline') problems.push('lang.js 执行后 tr 取不到文案(词典没生效?)');
    else if (sb.window.t !== sb.window.tr) problems.push('lang.js 没把 window.t 指向同一个取词函数(兼容别名丢了)');
  }
  // 2026-10-05: 页面里的运行时错误必须算失败。此前这类错误只被沙箱打印出来(形如 [api] #advHwAccel ReferenceError),
  // 判定却看不见 -> 出现"门禁 PASS, 但页面白屏"(实测: 给 __dsel.get() 赋值那一行, 整页卡在启动画面)。
  // 做法: 跑 UI 文件之前把沙箱 console 包一层, 只收集运行时错误, 照旧打印, 最后并进 problems。
  try {
    const base = sb.console || {};
    const wrap = function (name) {
      const orig = typeof base[name] === 'function' ? base[name].bind(base) : function () {};
      return function () {
        const s = Array.prototype.slice.call(arguments).join(' ');
        if (/ReferenceError|TypeError|SyntaxError|is not a function/.test(s)) pageErrs.push(s);
        orig.apply(null, arguments);
      };
    };
    sb.console = Object.assign({}, base, { error: wrap('error'), warn: wrap('warn'), log: wrap('log') });
  } catch (e) { problems.push('沙箱 console 包装失败: ' + e.message); }

  // 执行顺序 = index.html 里 script src 的真实顺序(app.js 先定义 $/feErr, 主题与动效在其后)
  const { uiJsOrder } = require('./_ui-files.js');
  for (const fp of uiJsOrder(ROOT)) {
    vm.runInNewContext(fs.readFileSync(fp, 'utf8'), sb, { filename: path.basename(fp) });
  }
  // 主题与星空背景(2026-09-11 从 index.html 内联块迁出)必须仍挂在 index.html 的外链里 ——
  // 已经由上面的 uiJsOrder 统一加载, 这里只做"有没有被漏挂"的断言
  const orderNames = uiJsOrder(ROOT).map((f) => path.basename(f));
  for (const f of ['theme.js', 'fx.js']) if (orderNames.indexOf(f) < 0) problems.push('index.html 外链里缺少 ' + f);
} catch (e) {
  let msg = e.message;
  const mm = /^([A-Za-z_$][\w$]*) is not defined$/.exec(msg);
  if (mm && ids.has(mm[1])) msg += ' —— 裸标识符访问 DOM id(依赖浏览器命名访问), 请改用 $(' + "'" + mm[1] + "'" + ') 并加守卫';
  problems.push('app.js 顶层加载抛错: ' + msg);
}

// 跨文件契约: app.js 依赖这两个全局(切语言时重挂主题名 / 重开动效时重启星空)
if (typeof sb.__reThemeLabels !== 'function') problems.push('theme.js 未导出 window.__reThemeLabels(app.js 切语言时要用)');
else { try { sb.__reThemeLabels(); } catch (e) { problems.push('__reThemeLabels() 抛错: ' + e.message); } }
if (typeof sb.__fxRestart !== 'function') problems.push('fx.js 未导出 window.__fxRestart(app.js 重开动效时要用)');
// 主题系统必须**真的应用了**(只断言不抛错是不够的: setTheme 静默失效也会"不报错")
const de = sb.document && sb.document.documentElement;
if (!de || !de.style || !de.style['--bg']) problems.push('theme.js 未应用主题变量(原始 setTheme 可能没跑到)');
const tn = byId['themeName'];
if (tn && !String(tn.textContent || '').trim()) problems.push('#themeName 未被主题系统写入显示名');
else if (tn && /theme[A-Z]/.test(String(tn.textContent))) problems.push('#themeName 显示的是 i18n 键而不是文案: ' + tn.textContent);
const tr = sb.tr, tw = sb.window && sb.window.t;
try {
  if (typeof tr !== 'function') problems.push('未定义 i18n 取词函数 tr()');
  else if (tr('bootTagline') === 'bootTagline') problems.push('tr("bootTagline") 取不到文案(lang.js 未生效或键缺失)');
  if (typeof tw !== 'function') problems.push('window.t 兼容别名缺失(index.html 内联块会失去翻译)');
  else if (typeof tr === 'function' && tw('bootTagline') !== tr('bootTagline')) problems.push('window.t 与 tr 取值不一致');
} catch (e) { problems.push('i18n 取词断言抛错(脚本可能未执行到字典初始化): ' + e.message); }

const lines = app.split(/\r?\n/);
const mk = lines.findIndex((l) => l.indexOf('启动动画(品牌感知)') >= 0);
let me = -1;
for (let i = mk + 1; i < lines.length; i++) { if (/^\}\)\(\);$/.test(lines[i].trim())) { me = i; break; } }
const bootSrc = (mk >= 0 && me > mk) ? lines.slice(mk + 1, me + 1).join('\n') : null;
if (!bootSrc) problems.push('未能从 app.js 抽取启动动画 IIFE(标记被改动?)');

async function bootBranch(branding, skin) {
  const calls = [];
  const b = {
    console, t: () => 'T', tr: () => 'T', setTimeout: () => 0, setInterval: () => 0, clearInterval() {},
    simpleBoot: () => calls.push('simpleBoot'), starryBoot: () => calls.push('starryBoot'),
    playSpecialVideo: () => calls.push('special'), syncQuickPlg() {},
    fetch: async () => ({ json: async () => ({ branding: branding, specialEvents: [] }) }),
    window: skin ? { VRCB_SKIN: { resolve: () => skin } } : {},
    document: { getElementById: () => null, createElement: () => el('div'), body: el('body') }
  };
  try { await vm.runInNewContext(bootSrc, b, { filename: 'boot.js' }); }
  catch (e) { return { calls: calls, err: e.message }; }
  return { calls: calls, err: null };
}
const SEA = { c1: '#f59e0b', c2: '#f87171', greet: '秋意渐浓', deco: '🍂' };
(async function () {
  try {
  for (let i = 0; i < 25; i++) await new Promise((r) => setImmediate(r)); // 让 await 链上的渲染跑完
  for (const r of rejections) problems.push('加载期出现未处理的 Promise 拒绝: ' + r);
  // 渲染内容断言: 光"不报错"不够, 关键列表必须真的有子节点
  const rowsEl = byId['srcRows'];
  if (!rowsEl) problems.push('index.html 缺少 #srcRows');
  else if (!rowsEl.children.length) problems.push('数据源表格 #srcRows 渲染后仍为空(渲染函数可能被异常打断)');
  const plgEl = byId['plugCards'];
  if (plgEl && !plgEl.children.length) problems.push('插件卡片 #plugCards 渲染后仍为空');
  // 卡片级控件必须在**卡片头**(.plgcard-ctrl, 常显) —— 不能塞进会被 loadPlgSettings 用 innerHTML 重写的
  // 折叠设置区(M-20260919-03: 优先级输入框就是这样"建好了又被抹掉", 用户看到的是"没有优先级设定框";
  // 同一个坑 M-20260911-47 已经踩过一次: 删除按钮当时也在折叠区里, 不展开根本看不到)。
  try {
    if (typeof sb.plgCard !== 'function') problems.push('plgCard 未导出(无法断言插件卡片控件布局)');
    else {
      const cardEl = sb.plgCard({ id: 'plg-prio-probe', name: 'probe', version: '1.0.0', approved: true, enabled: true, priority: null });
      const ctrl = cardEl.querySelector('.plgcard-ctrl');
      const found = [];
      (function walk(el, depth) {
        if (!el || !el.children || depth > 2) return;
        for (const c of el.children) { if (c.tagName === 'INPUT') found.push(c); walk(c, depth + 1); }
      })(ctrl, 0);
      if (!found.length) problems.push('插件卡片的卡片头里没有优先级输入框(控件被挂到了会被重渲染的折叠区?)');
      else if (!String(found[0].placeholder || '').length) problems.push('优先级输入框没有占位提示(留空 = 插件自带默认)');
      else if (String(found[0].title || '').indexOf('优先级') < 0 && String(found[0].title || '').length < 4) problems.push('优先级输入框缺少说明性 title');
    }
  } catch (e) { problems.push('插件卡片控件断言异常: ' + e.message); }

  // 通用插件设置表单(2026-09-20): manifest.settings 由控制台自动渲染 —— 密钥不回显、bool/number 形状对、label 转义
  try {
    if (typeof sb.plgSettingsForm !== 'function') problems.push('plgSettingsForm 未导出(通用插件设置表单没有实现)');
    else {
      const host = el('div');
      sb.plgSettingsForm({ id: 'probe', apiMethods: ['test', 'status'], settingsUi: [
        { key: 'apiKey', label: 'API Key', type: 'password', secret: true, set: true, hint: 'hint' },
        { key: 'uname', label: '<img src=x onerror=alert(1)>', type: 'text', value: 'A1' },
        { key: 'ms', label: 'ms', type: 'number', value: 1500 },
        { key: 'on', label: 'on', type: 'bool', value: true }
      ] }, host);
      const inputs = [], btns = [], spans = [];
      (function walk(n, d) { if (!n || !n.children || d > 3) return; for (const c of n.children) { if (c.tagName === 'INPUT') inputs.push(c); else if (c.tagName === 'BUTTON') btns.push(c); else if (c.tagName === 'SPAN') spans.push(c); walk(c, d + 1); } })(host, 0);
      if (inputs.length !== 4) problems.push('设置表单没有渲染出 4 个输入框(实际 ' + inputs.length + ')');
      const pw = inputs.filter(function (i) { return i.type === 'password'; });
      if (pw.length !== 1) problems.push('密钥字段没有渲染成 password 输入框');
      else if (!String(pw[0].placeholder || '').length) problems.push('密钥输入框缺少"已保存/未填写"占位提示');
      else if (pw[0].value) problems.push('密钥输入框回显了值(密钥不能进前端)');
      const chk = inputs.filter(function (i) { return i.type === 'checkbox'; });
      if (chk.length !== 1 || chk[0].checked !== true) problems.push('bool 字段没有渲染成已勾选的复选框');
      if (!btns.some(function (x) { return String(x.textContent || '').indexOf('测试') >= 0; })) problems.push('有 api.test 的插件没有出现「测试连接」按钮');
      if (spans.some(function (x) { return String(x.innerHTML || '').indexOf('<img') >= 0; })) problems.push('插件 label 里的 HTML 没有被转义(manifest 是外部输入)');
      if (!spans.some(function (x) { return String(x.innerHTML || '').indexOf('&lt;img') >= 0; })) problems.push('转义后的 label 没出现在表单里(转义函数可能没接上)');
      // 保存后必须让插件重新读配置 —— 否则会出现"关了弹幕带昵称还带昵称"(2026-09-25 用户实机)
      if (app.indexOf("plugCall(p.id,'reloadConfig'") < 0) problems.push('保存插件设置后没有调用 reloadConfig(改了设置要重启插件才生效, 用户会以为设置没用)');
    }
  } catch (e) { problems.push('插件设置表单断言异常: ' + e.message); }

  // 启动动画(默认/皮肤路径走 simpleBoot): 图标是异步取的, 必须等它就绪再整体淡入,
  // 否则会出现"文字先到、图标后蹦"(M-20260911-10)
  try {
    if (typeof sb.simpleBoot !== 'function') problems.push('未定义 simpleBoot');
    else {
      sb.simpleBoot('#3b82f6', '#7dd3fc', '', '*', 'VRCLiveBoard', 'tag');
      const body = sb.document.body;
      const ov = body.children[body.children.length - 1];
      if (!ov) problems.push('simpleBoot 未向 body 挂载覆盖层');
      else {
        if (ov.style.opacity === '0') problems.push('simpleBoot 整体被隐藏: 会先闪出控制台页面再播动画');
        const wrap = ov.querySelector('.bwrap');
        if (!wrap) problems.push('simpleBoot 缺少内容容器 .bwrap(图标与文字无法整组出现)');
        else if (wrap.style.opacity !== '0') problems.push('simpleBoot 内容初始不是透明态: 图标会比文字晚出现(当前 opacity=' + JSON.stringify(wrap.style.opacity) + ')');
        const img = ov.querySelector('img');
        // 图标必须走 107KB 的小图: 用回 /api/icon(2.4MB 大图)就会重新变滞后(M-20260911-11)
        if (!img) problems.push('simpleBoot 里找不到图标元素');
        else if (img.src === '/api/icon' || (img.src || '').indexOf('/api/icon') === 0) problems.push('启动动画又用回了 /api/icon 大图(2.4MB), 图标会滞后');
        else if (img.src !== '/icon-256.png') problems.push('启动动画图标不是小图 icon-256.png(实际 ' + JSON.stringify(img.src) + ')');
        if (html.indexOf('rel="preload"') < 0 || html.indexOf('/icon-256.png') < 0) problems.push('index.html 缺少 icon-256.png 的 preload(图标会晚到)');
        if (img && img._ev && img._ev.load) {
          img._ev.load();
          if (wrap && wrap.style.opacity !== '1') problems.push('图标就绪后启动动画内容没有淡入');
        } else problems.push('simpleBoot 未给图标注册 load 监听');
      }
    }
  } catch (e) { problems.push('simpleBoot 断言异常: ' + e.message); }
  if (bootSrc) {
    const cases = [
      ['normal 无皮肤', 'normal', null, 'simpleBoot'],
      ['normal 有皮肤', 'normal', SEA, 'simpleBoot'],
      ['starry', 'starry', null, 'starryBoot']
    ];
    for (const c of cases) {
      const r = await bootBranch(c[1], c[2]);
      if (r.err) problems.push('启动动画 ' + c[0] + ' 抛错: ' + r.err);
      else if (r.calls.indexOf(c[3]) < 0) problems.push('启动动画 ' + c[0] + ' 未走到 ' + c[3] + '(实际: ' + (r.calls.join(',') || '无') + ')');
    }
  }
  } catch (e) {
    // 门禁自身的异常绝不能静默: 之前 byId 作用域写错, 异常被上面的 unhandledRejection 监听吞掉,
    // 结果是"什么都不打印 + 退出码 0", 门禁形同虚设(2026-09-11)
    problems.push('门禁自身执行异常(请修门禁): ' + ((e && e.stack) || e));
  }
    // 数据源表格: 数据没变不得整表重建(否则 pollStatus 每 5 秒会打断正在输入的优先级)(M-20260911-20)
  try {
    const tb = byId['srcRows'];
    if (!tb || typeof sb.renderSrcTable !== 'function') problems.push('#srcRows 或 renderSrcTable 缺失');
    else {
      sb._srcs = [{ id: 'hardware', enabled: true, priority: 10, intervalMs: 2000 }];
      sb.renderSrcTable(true);
      const mark = sb.document.createElement('i');
      tb.appendChild(mark);
      sb.renderSrcTable();                       // 数据没变 -> 必须原样保留(标记还在)
      if (tb.children.indexOf(mark) < 0) problems.push('数据没变时数据源表格仍被整表重建(正在输入的优先级会被打断)');
      sb._srcs = sb._srcs.concat([{ id: 'media', enabled: false, priority: 30, intervalMs: 2000 }]);
      sb.renderSrcTable();                       // 数据变了 -> 必须重建(标记消失)
      if (tb.children.indexOf(mark) >= 0) problems.push('数据变化后数据源表格没有重建');
      else if (tb.children.length !== 2) problems.push('重建后行数不对(期望 2, 实际 ' + tb.children.length + ')');
    }
  } catch (e) { problems.push('数据源表格重建断言异常: ' + e.message); }
// 动效开关(M-20260911-18): 关掉再打开必须重启星空画布; 已保存的设置必须在加载时生效
  try {
    const top = byId['animTop'], body = sb.document.body;
    let fxN = 0;
    if (typeof sb.__fxRestart === 'function') { const o = sb.__fxRestart; sb.__fxRestart = function () { fxN++; return o.apply(this, arguments); }; }
    if (!top || typeof top.onclick !== 'function') problems.push('#animTop 未接线(动效主开关)');
    else if (typeof sb.__fxRestart !== 'function') problems.push('fx.js 未导出 __fxRestart, 无法验证动效重启');
    else {
      top.onclick();
      if (!body.classList.contains('no-anim')) problems.push('动效主开关点击后没有关闭动效');
      top.onclick();
      if (body.classList.contains('no-anim')) problems.push('动效主开关再次点击没有恢复动效');
      if (!fxN) problems.push('动效重新打开时没有重启星空画布(__fxRestart 未被调用)');
    }
    const { uiJsOrder: order2 } = require('./_ui-files.js'); // 上面那个在 try 块作用域里, 这里重新取
    const sb2 = makeSandbox();
    sb2.localStorage.setItem('vrcbAnimMaster', '1');
    runUi(sb2, order2(ROOT));
    if (!sb2.document.body.classList.contains('no-anim')) problems.push('已保存的"关闭动效"在页面加载时没有被应用(主开关只存不读)');
  } catch (e) { problems.push('动效开关断言异常: ' + e.message); }
  // 主题持久化(M-20260911-19): 点选要写盘, 重开要恢复(此前 theme.js 无条件 setTheme('blue'), 重启即回默认)
  try {
    const { uiJsOrder: order3 } = require('./_ui-files.js');
    const loadInto = function (sbx) { return runUi(sbx, order3(ROOT)); };
    const base = loadInto(makeSandbox());
    if (typeof base.setTheme !== 'function') problems.push('theme.js 未导出 setTheme');
    else {
      base.setTheme('neon');
      if (base.localStorage.getItem('vrcbTheme') !== 'neon') problems.push('点选主题后没有写入 localStorage(vrcbTheme)');
      const again = makeSandbox();
      again.localStorage.setItem('vrcbTheme', 'neon');
      loadInto(again);
      if (again.document.documentElement.style['--bg'] !== base.document.documentElement.style['--bg']) problems.push('重开页面没有恢复上次选的主题(主题不持久化)');
    }
  } catch (e) { problems.push('主题持久化断言异常: ' + e.message); }
  // 截图翻译的提示方式(M-20260911-22): 旧版是按钮旁的内联提示 + 结果块, 新版移植成了 alert() 弹窗
  // (而且弹在整轮跑完之后)。这里用桩件真点一次: 既不许弹窗, 也要看到提示与结果落在页面上。
  try {
    const { uiJsOrder: order4 } = require('./_ui-files.js');
    let alerts = 0;
    const mk = function (payload) {
      const s = makeSandbox();
      const defFetch = s.fetch;
      s.alert = function () { alerts++; };
      s.fetch = async function (u, o) {
        if (String(u).indexOf('/api/ocrtl') >= 0) return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
        return defFetch(u, o);
      };
      runUi(s, order4(ROOT));
      return s;
    };
    const okSb = mk({ ok: true, result: { translated: '视觉译文内容', model: 'test-model', vision: true } });
    const okBtn = okSb.document.getElementById('btnShot'), okMsg = okSb.document.getElementById('shotMsg'), okOut = okSb.document.getElementById('shotOut');
    if (!okMsg) problems.push('index.html 缺少 #shotMsg(截图翻译的按钮旁提示)');
    else if (!okOut) problems.push('index.html 缺少 #shotOut(截图翻译的结果块)');
    else if (!okBtn || typeof okBtn.onclick !== 'function') problems.push('#btnShot 未接线(截图翻译)');
    else {
      await okBtn.onclick();
      const txt = String(okOut.textContent || '');
      if (txt.indexOf('视觉译文内容') < 0) problems.push('截图翻译结束后没有把视觉模型译文写进 #shotOut');
      if (txt.indexOf('test-model') < 0) problems.push('截图翻译结果没有显示视觉模型名');
      if (String(okOut.style.display) !== 'block') problems.push('#shotOut 结果块没有显示出来');
      if (okBtn.disabled) problems.push('截图翻译结束后按钮没有恢复可点');
    }
    const badSb = mk({ ok: false, error: '已有一次截图翻译正在进行' });
    const badBtn = badSb.document.getElementById('btnShot'), badMsg = badSb.document.getElementById('shotMsg');
    if (badBtn && typeof badBtn.onclick === 'function' && badMsg) {
      await badBtn.onclick();
      if (String(badMsg.textContent || '').indexOf('已有一次截图翻译正在进行') < 0) problems.push('截图翻译失败时按钮旁没有提示失败原因');
    }
    if (alerts) problems.push('截图翻译仍然弹对话框(alert ' + alerts + ' 次), 旧版是按钮旁的内联提示');
  } catch (e) { problems.push('截图翻译提示断言异常: ' + e.message); }
  // 本地 OCR/识别方式已退役(2026-12-18): 不再有 #transMode; 翻译范围与三个参数仍必须"改了立刻落盘"。
  try {
    const { uiJsOrder: order5 } = require('./_ui-files.js');
    const s5 = makeSandbox();
    const calls = [];
    const def5 = s5.fetch;
    s5.fetch = async function (u, o) { calls.push({ url: String(u), opt: o || {} }); return def5(u, o); };
    runUi(s5, order5(ROOT));
    const modeSel = s5.document.getElementById('transMode');
    if (modeSel) problems.push('index.html 仍有 #transMode(识别方式/本地 OCR 已退役)');
    const scopeSel = s5.document.getElementById('transScope');
    // 自绘下拉(F-20260929-02): 断言方式与用户操作等价: 先 set 再 fire(不是伪造值)。
    if (scopeSel && s5.window && s5.window.__dsel && typeof s5.window.__dsel.get === 'function' && s5.window.__dsel.get('transScope') !== undefined) {
      s5.window.__dsel.set('transScope', 'smart');
      s5.window.__dsel.fire('transScope');
      await new Promise(function (r) { setTimeout(r, 0); });
      const hit0 = calls.filter(function (c) { return c.url.indexOf('/api/ocrtl-vision') >= 0 && String(c.opt.body || '').indexOf('promptMode') >= 0 && String(c.opt.body || '').indexOf('smart') >= 0; })[0];
      if (!hit0) problems.push('自绘下拉 #transScope 改翻译范围没有把 promptMode 发到 /api/ocrtl-vision');
      if (hit0 && String(hit0.opt.body || '').indexOf('mode') >= 0) problems.push('#transScope 落盘请求不应再带 mode(识别方式已退役)');
    }
    for (const id5 of ['ocrDelay', 'ocrDisplay', 'ocrLoops']) {
      const el5 = s5.document.getElementById(id5);
      if (el5 && typeof el5.onchange !== 'function') problems.push('#' + id5 + ' 未接线(改了不会落盘)');
    }
  } catch (e) { problems.push('翻译范围/参数落盘断言异常: ' + e.message); }
  // 本地视觉模型指引(LM Studio, 2026-12-18): 指引可展开; 填入按钮填 LM Studio 地址/推荐模型;
  // 读取本机模型与测试视觉连接走新接口并显示结果; 只调用接口, 绝不自动安装软件.
  try {
    const { uiJsOrder: orderLv } = require('./_ui-files.js');
    const sLv = makeSandbox();
    const callsLv = [];
    const defLv = sLv.fetch;
    sLv.fetch = async function (u, o) {
      callsLv.push({ url: String(u), opt: o || {} });
      if (String(u).indexOf('/api/ocrtl-vision/models') >= 0) return { ok: true, status: 200, json: async () => ({ ok: true, models: ['qwen/qwen3-vl-4b'] }), text: async () => '' };
      if (String(u).indexOf('/api/ocrtl-vision/test') >= 0) return { ok: true, status: 200, json: async () => ({ ok: true, model: 'qwen/qwen3-vl-4b', elapsedMs: 1234, translated: 'HELLO 世界' }), text: async () => '' };
      return defLv(u, o);
    };
    runUi(sLv, orderLv(ROOT));
    const dLv = sLv.document;
    const gLv = dLv.getElementById('lvGuide'), gbLv = dLv.getElementById('lvGuideBtn'), fillLv = dLv.getElementById('lvFillBtn');
    const mbLv = dLv.getElementById('lvModelsBtn'), tbLv = dLv.getElementById('lvTestBtn'), outLv = dLv.getElementById('lvTestOut');
    if (!gLv || !gbLv || !fillLv || !mbLv || !tbLv || !outLv) problems.push('缺少本地视觉模型指引控件(#lvGuide/#lvFillBtn/#lvModelsBtn/#lvTestBtn)');
    else {
      gLv.hidden = true;   // 桩件不解析 HTML hidden 属性, 手工设初态再点
      gbLv.onclick();
      if (gLv.hidden !== false) problems.push('#lvGuideBtn 没有展开/收起 LM Studio 指引');
      fillLv.onclick();
      if (dLv.getElementById('transApiBase').value !== 'http://127.0.0.1:1234/v1') problems.push('填入按钮没有把接口地址设为 LM Studio');
      if (dLv.getElementById('transApiModel').value !== 'qwen/qwen3-vl-4b') problems.push('填入按钮没有把模型设为 qwen/qwen3-vl-4b');
      await mbLv.onclick();
      if (!callsLv.some(function (c) { return c.url.indexOf('/api/ocrtl-vision/models') >= 0; })) problems.push('读取本机模型没有调用 /api/ocrtl-vision/models');
      const modelBox = dLv.getElementById('lvModels');
      if (!modelBox || !modelBox.children.some(function (b) { return String(b.textContent || '') === 'qwen/qwen3-vl-4b'; })) problems.push('读取本机模型后没有列出返回的模型');
      await tbLv.onclick();
      if (!callsLv.some(function (c) { return c.url.indexOf('/api/ocrtl-vision/test') >= 0; })) problems.push('测试视觉连接没有调用 /api/ocrtl-vision/test');
      if (String(outLv.textContent || '').indexOf('HELLO 世界') < 0) problems.push('测试视觉连接成功结果没有显示出来');
    }
  } catch (e) { problems.push('本地视觉模型指引断言异常: ' + e.message); }
  // VRChat 日志级别提醒(2026-12-19): OSCQuery 已判定 OSC 开, 但 VRChat Logging=Errors Only 时,
  // output_log 里没有 OnPlayerJoined -> 好友欢迎永远不触发; 必须显式提示改 Logging=Full.
  try {
    const { uiJsOrder: orderVrc } = require('./_ui-files.js');
    const sV = makeSandbox();
    const defV = sV.fetch;
    sV.fetch = async function (u, o) {
      const uu = String(u);
      if (uu.indexOf('/api/status') >= 0) return { ok: true, status: 200, json: async () => ({ vrcOn: true, vrc: { running: true, oscEnabled: true, oscPort: 9000, oscqueryPort: 13609, logFull: false }, time: 1, current: { text: 'x' }, sources: [] }), text: async () => '' };
      if (uu.indexOf('/api/ports/check') >= 0) return { ok: true, status: 200, json: async () => ({ udp9000: { occupied: true, pid: 23624, name: 'VRChat.exe' }, tcpAround: [], vrc: { running: true, oscEnabled: true, oscPort: 9000, logFull: false } }), text: async () => '' };
      return defV(u, o);
    };
    runUi(sV, orderVrc(ROOT));
    await new Promise(function (r) { setTimeout(r, 20); });
    const dV = sV.document;
    const warnV = dV.getElementById('vrcLogWarn');
    if (!warnV) problems.push('index.html 缺少 #vrcLogWarn(VRChat 日志级别提醒)');
    else if (warnV.hidden !== false || String(warnV.textContent || '').indexOf('Logging') < 0) problems.push('VRChat 日志为 Errors Only 时没有提示去把 Logging 改成 Full(好友欢迎依赖)');
    if (String((dV.getElementById('vrcText') || {}).textContent || '') !== '运行中') problems.push('OSCQuery 判定 OSC 已开时, VRChat 状态没有显示运行中');
    if (String((dV.getElementById('oscText') || {}).textContent || '') !== '已开启') problems.push('OSCQuery 判定 OSC 已开时, OSC 状态没有显示已开启');
    if (String((dV.getElementById('hpText') || {}).textContent || '').indexOf('日志级别') < 0) problems.push('日志级别为 Errors Only 时健康胶囊没有提示检查日志级别');
  } catch (e) { problems.push('VRChat 日志级别提醒断言异常: ' + e.message); }
  // 公告板预览随编辑同步(2026-12-19): textarea input 立即刷新预览/列表摘要/摘要页; 不自动保存; 宽度输入同步 maxWidth.
  try {
    const { uiJsOrder: orderBd } = require('./_ui-files.js');
    const sBd = makeSandbox();
    const defBd = sBd.fetch;
    const callsBd = [];
    sBd.fetch = async function (u, o) { callsBd.push({ url: String(u), opt: o || {} }); return defBd(u, o); };
    runUi(sBd, orderBd(ROOT));
    await new Promise(function (r) { setTimeout(r, 25); });
    const dBd = sBd.document;
    const taBd = dBd.getElementById('bdText'), prevBd = dBd.getElementById('bdPrev'), wrapBd = dBd.getElementById('bdWidth');
    if (!taBd || !prevBd) problems.push('公告板缺少 #bdText/#bdPrev(预览同步)');
    else {
      if (!taBd._ev || typeof taBd._ev.input !== 'function') problems.push('#bdText 未接线 input(编辑不会同步预览)');
      else {
        taBd.value = '第一行\n第二行ABC'; taBd._ev.input();
        if (String(prevBd.textContent) !== '第一行\n第二行ABC') problems.push('编辑公告板文本后 #bdPrev 没有同步更新');
        if (String(prevBd.style.width) !== 'auto' || String(prevBd.style.maxWidth) !== '28ch') problems.push('公告板预览宽度未按自动宽度/每行上限生效');
        const listBd = dBd.getElementById('bdList');
        const snBd = listBd && listBd.children[0] && listBd.children[0].querySelector('.snip');
        if (!snBd || String(snBd.textContent) !== '第一行') problems.push('编辑公告板文本后左侧列表摘要没有同步更新');
        if (String((dBd.getElementById('pageText') || {}).textContent || '').indexOf('第二行ABC') < 0) problems.push('编辑公告板文本后摘要页没有同步更新');
      }
      if (!wrapBd || !wrapBd._ev || typeof wrapBd._ev.input !== 'function') problems.push('#bdWidth 未接线 input(改宽度不会同步预览)');
      else {
        wrapBd.value = '20'; wrapBd._ev.input();
        if (String(prevBd.style.maxWidth) !== '20ch') problems.push('修改每行宽度后预览 maxWidth 没有同步变化');
        if (String(wrapBd.value) !== '20') problems.push('输入宽度时不应立刻改写正在编辑的数值');
      }
    }
    if (callsBd.some(function (c) { return c.url.indexOf('/api/config') >= 0 && c.opt && c.opt.method === 'POST'; })) problems.push('编辑公告板预览时不应自动保存配置');
  } catch (e) { problems.push('公告板预览同步断言异常: ' + e.message); }
  // 混音台 UI 结构/文案(2026-12-19): 工具栏分组、独立监听行、Cue 分区标题、更多设置移到底部、关键 tooltip 必须存在.
  try {
    const mixerSrc = fs.readFileSync(path.join(PUB, 'mixer-page.js'), 'utf8');
    if (mixerSrc.indexOf('mxpGroup') < 0 || mixerSrc.indexOf('mxpMonitorRow') < 0 || mixerSrc.indexOf('mxpSectionHead') < 0) problems.push('混音台工具栏分组/监听输出行/Cue 分区结构缺失');
    if (mixerSrc.indexOf("tr('vmCueStartTitle')") < 0 || mixerSrc.indexOf("tr('vmCueAtHint')") < 0 || mixerSrc.indexOf("tr('vmTipMute')") < 0) problems.push('混音台 Cue/按钮说明文案接线缺失');
    if (mixerSrc.indexOf('board.appendChild(adv);var cameras=[]') < 0) problems.push('混音台“更多设置”没有移动到 Cue 区域之后');
    if (mixerSrc.indexOf('mxpWarn{display:none') < 0) problems.push('混音台空警告条仍占位');
    if (mixerSrc.indexOf('/api/mixer/cue/play-slot') < 0 || mixerSrc.indexOf('/api/mixer/cue/stop-slot') < 0 || mixerSrc.indexOf('mxpCueTransport') < 0 || mixerSrc.indexOf("tr('vmCuePlay')") < 0 || mixerSrc.indexOf("tr('vmCueStopSlot')") < 0) problems.push('同步 CUE 每路独立的播放/停止按钮或接口接线缺失');
    if (mixerSrc.indexOf('state.cuePollBusy') < 0 || mixerSrc.indexOf('clearTimeout(state.cueTimer)') < 0 || mixerSrc.indexOf('state.cuePollAgain=true') < 0) problems.push('同步 CUE 轮询缺少 single-flight/旧 timer 清理：反复点按钮会叠加轮询链');
    if (mixerSrc.indexOf('c._ptxt!==ptxt') < 0 || mixerSrc.indexOf('c._st!==st') < 0) problems.push('同步 CUE 进度/状态仍在轮询时无条件写 DOM');
  } catch (e) { problems.push('混音台 UI 结构断言异常: ' + e.message); }
  // 环境检测 CABLE 检查(2026-12-26): /api/env 带 cable, 前端有独立重新检查按钮.
  try {
    const rAppCable = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8');
    const rSrvCable = fs.readFileSync(path.join(ROOT, 'src', 'web', 'server.js'), 'utf8');
    const rMgrCable = fs.readFileSync(path.join(ROOT, 'src', 'audio', 'mixer-manager.js'), 'utf8');
    if (rAppCable.indexOf("tr('envCable')") < 0 || rAppCable.indexOf('checkEnvCable') < 0 || rAppCable.indexOf("tr('envCableCheck')") < 0) problems.push('环境检测缺少 CABLE 状态行/独立检查按钮');
    if (rSrvCable.indexOf("'/api/env/cable'") < 0 || rSrvCable.indexOf('mixer.cableStatus()') < 0) problems.push('/api/env 未接入 CABLE 设备检测或缺少 /api/env/cable');
    if (rMgrCable.indexOf('async cableStatus(') < 0 || rMgrCable.indexOf('cable input|voicemeeter input|virtual audio cable') < 0) problems.push('MixerManager.cableStatus 缺少 CABLE Input/Output 设备匹配');
  } catch (e) { problems.push('环境检测 CABLE 断言异常: ' + e.message); }
  // 页内提示条(M-20260911-24): alert 全部换成 note(), 得真能显示出来
  try {
    const { uiJsOrder: order6 } = require('./_ui-files.js');
    const s6 = makeSandbox();
    runUi(s6, order6(ROOT));
    const el6 = s6.document.getElementById('note');
    if (!el6) problems.push('index.html 缺少 #note(页内提示条)');
    else if (typeof s6.note !== 'function') problems.push('app.js 未定义 note()(页内提示)');
    else {
      s6.note('测试提示内容', 'warn');
      if (el6.hidden !== false) problems.push('note() 没有把提示条显示出来');
      if (String(el6.textContent || '').indexOf('测试提示内容') < 0) problems.push('note() 没有把文字写进提示条');
    }
  } catch (e) { problems.push('页内提示断言异常: ' + e.message); }
  // 高危插件确认框(M-20260911-48): 输入 "插件名或 ID" 都必须能通过; 输错要有提示且不能放行
  try {
    const { uiJsOrder: order7 } = require('./_ui-files.js');
    const s7 = makeSandbox();
    runUi(s7, order7(ROOT));
    const nameKey = { 'friend-welcome': 'plgNameFriendWelcome', 'netease-lyrics': 'plgNameNetease' };
    const hp = { id: 'netease-lyrics', name: 'netease-lyrics', version: '1.1.3', permissions: { process: true }, description: 'x' };
    let allowed = 0;
    if (typeof s7.plgWarn !== 'function') problems.push('app.js 未导出 plgWarn(高危确认框)');
    else {
      s7.plgWarn(hp, function () { allowed++; });
      const row = s7.document.getElementById('plgTypeRow'), ti = s7.document.getElementById('plgTypeName');
      if (!row || row.style.display !== 'flex') problems.push('高危插件没有显示"输入名称确认"那一行');
      else if (!ti) problems.push('缺少 #plgTypeName 输入框');
      else {
        const btn = s7.document.getElementById('plgConfirm');
        const dispName = s7.tr(nameKey['netease-lyrics']);
        btn.disabled = false;                       // 跳过 5 秒倒计时(沙箱里 setInterval 不会真的跑)
        ti.value = dispName; btn.onclick();
        if (allowed !== 1) problems.push('按提示输入插件名(' + dispName + ')却被拒绝 —— 确认框只认 id 不认名称');
        ti.value = 'netease-lyrics'; btn.onclick();
        if (allowed !== 2) problems.push('输入插件 ID 也被拒绝');
        ti.value = '随便写的'; btn.onclick();
        if (allowed !== 2) problems.push('输入不匹配的内容竟然放行了');
      }
    }
  } catch (e) { problems.push('高危确认框断言异常: ' + e.message); }
  // 公告板列表项(M-20260911-49): 长文本要能被悬停查看(两行截断后的补偿), 且行结构带 .snip/.ops
  try {
    const { uiJsOrder: order8 } = require('./_ui-files.js');
    const s8 = makeSandbox();
    runUi(s8, order8(ROOT));
    s8.pages = [{ text: '第一行很长很长\n第二行' }, { text: '短' }];
    s8.renderBoard();
    const list = s8.document.getElementById('edlist');
    if (!list || !list.children.length) problems.push('renderBoard 没有渲染公告板列表');
    else {
      const first = list.children[0];
      const snip = first.querySelector('.snip');
      if (!first.querySelector('.ops')) problems.push('公告板列表项缺少 .ops(↑↓ 按钮区)');
      if (snip && !snip.title) problems.push('公告板列表项的长文本没有 title(两行截断后无法查看全文)');
    }
    // F-20261005-01 切片 4: 快捷开关自定义 —— 只做"按钮与钩子存在"的静态部分。
    // 说明: 桩件没有 parentNode/closest, 动态插入的节点也查不到(getElementById 只认 index.html 里的静态 id),
    // 所以"点编辑能拉出全量清单"这条**没法**在这个桩里做行为断言 —— 试过三版都误报, 已放弃,
    // 改为在浏览器里人工验收(见 docs/FEATURES/F-20261005-01)。这里只保证"接线还在"。
    try {
      if (!s8.document.getElementById('swEditBtn')) problems.push('快捷开关缺少编辑按钮 #swEditBtn');
      if (typeof s8.window.__swPanel !== 'function') problems.push('未暴露 window.__swPanel(快捷开关全量清单接不上)');
    } catch (e) { problems.push('快捷开关断言异常: ' + e.message); }
  } catch (e) { problems.push('公告板列表项断言异常: ' + e.message); }
  if (pageErrs.length) problems.push('页面控制台出现运行时错误(会让页面白屏/卡在启动画面): ' + pageErrs[0].slice(0, 140));
  // 性能回归约束(2026-12-20 全量性能检查): 每个断言对应一处实测过的空转/阻塞/泄漏, 防止改回旧写法.
  try {
    const rMain = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
    const rVrc = fs.readFileSync(path.join(ROOT, 'src', 'vrcstatus.js'), 'utf8');
    const rSrv = fs.readFileSync(path.join(ROOT, 'src', 'web', 'server.js'), 'utf8');
    const rMedia = fs.readFileSync(path.join(ROOT, 'src', 'sources', 'media.js'), 'utf8');
    const rCam = fs.readFileSync(path.join(ROOT, 'plugins', 'camera-path', 'index.js'), 'utf8');
    const rMgr = fs.readFileSync(path.join(ROOT, 'src', 'pluginsys', 'manager.js'), 'utf8');
    const rVrl = fs.readFileSync(path.join(ROOT, 'src', 'pluginsys', 'vrclog.js'), 'utf8');
    const rPin = fs.readFileSync(path.join(ROOT, 'src', 'pinyin.js'), 'utf8');
    const rDiag = fs.readFileSync(path.join(ROOT, 'src', 'diagperf.js'), 'utf8');
    const rFx = fs.readFileSync(path.join(PUB, 'fx.js'), 'utf8');
    const rApp = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8');
    const rMix = fs.readFileSync(path.join(PUB, 'mixer-page.js'), 'utf8');
    const rIdx = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
    const rSplashTest = fs.readFileSync(path.join(PUB, 'startup-test.html'), 'utf8');
    if (rMain.indexOf("require('./diagperf').arm") >= 0) problems.push('main.js 启动又自动 arm 性能取证(应按需只在特殊视频播放时开启)');
    if (rMain.indexOf('ime.warmup()') >= 0) problems.push('main.js 启动又预热拼音整句引擎(9–13s 主进程同步阻塞)');
    if (rMain.indexOf('pluginManager.scan()') >= 0) problems.push('main.js 又在 PluginManager 构造后重复 scan 全目录哈希');
    if (rPin.indexOf('kickWarmup') < 0 || rSrv.indexOf('ime.kickWarmup') < 0) problems.push('拼音整句引擎缺少首次使用才加载的 kickWarmup 接线');
    if (rVrc.indexOf('PID_CACHE_MS') < 0 || rVrc.indexOf('fs.readSync') < 0) problems.push('vrcstatus 未做日志增量读取/进程探测缓存');
    if (rSrv.indexOf('PORT_CHECK_TTL_MS') < 0 || rSrv.indexOf('PROC_NAME_TTL_MS') < 0) problems.push('端口体检缺少快照/进程名缓存');
    if (rSrv.indexOf('afterSettings !== beforeSettings') < 0) problems.push('插件只读 API 又会每次 persist 配置');
    if (rSrv.indexOf('src.setEnabled') < 0) problems.push('/api/sources 未通知媒体源启停(setEnabled)');
    if (rMedia.indexOf('resolvePythonAsync') < 0 || rMedia.indexOf('if (s.enabled) startHelper();') < 0) problems.push('媒体助手可能禁用时仍启动, 或缺少异步 Python 探测');
    if (rCam.indexOf('nextDiscoverAt') < 0 || rCam.indexOf('camApplyGen') < 0 || rCam.indexOf('logPortCache') < 0) problems.push('camera-path 缺少离线退避/日志端口缓存/apply 代际保护');
    if (rMgr.indexOf('vrclog.start()') >= 0 || rVrl.indexOf('function hasListeners') < 0) problems.push('vrclog 又会无条件常驻轮询');
    if (rDiag.indexOf('session && !session.endedAt') < 0) problems.push('diagperf 结束后仍会累积 mark 数据');
    if (rFx.indexOf('requestAnimationFrame') >= 0 || rFx.indexOf('setTimeout(tick') < 0 || rFx.indexOf('document.hasFocus()') < 0) problems.push('fx.js 又用回常驻 rAF 或未做失焦暂停');
    if (rIdx.indexOf('breathe') >= 0) problems.push('index.html 重新引入 breathe 无限 CSS 动画(软件渲染强制整页重绘)');
    if (rApp.indexOf('_statusBusy') < 0 || rApp.indexOf('clearInterval(probeTimer)') < 0 || rApp.indexOf('longFrames.length<120') < 0) problems.push('前端状态轮询防重入或特殊视频 interval 清理缺失');
    const envSeqIdx = rApp.indexOf('var _envRenderSeq=0;');
    const envSeqSnip = envSeqIdx < 0 ? '' : rApp.slice(envSeqIdx, envSeqIdx + 760);
    if (envSeqIdx < 0 || envSeqSnip.indexOf('if(!e||seq!==_envRenderSeq)return;') < 0 || envSeqSnip.indexOf("tb.innerHTML='';", envSeqSnip.indexOf("await (await fetch('/api/env'))")) < 0) problems.push('renderEnv 又会在 await 前清表/允许旧响应回填: 启动并发会重复显示两套环境检测行');
    if (rApp.indexOf("fetch('/api/diag/perf',{method:'POST'") < 0) problems.push('特殊视频开始前没有按需 arm 性能取证');
    if (rMix.indexOf('meterLists()') < 0 || rMix.indexOf('state.running?50:1000') < 0) problems.push('混音台 meter 轮询/元素缓存优化丢失');
    if (rSplashTest.indexOf('var iv=0;var t=setTimeout') < 0) problems.push('startup-test 预览 iframe 的 interval 仍可能泄漏');
    const rAgc = fs.readFileSync(path.join(PUB, 'agc-bg-data.js'), 'utf8');
    const agcWin = {}; vm.runInNewContext(rAgc, { window: agcWin });
    const agcBg = agcWin.__VRCB_AGC_BG;
    const agcFrags = (agcBg && agcBg.streams || []).reduce((a, s) => a.concat(s.fragments || []), []);
    if (!agcBg || agcBg.streams.length !== 2 || !agcBg.streams.some((s) => s.source === 'Luminary099') || !agcBg.streams.some((s) => s.source === 'Comanche055') || agcFrags.length < 12) problems.push('AGC 背景数据缺少 Luminary099/Comanche055 的真实源码摘录');
    if (rAgc.indexOf('BURN, BABY, BURN') < 0 || rAgc.indexOf('FLAGORGY') < 0) problems.push('AGC 背景数据缺少标志性运行源码(MASTER IGNITION / P63)');
    if (agcBg && agcBg.streams) {
      for (const st of agcBg.streams) for (const fr of (st.fragments || [])) {
        try {
          const srcLines = fs.readFileSync(path.join(ROOT, 'docs', 'AGC-APOLLO-11', st.source, fr.file), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
          const want = srcLines.slice(fr.from - 1, fr.to).map((x) => x.replace(/\t/g, '    ').replace(/\s+$/, ''));
          if (JSON.stringify(want) !== JSON.stringify(fr.lines)) problems.push('AGC 背景摘录与归档原文不一致: ' + st.source + '/' + fr.file + ':' + fr.from + '-' + fr.to);
        } catch (e) { problems.push('AGC 背景无法读取归档原文: ' + st.source + '/' + fr.file + ' (' + e.message + ')'); break; }
      }
    }
    if (rIdx.indexOf('<script src="/agc-bg-data.js"></script><script src="/fx.js"></script>') < 0) problems.push('index.html 未在 fx.js 前加载 agc-bg-data.js');
    if (rFx.indexOf('window.__VRCB_AGC_BG') < 0 || rFx.indexOf('fillText(') < 0 || rFx.indexOf('schedule(240)') < 0) problems.push('fx.js 未使用 AGC 数据绘制或缺少 4fps 节流');
    if (rFx.indexOf('prefers-reduced-motion') < 0 || rFx.indexOf('document.hidden') < 0) problems.push('AGC 背景缺少 reduced-motion / 隐藏页暂停');
    // 1.5「月光」月面反射构图: 月照只提供 CC BY-SA 3.0 轮廓/亮度 alpha 遮罩; 代码月亮无鼠标交互(2026-12-26 用户取消悬停源码)
    try {
      const moonMaskStat = fs.statSync(path.join(PUB, 'agc-moon-mask.png'));
      const moonMaskHead = fs.readFileSync(path.join(PUB, 'agc-moon-mask.png')).subarray(0, 24);
      if (moonMaskHead.readUInt32BE(16) !== 512 || moonMaskHead.readUInt32BE(20) !== 512 || moonMaskStat.size > 260000) problems.push('agc-moon-mask.png 必须是从 FullMoon2010.jpg 派生的 <=260KB / 512px 月面遮罩');
      if (agcBg && agcBg.hidden) problems.push('AGC 数据又带回了已取消的 hover-only hidden 摘录');
      if (rFx.indexOf('agc-moon-mask.png') < 0 || rFx.indexOf('__fxMetrics') < 0) problems.push('fx.js 未用月面遮罩或缺少只读诊断');
      if (rFx.indexOf('mousemove') >= 0 || rFx.indexOf('emeCode') >= 0 || rIdx.indexOf('emeCode') >= 0) problems.push('月面反射背景已取消悬停源码，fx.js/index.html 又出现鼠标交互/隐藏源码浮层');
      if (rFx.indexOf("b.globalAlpha=.15") >= 0) problems.push('代码月亮又叠回照片底纹(用户要求由代码本身明暗组成月亮)');
    } catch (e) { problems.push('月面遮罩/无悬停断言异常: ' + e.message); }
  } catch (e) { problems.push('性能回归约束断言异常: ' + e.message); }

  // LiveTranslate v1.0.2 适配约束(2026-12-22): 新数据目录/按天 TXT/状态读取必须走统一兼容层, 下载按钮指向 GitHub Releases.
  try {
    const rLtCompat = fs.readFileSync(path.join(ROOT, 'src', 'livetranslate-compat.js'), 'utf8');
    const rLtPlugin = fs.readFileSync(path.join(ROOT, 'plugins', 'livetranslate.js'), 'utf8');
    const rDict = fs.readFileSync(path.join(ROOT, 'src', 'dictation.js'), 'utf8');
    const rOcr = fs.readFileSync(path.join(ROOT, 'src', 'ocrtranslate.js'), 'utf8');
    const rApp2 = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8');
    if (rLtCompat.indexOf('livetrans_\\d{4}-\\d{2}-\\d{2}') < 0 || rLtCompat.indexOf("path.join(root, 'data', 'user_settings.json')") < 0) problems.push('LiveTranslate 兼容层缺少 v1.0.2 按天 TXT / data 设置路径');
    if (rLtPlugin.indexOf("require('../src/livetranslate-compat')") < 0) problems.push('LiveTranslate 语音字幕源未走 v1.0.2 兼容层');
    if (rDict.indexOf("require('./livetranslate-compat')") < 0) problems.push('听写未走 LiveTranslate v1.0.2 兼容层(会认不出按天 TXT)');
    if (rOcr.indexOf('ltCompat.loadSettings') < 0) problems.push('LiveTranslate 状态检测未兼容 data/user_settings.json');
    if (rApp2.indexOf('https://github.com/TheDeathDragon/LiveTranslate/releases') < 0) problems.push('LiveTranslate 下载按钮仍指向旧链接');
    const rLtHtml = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
    const rComp = fs.readFileSync(path.join(ROOT, 'src', 'composer.js'), 'utf8');
    if (rLtHtml.indexOf('id="ltShowOriginal"') < 0 || rLtHtml.indexOf('id="ltShowLang"') < 0) problems.push('翻译系统页缺少"显示原文/原文语种"勾选项');
    if (rApp2.indexOf('function saveLtDisplay') < 0 || rApp2.indexOf('ltShowOriginal') < 0 || rApp2.indexOf('ltShowLang') < 0) problems.push('显示原文/语种勾选未接线保存');
    if (rComp.indexOf('src.onSent(text)') < 0) problems.push('Composer 缺少发送回执钩子(onSent): 长译文分条会被抢占跳条');
    if (rLtPlugin.indexOf('s.onSent = function') < 0 || rLtPlugin.indexOf('chunkChatText') < 0 || rLtPlugin.indexOf('showOriginal') < 0) problems.push('语音字幕源缺少分条/原文/发送回执排队逻辑');
    if (rLtCompat.indexOf('function chunkChatText') < 0 || rLtCompat.indexOf('function formatTranscriptEntry') < 0 || rLtCompat.indexOf('function readLanguageMap') < 0) problems.push('LiveTranslate 兼容层缺少显示分条/原文语种能力');
    if (rLtHtml.indexOf('id="ltFastMode"') < 0 || rLtHtml.indexOf('id="ltRecentWrap"') < 0 || rLtHtml.indexOf('id="ltRecent"') < 0) problems.push('翻译系统页缺少快节奏开关或最近字幕回看面板');
    if (rApp2.indexOf('ltFastMode') < 0 || rApp2.indexOf('loadLtRecent') < 0 || rApp2.indexOf('/api/ocrtl-lt?recent=') < 0) problems.push('快节奏开关/最近字幕回看未接线');
    if (rLtPlugin.indexOf('startNextFast') < 0 || rLtPlugin.indexOf('fastActive') < 0) problems.push('语音字幕源缺少快节奏自适应合并逻辑');
    if (rLtCompat.indexOf('function recentTranscriptEntries') < 0) problems.push('LiveTranslate 兼容层缺少最近字幕回看读取');
  } catch (e) { problems.push('LiveTranslate v1.0.2 适配约束断言异常: ' + e.message); }

  console.log('[G-BOOT frontend-boot] 前端启动: 顶层加载 ' + (problems.length ? '有异常' : '正常') + ' / 控件桩 ' + ids.size + ' 个 id');
for (const p of problems) console.log('  -> FAIL ' + p);
  process.exitCode = problems.length ? 1 : 0; // 用 exitCode: process.exit 在管道下会丢掉未刷新的输出
})();
