# 第三方组件与许可证清单(THIRD-PARTY)

> **用途**: 记录"我们用了谁的代码/素材、什么许可证、随不随包出厂"。依赖的**机器基线**在 `docs/SECURITY-BASELINE.json`(dep-audit 盯版本与产物哈希); 本文件管的是它管不到的那一层: **许可证、来源、分发方式**。
> **维护口径**: 只写**核实过**的字段(版本取自 `package.json` / `package-lock.json` / vendor 文件头); 没核实的写"待确认", 禁止照抄印象 —— 本文件第 2 节里的 `cptable 1.15.0` 就是一次"照抄印象会写错"的实例(那是代码页表版本, 不是 SheetJS 版本)。
> 建立于 2026-09-27(标准审计发现的 P2 缺章: 此前只有依赖哈希, 没有许可证与来源清单)。

## 1. 随包出厂(自包含版解压即用; 版本均为实测)

| 组件 | 版本 | 许可证 | 用途 | 位置 / 许可文本 |
| --- | --- | --- | --- | --- |
| electron | 43.8.4 | MIT(内嵌 Chromium / Node 各自许可) | 桌面外壳; 内嵌 Node **24.22.1**(`electron --version` 实测) | `node_modules/electron/dist/` — 自带 `LICENSE` 与 `LICENSES.chromium.html` ✓ |
| osc | 2.4.5 | MIT OR GPL-2.0(我们按 **MIT** 使用) | OSC UDP 发送 | `node_modules/osc` — 包内无 LICENSE 文件, 依 package.json 声明 |
| ws(经 `overrides` 固定) | 8.23.4 | MIT | osc 的传递依赖, 仅用 OSC UDP 发送; 1.4.9 起替代有高危通告的 8.21.3 | `node_modules/ws` — 包内自带 `LICENSE` ✓ |
| semver(经 @electron/get) | 7.8.6 | ISC | Electron 下载器的传递依赖; 1.4.9 起替代有中危通告的 7.8.5 | `node_modules/semver` — 包内自带 `LICENSE` ✓ |
| systeminformation | 5.33.19 | MIT | CPU / GPU / 内存 / 网速采集 | `node_modules/systeminformation` — 自带 `LICENSE` ✓ |

Lite 包不带 electron(需系统 Node 22+), 其余依赖由 npm 按需安装, 许可文本随包落地。
本地 OCR(`tesseract.js` + `@tesseract.js-data/chi_sim` / `jpn`)已于 **2026-12-18 用户拍板退役**并移除依赖; 截图翻译只走多模态视觉模型(见 DEV-NOTES 467)。

## 2. 插件 vendor(随插件出厂)

| 组件 | 版本 | 许可证 | 谁在用 | 备注 |
| --- | --- | --- | --- | --- |
| SheetJS `xlsx`(CJS 构建 `vendor/xlsx.js`) | 0.20.3 | Apache-2.0(SheetJS Community Edition) | friend-welcome / scheduled-board | 文件头只有 `(C) 2013-present SheetJS`, **许可证文本没有随 vendor 附带** |
| SheetJS `xlsx`(CJS 构建 `vendor/xlsx.js`) | **0.18.5** | Apache-2.0 | weather-board | **版本落后**, 已挂 PROCESS-02 §7 台账(M-20260904-01: 统一 0.20.3 + 回归 Excel 导入导出) |
| SheetJS `xlsx`(浏览器构建 `vendor/xlsx.full.min.js`) | 与同目录 `xlsx.js` 同源 | Apache-2.0 | 三个插件的面板 / 前端 | 文件头里的 `cptable{version:"1.15.0"}` 是**代码页表**版本, **不是** SheetJS 版本(已实测) |
| NAudio | 1.10.0 (net35 build) | MIT | 主程序混音台引擎（`src/audio/mixer/engine/`；旧插件副本已归档） | `src/audio/mixer/engine/NAudio.dll`; 许可全文 `src/audio/mixer/engine/NAudio.LICENSE.txt`（旧插件归档里另有 `LICENSE-MIT.txt` / `THIRD-PARTY-NOTICE.txt`）；上游 https://github.com/naudio/NAudio |

**✅ 已补齐(2026-09-27)**: 三个插件各自在**插件目录根**放了 `LICENSE-Apache-2.0.txt`(Apache-2.0 全文, 取自原 tesseract.js `LICENSE.md` 的规范文本; 该依赖已于 2026-12-18 退役, 插件内的许可副本继续保留)与 `THIRD-PARTY-NOTICE.txt`(声明: 组件/版本/上游/许可/我们只做原样拷贝)。放在**插件根而不是 vendor/** 是有意的: ① surface-scan 不扫 `.txt`, 所以不会让攻击面基线漂移; ② dep-audit 只监控 `plugins/<id>/vendor/` 的聚合哈希, 根目录新增文件不影响它; ③ 市场 zip 会带上这两个文件(许可随分发一起走)。**代价(已接受并记录)**: 授权哈希覆盖整个插件目录 → 三个插件各升一个补丁位(`friend-welcome 1.3.3` / `scheduled-board 2.0.1` / `weather-board 1.0.1`), **已装用户更新后需要重新授权一次**; `market/packages` 与 `market/index.json` 已同步重建。

## 2b. 开发工具 vendor(不随包)

| 组件 | 版本 | 许可证 | 谁在用 | 备注 |
| --- | --- | --- | --- | --- |
| Valve OpenVR SDK C# 绑定 `openvr_api.cs` | 取自 ValveSoftware/openvr 官方 headers | BSD-3-Clause | `scripts/vrkeyboard` 覆盖层键盘(开发工具) | 原样 vendor(文件头保留 Valve 版权); 只用于本机开发/验证, **不随产品包分发**。上游: https://github.com/ValveSoftware/openvr |

## 3. 用户侧按需安装(不由我们的 zip 分发)

| 组件 | 许可证 | 触发方式 | 说明 |
| --- | --- | --- | --- |
| Python(便携版或系统版) | PSF-2.0 | 控制台"环境检测"一键安装便携版; 或用户系统已装 | `src/pyhelper.js` 依次找系统 `python` 与 `.pydist\python.exe`; 官方 `python-embed.zip` 自带 `LICENSE.txt` ✓ |
| winsdk(PyPI) | MIT | pip 安装 | SMTC 媒体助手依赖; 缺失时媒体功能降级并在日志说明 |
| LiveTranslate(第三方程序，v1.0.0–1.0.2 为安装版/便携包) | 作者声明(**未核**) | 用户自行下载（<https://github.com/TheDeathDragon/LiveTranslate/releases>） | 我们只读它产出的 TXT 字幕记录：新版在 `<安装根>\data\transcripts\livetrans_*.txt`（默认按天/原文+译文），旧版在 `transcripts\livetrans_*_{original,translation,all}.txt`；**不再分发**, 也不进任何 zip |
| LM Studio | 第三方软件(**需自行确认其条款**) | 用户自行下载安装 | 可选本地视觉模型服务器(默认 `http://127.0.0.1:1234/v1`); **不随包、不自动安装**; 见 `docs/LOCAL-VISION.md` |
| Qwen3-VL-4B-Instruct (GGUF Q4_K_M) | Apache-2.0 (模型卡) | LM Studio 内搜索下载 | 可选本地视觉模型(约 3.3GB); **不随包**; 用户自行下载; 上游 https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct |

## 4. 素材

| 素材 | 状态 | 说明 |
| --- | --- | --- |
| `assets/videos/*.mp4`(当前 `fes-0615.mp4`, 7.5MB) | **已登记为 `local-only`: 仅本机测试用, 永不随包**(2026-09-27 用户说明: 该视频用于测试彩蛋功能是否完好) | 启动彩蛋视频, **只进自包含包**(Lite 排除); `events.json` 不入库, 打包时注入。**登记处: `docs/ASSET-PROVENANCE.json`** —— 只有 `source/license/confirmedBy` 三项填齐**且 `distribution` 不是 `local-only`** 的素材才随包; 否则 `make-dist` 会把它从包里移除、并在日志里点名(连指向它的彩蛋事件也一并跳过注入)。要改成随包必须**显式**把 `distribution` 写成 `package` 并补齐许可与确认人。发布前请确认素材来源 / 可分发性, 或换成自制素材 |
| 图标 / 主题 / 彩蛋代码 | 本项目自制 | — |
| 1.5 背景动效：Apollo 11 AGC 源码摘录（Luminary099 / Comanche055） | Public Domain Mark 1.0；`docs/AGC-APOLLO-11/LICENSE.md` | Virtual AGC / MIT Museum 整理的 Apollo 11 制导计算机转写；仓库 `chrislgarry/Apollo-11` commit `d2474c7`；17 段/302 行原样摘录进 `src/web/public/agc-bg-data.js`（仅 tab→4 空格），另含两条仅悬停月面反射路径时显示的 S-BAND ANTENNA R05 原句；完整原始转写与取样清单见 `docs/AGC-APOLLO-11/PROVENANCE.md`；不执行 AGC 代码。 |
| 1.5「月光」月面照片 `FullMoon2010.jpg` 及派生遮罩 `src/web/public/agc-moon-mask.png` | **CC BY-SA 3.0 Unported**（署名：Gregory H. Revera；来源 Wikimedia Commons；已裁剪/缩放/亮度转 alpha 改编，派生遮罩同许可） | 用户 2026-12-25 提供项目根目录的 `FullMoon2010.jpg` 并要求用作 1.5 月面；来源 <https://commons.wikimedia.org/wiki/File:FullMoon2010.jpg>，许可 <https://creativecommons.org/licenses/by-sa/3.0/>。原图归档 `docs/FEATURES/assets/FullMoon2010.jpg`（不随包）；运行时 `agc-moon-mask.png` 512×512，由 `scripts/dev/build-moon-mask.py` 生成；画布右下角保留摄影署名/许可/ADAPTED。`docs/ASSET-PROVENANCE.json` 已登记。 |

## 5. 规则(新增第三方组件时照做)

1. 新增或升级任何第三方组件(依赖 / vendor / 模型文件 / 素材), **在同一次提交里更新本文件** —— 否则 dep-audit 只看得见哈希, 看不见许可证与来源。
2. 版本以文件头或 `package.json` 的**实测值**为准, 不许照抄印象; 许可证以包内 LICENSE 文件或 `package.json` 的 `license` 字段为准, **两者都没有就写"待确认"并去上游核实**。
3. 许可证不明或来源说不清的组件 / 素材**不进包**: 素材走 `docs/ASSET-PROVENANCE.json` 登记(`make-dist` 会移除未登记的并点名, 且跳过注入指向它的事件); 组件走本文件与第 2 节的许可文本。**只做本机测试的素材写 `"distribution": "local-only"`** —— 永不随包, 也不需要许可(不发行就不涉及第 4 条)。
4. 插件的 `vendor/` 若引入第三方库, **同一目录树的插件根**必须带 `LICENSE-<许可>.txt` + `THIRD-PARTY-NOTICE.txt`(见第 2 节做法; 根目录放 txt 不会扰动攻击面/产物基线)。
5. **市场发布也受同一份禁入名单约束**: `make-market.js` 现在会跳过命中 `pack-exclude.json` 的 `forbiddenNamePatterns` 的插件 id("不进包的东西也不进市场"); 2026-09-27 修之前, 三个开发夹具曾被误当成官方插件写进市场索引。
6. 本文件不替代 `docs/SECURITY-BASELINE.json`(机器基线); 两者合起来才是"依赖 + 许可证"的完整面。

## 开发依赖(只在**构建期**使用, 不随发布包分发)

| 名称 | 许可 | 用途 | 影响范围 |
| --- | --- | --- | --- |
| **@node-rs/jieba** | MIT | 生成内置输入法词库时提供中文词表与**词频**(dict.txt) | 只在 scripts/build-pinyin-dict.js 跑的时候用; **不进发布包**; 产物 src/data/pinyin-dict.json 是词频统计结果(非代码), 来源已写进该文件的 meta.sources |
| **pinyin-pro** | MIT | 同上, 给词表注音(词组级多音字) | 同上 |

> 说明: 两个包由 npm i -D 安装, 发布包里没有它们; 词库文件是按词频排序的「词 + 拼音」数据, 随程序分发。

## 小鲸鱼图标 src/web/public/whale.svg(署名区)
- 来源: @deepseek-ai/dsh-web-frontend 的 dist/favicon.svg(DeepSeek Harness Web 前端 0.2.0-rc.2);
- 许可: MIT(该包 package.json 的 license 字段);
- 用途: 控制台署名区的纪念图标(鼠标悬停轻微游动), 与"使用 DeepSeek 开发"的署名同时出现;
- 说明: 该图形是 DeepSeek 的品牌标识, 按用户要求作**致谢/纪念**用途; 若日后对外分发需要更严格的商标合规, 一行即可替换。

## pinyin-input-method-engine(MIT, 运行时依赖)
- 用途: 内置输入法的**整句转换**(HMM/Viterbi)与拼音音节拆分;
- 许可: **MIT**(包的 package.json);
- 处理: 它的 dist 是 TS 直出的 ESM 且相对导入缺扩展名, Node 直接 import 会失败 -> 由 `scripts/build-pinyin-engine.js` 补扩展名后输出到 `build/pinyin-engine/`(**不改内容**);
- 体积提示: 包内含词典约 35MB; 当前只加载 HMM 一套(约 14MB), DAG 词组层待评估。

## opencc-js(MIT AND Apache-2.0, 运行时依赖)
- 用途: 输入法的**简->繁**转换(界面语言为繁體时, 候选词转成繁体; 支持词汇级消歧);
- 许可: MIT AND Apache-2.0(两者都宽松);
- 处理: **懒加载** —— 只有界面是繁體时才 require, 简体/英文界面完全不加载(包体约 6MB, 以词典为主);
- 说明: 没有引入任何第三方词库, 繁体靠转换。
