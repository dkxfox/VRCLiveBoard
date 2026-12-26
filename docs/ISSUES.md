# 问题登记表(ISSUES)

> GitHub Issues 已关闭(问题清单不对外),使用者反馈走群/私聊,由维护者登记到这里。
> 规则:**先登记再动手**;没有复现步骤的标 `NEED-REPRO` 并回问;修完必须写"验证方式"。
> **2026-12-25 核对**：`## 历史问题账` 为 2026-11 及以前的分区（17 张卡中 15 张已 FIXED），不要直接当未结清单。当前真正未结：M-20260904-01(OPEN)、M-20260903-06(NEED-REPRO)、M-20260925-08(OPEN) 与 V-20260927-01(PLANNED)。2026-11-23 起的混音台反馈按 DEV-NOTES 记录（当前收口见 468–477）；M-20260928-01 本地 OCR 处置已落地（M-20261218-01 / DEV-NOTES 467）；2026-12-19 新增 OSC 状态误判/好友欢迎触发问题（M-20261219-01/02 / DEV-NOTES 469）与好友欢迎多人连进升级（M-20261219-03 / DEV-NOTES 470）；2026-12-20 全量性能体检见 M-20261220-01 / DEV-NOTES 472；2026-12-22 依赖 LiveTranslate v1.0.2 适配见 M-20261222-01 / DEV-NOTES 473，语音字幕显示增强见 M-20261222-02 / DEV-NOTES 474，快节奏丢上下文/回看缓冲见 M-20261222-03 / DEV-NOTES 475，性能与缺陷复查见 M-20261222-04 / DEV-NOTES 476；**2026-12-25 v1.4.9「同频」发布前体检与依赖/市场包修复见 M-20261225-01 / DEV-NOTES 477**；**2026-12-26 环境检测重复行已修见 M-20261226-01 / DEV-NOTES 481（1.5 背景 481 同轮）；混音台同步 CUE 轮询叠加/卡顿已修见 M-20261226-02 / DEV-NOTES 482；真实曲库实测又发现新会话首轮旧 cue-status 的短暂误报，M-20261226-03 已修 / DEV-NOTES 483**。

## 卡片模板

```
### M-YYYYMMDD-NN 一句话标题
- 状态: OPEN | NEED-REPRO | FIXED | CLOSED | WONTFIX
- 严重度: S1 崩溃/数据/安全 | S2 主功能 | S3 体验 | S4 优化
- 来源: 谁在什么场景下报的
- 现象: 用户原话
- 复现: 1. … 2. … 3. 期望 X,实际 Y
- 影响面: 哪些版本/哪些人受影响
- 根因: (M1 之后填,禁止"可能")
- 改动: 文件:行为
- 验证: GATES SUMMARY / 专项断言 / 用户确认
- 关联: DEV-NOTES 条目号、commit
```

---

## 2026-12-26 环境检测重复行（已修复）

### M-20261226-01 【S3】环境检测在启动时把 Node/Python/LiveTranslate 三行各显示两遍
- 状态: FIXED
- 严重度: S3（可见界面错乱；不影响实际检测结果或依赖安装）
- 来源: 用户 2026-12-26 截图反馈「把环境监测里这些重复的处理一下」。
- 现象: 环境检测表格里 `运行环境(Node)`、`听歌显示(Python)`、`LiveTranslate(语音字幕)` 三项各出现两次，共六行。
- 复现: 打开控制台 → 环境检测页；启动阶段 `app.js` 底部的 `loadPages();loadPlugins();renderEnv();…` 与 `app-security.js` 初次 `reRenderAll()` 里的 `renderEnv()` 并发。
- 根因: `renderEnv()` 在 `await fetch('/api/env')` **之前**执行 `tb.innerHTML=''`。两次调用都先清空并同时等待，随后两个响应各自把三行 append 进同一个 tbody → 六行。与网络延迟无关，本地也会出现。
- 改动: `src/web/public/app.js`：`renderEnv` 加 `_envRenderSeq` 请求代际；`await fetch('/api/env')` 后仅当 `seq===_envRenderSeq` 才清空 `envRows` 并回填，旧/慢响应直接丢弃；失败提示也只由最新请求显示。`scripts/checks/frontend-boot.js` 加断言：`seq` 判断必须在清表前，且清表不能在 await 前（防止回归）。
- 验证: 隔离实测（1920×1080 Edge CDP，未碰用户实例）初始 `#envRows tr`=**3**（Node / 听歌显示 Python / LiveTranslate）；运行中 `Promise.all([renderEnv(),renderEnv(),renderEnv()])` 后再 `reRenderAll()` 仍 **3 行 / 3 个唯一首列**；截图 `docs/FEATURES/assets/env-diagnostics-1920.png`；`run-gates.ps1 -Smoke` 16 PASS / 0 FAIL（含新增 GBOOT 断言），`feature-accept` 15 PASS / 0 FAIL。
- 关联: DEV-NOTES 481；`src/web/public/app.js`、`scripts/checks/frontend-boot.js`

### M-20261226-02 【S3】同步 CUE 的轮询定时器在每次按钮操作后叠加，越点越频繁、播放/切页更卡
- 状态: FIXED
- 严重度: S3（体验：UI 轮询叠加拖慢页面；不做按钮操作时正常）
- 来源: 用户 2026-12-26「把混音台的两个同步 CUE 增加单独的播放和停止，并优化一下性能，减少播放时的卡顿」。
- 现象: 同步 Cue 的进度轮询在每点一次播放/停止后变密；反复操作会留下多条并行轮询链，播放时界面/状态更新变卡。C# 侧同时存在 CUE 每声道小对象分配和 100ms 重复读控制文件的开销。
- 复现: 混音台页 idle 2.2s `/api/mixer/cue/status` 请求 3 次；连续点「停止 Cue」3 次后同一窗口 2.4s 变成 **11 次**。每次 `.then(pollCue)` 时原 `state.cueTimer` 还挂着旧链，`clearTimeout` 从未执行且赋值覆盖旧 ID → 每次操作多一条永不清理的 setTimeout 链。
- 根因: `pollCue()` 无 single-flight/无清旧 timer，`cStart/cStop` 的 `.then` 各手动 `pollCue()` 与已排定 timer 叠加；`setCueProgress()` 无条件写 style/text；CueEngine 每个 10ms 块 `new byte[3840]`，LiveEngine CueHost 每 100ms 两次读 control 文件 + 每次读 command 文件。
- 改动: `src/web/public/mixer-page.js`：`pollCue` 加 `state.cuePollBusy/cuePollAgain` single-flight、进入即 `clearTimeout(state.cueTimer)` 并只留一条 setTimeout 链；`setCueProgress` 用 `_ptxt/_pct/_st` 只在变化时写 DOM；单路按钮使用同一修复。C# `CueEngine.cs` 复用 `mixBytes`、循环/停止 Dispose 旧 Provider、全停后正常排空退出；`LiveEngine.cs` CueHost command/control 按 mtime 缓存（原每100ms读 command1次+control2次→仅变化时读），新增单路 control 字段和 Playing/Started 状态（见 F-20261226-01 / DEV-NOTES 482）。
- 验证: 旧版复现 idle 2.2s 3次→连点3次后 2.4s **11次**；修复后同 3 连点 2.2s **3次**（baseline 2；仅单次刷新无累积链），UI 真浏览器 **10/10**、`mixer-cue-slots-smoke` **17/0**、`mixer-core-smoke` **26/0**，`run-gates.ps1 -Smoke` 通过（见 DEV-NOTES 482）。
- 关联: DEV-NOTES 482；`src/web/public/mixer-page.js`、`src/audio/mixer-manager.js`、`src/audio/mixer/engine/{LiveEngine,CueEngine}.cs`

### M-20261226-03 【S3】上一轮 CUE 的 cue-status.json 在新会话首轮轮询被当成当前状态，短暂显示旧进度/旧“播放中”
- 状态: FIXED
- 严重度: S3（体验：新建/重开 CUE 后最多 ~200ms 的旧状态闪烁；不影响实际声音）
- 来源: 2026-12-26 用户提供 `Z:\曲库` 让自行实测；真实曲目自动化测试首轮发现 `cueStatus()` 返回过期的两路 playing 状态。
- 现象: 先跑完/停掉一组 CUE，再 `cue(...)` 新会话，新 manager 的 `cueInfo` 已是新单路（A 播放、B 待播），但 `cueStatus().data` 仍是上一轮的 `cue-status.json`（两路 playing、旧 progress），随后才变正确。UI 新徽标/进度可能闪一下旧值。
- 根因: manager 设置新 `cueInfo.startedAt` 后，`CueEngine` 要等启动+状态 Timer 首次写盘才覆盖 `cue-status.json`；`cueStatus()` 只检查 `cueInfo` 是否为空，没有校验状态文件是否属于这一轮。`LiveEngine` 的 live cue status 之前没写 `startedAt`，也无法校验。（`CueEngine` 本来已有 startedAt。）
- 改动: `src/audio/mixer-manager.js` `cueStatus()` 的 live/fallback 两条分支：`data.startedAt` 必须为数值且 `>= cueInfo.startedAt`，否则将 data 视为 null（UI 保持旧状态直到新状态到来/或 Idle）；`src/audio/mixer/engine/LiveEngine.cs` `WriteStatus` 增 `startedAt` 字段（读取 `LiveCue.StartedAt`）并重编 exe。
- 验证: 用 `Z:\曲库` 真实 192k/24bit FLAC、MP3、WAV 复跑：新会话首轮不再返回上一轮两路播放状态（`waitFor` 等到新 `playing` 后返回，15/15 PASS）；旧 core 26/0；详见 DEV-NOTES 483。
- 关联: DEV-NOTES 483；`src/audio/mixer-manager.js`、`src/audio/mixer/engine/LiveEngine.cs`、`VirtualMixerEngine.exe`、`scripts/tests/mixer-cue-slots-smoke.js`

---

## 2026-12-25 v1.4.9「同频」发布准备（已修复；本地打包审计）

### M-20261225-01 【S2/S4】发布前体检：ws/semver 漏洞、市场包中文名编码缺陷、安全基线漂移与 VB-CABLE 实机回归
- 状态: FIXED
- 严重度: S2（依赖高危通告；市场包在非中文系统解压会报损坏）/ S4（安全基线漂移、发布阻塞）
- 来源: 承接 `docs/SESSION-2026-11-23-SUMMARY.md` §4「正式打包 / 插件市场包 / 安全审计」；2026-12-24 晚用户明确「明天先发 1.49 版本，…1.5 正式」。
- 现象: `dep-audit` 报 2 高 1 中（ws/semver）与 `smtc.py` 哈希偏离；`surface-scan` 报 `vb-audio.com`、端口 1234、mixer-manager/vrcstatus 的 child_process/spawn/fs.rmSync/execFile 未入基线；GPLUG 报 friend-welcome 更新包停在 1.3.4；`market/index.json` 的 friend-welcome 仍是 1.3.4；`pack-audit --plugin-pack` 实测 4 个旧市场包含无 UTF-8 标志的中文文件名、解压时报损坏；2026-12-17 笔记本 core smoke 有 2 项设备用例 SKIP。
- 根因: ws 8.21.3 命中 GHSA-37g9-w4hg-h9qr，semver 7.8.5 命中 GHSA-rfgr-cjwv-66j6；`make-market.js` 调 Windows `tar.exe` 把中文文件名按本机代码页写入且未设 UTF-8 标志；安全基线自 12-18 后未随新攻击面重刷；`smtc.py` 在 a337198（11-30 过滤 app URL/非播放会话）后未更新供应链哈希；12-17 的笔记本没有 VB-CABLE。
- 改动: `package.json` overrides ws→8.23.4 + `npm audit fix` 更新 semver 7.8.6；`scripts/make-market.js` 改用 .NET ZipFile（同 make-dist）+ `fix-zip-sep.js` 并自审产物、排除项保持 pack-exclude；重建 5 个当前官方市场包与 `dist/插件更新包/friend-welcome-1.4.0.zip`（移除旧 1.3.4）；`release-audit.ps1` 增审市场目录当前引用包；`make-dist.ps1` 修复插件备份未按 pack-exclude 整目录排除（camera-path 曾漏进 `官方可选插件`）与 Prune-Docs 未读 pack-exclude.docsWhitelist（漏发 API-MIXER/LOCAL-VISION）；`pack-exclude.json` 增排除 Thumbs.db/desktop.ini；`SECURITY-BASELINE.json` 人工复核后重刷 surface/supplyChain/zipVolumes；恢复被移到 `_removed-plugins` 且与 HEAD 字节一致的三套 conflict-test 开发夹具，并在 `.gitignore` 忽略回收目录；`THIRD-PARTY.md` 登记 ws/semver；版本/说明/history/README/使用说明等同步到 v1.4.9。
- 验证: 主力机 `mixer-core-smoke` **26 PASS / 0 FAIL**；npm audit **0 漏洞**；`dep-audit`、`surface-scan` 归零；新市场 5 包与插件更新包 `pack-audit --plugin-pack` 全 PASS；最终 `release-audit`（`审计报告-AUDIT-20261225-151534.txt`）**AUDIT PASS**：自测 12/12、门禁 15/0、Lite/Desktop 解包验收各 15/0（backend 208/0 与 206/0/2，plugin-behavior 165/0，capture-host 26/0/1）。
- 残余: GitHub Release v1.4.9 已发布（id `497069739`，latest，3 资产 digest 与本地一致）；VRChat 内 <100ms 端到端与预设/duck/Cue 听感仍待人工验收（功能卡保持 BUILD）。
- 关联: DEV-NOTES 477；`package.json` / `package-lock.json` / `scripts/make-market.js` / `scripts/checks/release-audit.ps1` / `market/*` / `docs/SECURITY-BASELINE.json`。

### M-20261225-02 【S2】LiveTranslate 显式字幕目录在仅译文模式回落自动发现，导致听写误读另一套安装的原文
- 状态: FIXED
- 严重度: S2（显式目录隔离失效，听写可能读取用户另一套 LiveTranslate 的原文；发布审计门禁/产物验收因此失败）
- 来源: 2026-12-25 v1.4.9 release-audit 第一轮（报告 AUDIT-20261225-150407），`plugin-behavior` 在真实机器与两个解包产物内均报 `听写: 仅译文模式不会把译文当原文`。
- 复现: 机器 Downloads/本地安装有另一套 LiveTranslate 的 daily 原文；显式 `transcriptsDir` 指向 `rootTr/data/transcripts`，其 settings 为 `transcript_content: translation`，目录内只放纯译文 daily TXT；`Dictation.warmup()` 应不可用但实际 available=true。测试中 fake LOCALAPPDATA 放一份 both TXT 的确定性版本同样可复现。
- 根因: `src/livetranslate-compat.js` `listTranscriptFiles` 先按显式目录+settings 过滤(daily 在 translation 模式被过滤、files 为空)，随后 `!o.noAuto` 的自动发现只因 files 为空就追加默认安装/下载目录，读到另一套 LiveTranslate 的原文；与“transcriptsDir 显式存在时只认它”的契约冲突。
- 改动: `listTranscriptFiles` 增加 `explicitDirExists`，显式目录存在时完全跳过自动发现（即使当前无匹配文件）；`plugin-behavior` 增加确定性回归断言：假 LOCALAPPDATA 的 both TXT 不得被显式仅译文目录读到。
- 验证: `node scripts/checks/plugin-behavior.js` **165 PASS / 0 FAIL**（原 164/0；本轮修复前 163/1）；修复后重打并重审：`审计报告-AUDIT-20261225-151534.txt` **AUDIT PASS**，两份包内脚本与隔离复跑 plugin-behavior 均 165/0。
- 残余: 显式目录是否存在的判断用 `_isDir`；目录不存在时仍按原设计自动发现。
- 关联: DEV-NOTES 477；`src/livetranslate-compat.js` / `scripts/checks/plugin-behavior.js`。

## 2026-12-22 依赖更新（已适配；未替代用户完成新版首次配置）

### M-20261222-01 【S2】LiveTranslate v1.0.2 数据布局与字幕记录格式变更，旧接入失效
- 状态: FIXED
- 严重度: S2（依赖升级后语音字幕/听写/状态检测同时失效；不崩溃）
- 来源: 用户 2026-12-22 给出 Release 链接："我们依赖的live translate 最近发了新的更新，下载下来检查新版适配性。"
- 现象（未适配时）: LiveTranslate v1.0.0+ 把可写数据搬进 `<安装根>\data`，字幕记录默认从每次启动一组 `_original/_translation/_all.txt` 改为按天 `livetrans_YYYY-MM-DD.txt`（默认 both 块）；旧代码只认 `.../user_settings.json`、`_translation.txt`、`_original.txt` → 升级后状态"未检测到"、语音字幕无输出、听写无输出。
- 根因: v1.0.0（2026-12-13）大改版（Velopack 安装/便携包、无需 Python、data 目录、字幕记录重做、默认按天+原文译文块）；v1.0.2（2026-12-14）在其上仅修 DPI 窗口位置与请求 UA。上游源码 tag v1.0.2 的 `paths.py`/`transcript_writer.py` 可证。
- 改动: 新增 `src/livetranslate-compat.js` 统一新旧路径/设置/文件/解析；`ocrtranslate.js` 状态检测、`plugins/livetranslate.js` 字幕源、`dictation.js` 听写改走它；路径失效时自动发现 `%LocalAppData%\LiveTranslate` 与 Downloads 的 `LiveTranslate*`；支持新版按天/会话 TXT 与旧版三种文件；`translation` 模式听写不误用译文；下载按钮改 GitHub Releases；文档同步。
- 下载校验: `LiveTranslate-stable-Portable.zip` 101.41MB, SHA-256 `d64b99e1bb055b5d282abdd1ba6112d9428526933b85f743e2e55cd6a11bb348` = GitHub asset digest；解压到 `C:\Users\董可昕\Downloads\LiveTranslate-stable-Portable`，release-id 1.0.2；实际 exe 离屏冒烟确认启动日志/`data` 布局。
- 验证: 上游 v1.0.2 `transcript_writer.py` 实产 5 组样例解析正确；`plugin-behavior` +13 条 → 115/0；真实实例（临时合成 data+TXT）自动识别新路径并按天文件、`/api/ocrtl-lt`/`/api/env` 返回 `layout=v1,version=1.0.2`、字幕源输出新译文；测试数据清理后恢复 `found:false`/源关闭；`frontend-boot` 静态约束；gates/smoke 见 DEV-NOTES 473。详见 `docs/LIVETRANSLATE.md`。
- 残余: 未替用户完成新版向导/模型下载/真实语音端到端；只支持 TXT（默认开启；仅 SRT/CSV 不支持）；仅译文模式听写不可用；自定义安装根需配置 `ocrtl.liveTranslateDir`；下载的便携包未安装、未写假配置（本机 config 路径已指向 Downloads 新版便携根）。
- 关联: DEV-NOTES 473 / commit `169f8db`；`docs/LIVETRANSLATE.md`。

### M-20261222-02 【改进】语音字幕可选原文/原文语种，显示节奏与长度优化（不丢内容）
- 状态: DONE
- 严重度: S3（体验改进；旧实现会重复旧行/跳过突发消息/截断长译文）
- 来源: 用户 2026-12-22（翻译链路测试通过后）："想增加一个小改进，可以选择显示原文以及在开头显示原文是哪国语言。优化一下显示的节奏和长短，保证不落下内容。"
- 旧行为: 每 1.5s 取最新 2 行滑动覆盖 → 重复上一行；1.5s 内多条只显示最后两条；长条被 144 字硬截断；无译文原文被跳过；无原文/语种。
- 改动: 翻译系统 → 语音字幕新增「显示原文」「开头显示原文语种」两个开关（默认关，`/api/sources` 即时生效并持久化）；格式 `[英语] 原文\n→ 译文`（仅语种 `[英语] 译文`；无译文原文保留）；语种优先只读 `transcripts.db` 每条的 `lang`(en/yue/zh → 英语/粤语…)，否则脚本+`asr_language` 兜底；`plugins/livetranslate.js` 重写为增量读取+队列：每条只显示一次、按字数停留 1.5–6.5s、积压加速、长内容按句读/空白分条（≤144 字/9 行，非空白字符全保留）；`Composer` 增 `onSent` 回执，未真发出不推进（抢占不跳条）；连续相同文本不卡队列；切换选项立即重排当前条。
- 验证: `plugin-behavior` 140/0（新增格式/语种/DB yue/分条无缺字/停留/onSent/Composer 突发 7 片/切换/相同文本）；`backend-flow` 205/0/1（+2 API）；真实 app 隔离目录 4 条 356 字 → 21.2s 内 7 条全发无截断/无重复；恢复后真实语音逐条约 2s 上屏；gates/smoke 见 DEV-NOTES 474。
- 残余: 语种依赖 DB（旧版/锁库时脚本兜底，拉丁语系建议固定识别语言）；长条按句读切可能断在引号前；停用 >30s 不补播；节奏自动，未加停留秒数 UI；详见 DEV-NOTES 474。
- 关联: DEV-NOTES 474 / commit `01a4ffb`；`docs/LIVETRANSLATE.md` §3；`plugins/livetranslate.js` / `src/composer.js` / `src/livetranslate-compat.js` / 翻译系统 UI。

### M-20261222-03 【改进】快节奏对白"上下文被顶掉"：不是丢条而是队列滞后；自适应只译文合并 + 最近字幕回看
- 状态: DONE
- 严重度: S2（用户实际观看体验受损：上下文像缺失）
- 来源: 用户 2026-12-22 晚用《黑爵士》第三季快节奏对白测试："翻译输出的结果会被新的内容顶掉，造成上下文中间有内容丢失"，提出读 LT 输出窗口/加缓冲/快节奏只输出译文等思路。
- 诊断: 当时 TXT/DB 各 709 条完全一致（无 LT 丢行），日志最终也全部发出；但 18:32–18:34 快节奏段 31 条滞后中位 14s / p90 22s / max 26s（开原文+语种逐条发，吞吐约 0.3 条/s vs 对白约 0.5 条/s）；聊天框只能显示当前一条，旧条被新条替换 → 看起来上下文丢了。直接读 LT 窗口拿不到历史（只是当前句，且 UIA/OCR 不可靠）；队列本身已在缓冲，单加缓冲只会更滞后。
- 改动: ① 自适应快节奏 `fastMode`(默认开; 可关): 队列≥3 或 6s 内≥4 条新到 → 暂时只发译文、连续多条(≤5)合并进一个 ≤144 字/9 行聊天框（超长仍分条、无译文原文兜底不丢），慢下来/6s 冷却后恢复原文+语种；已展示完整条不补发纯译文副本；`/api/sources|config` 保存回读。② 最近字幕回看缓冲: `recentTranscriptEntries`+`/api/ocrtl-lt?recent=20` 只读 TXT 尾部+DB 语种；翻译系统内可展开面板显示时间/语种/译文/原文，打开时随 5s 轮询刷新，不抓窗口、不新增路由。
- 验证: `plugin-behavior` 158/0（+18）；`backend-flow` 206/0/1（fastMode/历史接口断言）；`smoke` 15/0、`gates` 15/0；真实直播快节奏段 18/18 条全部送达，滞后中位 2s / p90 5s / max 7s（改前 14/22/26）；7 个合并框 2–4 行；`/api/ocrtl-lt?recent=5` 实测可用；详见 DEV-NOTES 475 / LIVETRANSLATE §3.1–3.3。
- 残余: 快节奏模式会主动隐藏原文（可取消勾选）；极端语速仍可能短暂滞后但不丢条；回看是最近 20 条临时缓冲非永久归档（跨天/清空旧记录不保留）；阈值/合并/冷却为经验值，高级 config 可调；未改版本号。
- 关联: DEV-NOTES 475 / commit `2ed88b8`；`docs/LIVETRANSLATE.md` §3.1–3.3；`plugins/livetranslate.js` / `src/livetranslate-compat.js` / `src/web/server.js` / `src/web/public/{app.js,index.html,lang.js}`。

### M-20261222-04 【改进/缺陷】474/475 性能复查: 语言映射增量 + 回看缓存 + 快节奏原文兜底一致化
- 状态: DONE
- 严重度: S3（小缺陷 + 热路径优化）
- 来源: 用户 2026-12-22 晚："优化一下改动后的程序性能，检查有无缺陷。"
- 缺陷: 快节奏 `compactText` 无条件 `translation || original` 兜底 → `showOriginal=false` 时也会把未翻译原文混入纯译文批次，与普通模式不一致。已改为仅 `showOriginal=true` 时兜底；关闭时跳过（测试覆盖 3 译文+2 未翻译 → 只发 3 条译文）。
- 性能: (1) `readLanguageMap` 从每次 WAL 变化重查 600 行/重建 1200 键(5.7–10ms)改为按 `id > lastId` 增量并入(1.23ms/新行)、同 sig 0.03ms；首载/DB 变小/`max(id)<lastId`(清空历史后 id 回退)才全量，锁库保留上次映射，README 注明依赖上游 entries 只 INSERT。(2) `recentTranscriptEntries` 加最多 8 个 key 的缓存(文件 size/mtime+DB/WAL sig+limit+lang)与 64KB→256KB 尾读回落，未变命中 5.83→0.91ms，HTTP 回看接口热 7–10→3.0–3.6ms；仅在缺映射时读 asr hint。(3) `displayOpts` 只在 showLang 时读 hint；无新增轮询/定时器。
- 检查: 160 组随机模糊(突发/长文/多行/未翻译/选项组合/不同上限)全部符合预期(1 组全未翻译+关原文→0 输出是正确)；增量映射与全量在真实 DB 1771 键 0 失配；清空历史 id 回退重载测试通过；`plugin-behavior` 164/0；gates/smoke 见收尾。
- 残余: 增量映射保留旧键(覆盖更广；若未来上游原地 UPDATE 需重审)；极同毫秒同尺寸改写缓存不命中概率极低；直播中回看仍随新内容重算 ~5–8ms/5s。
- 关联: DEV-NOTES 476 / commit `a1cdbe5`；`src/livetranslate-compat.js`、`plugins/livetranslate.js`、`scripts/checks/plugin-behavior.js`。

---

## 2026-12-20 性能体检（已修复；空转 CPU 55%→3%）

### M-20261220-01 【S4】全量性能体检：界面空转、后台轮询、同步读盘与未释放资源
- 状态: FIXED
- 严重度: S4（性能/资源，无功能崩溃；为下一版本发布做准备）
- 来源: 用户 2026-12-20 上午："对软件完整代码进行一次性能检查，检查有无不应该产生的性能占用，未即使释放的资源。优化性能问题，为本次版本更新做准备。反复检查确认问题优化。"
- 现象/基线（09:16–09:18；23:41 启动的实例；VRChat 未运行；4 个数据源全关；camera-path + friend-welcome 启用；公告板 tab；动效开）：主进程 **10.9%**、GPU **20.9%**、渲染 **22.9%** 单核（合计 ~55%）；`/api/ports/check` 630–940ms；camera-path 离线每秒读 3.3MB 日志；media 已禁用却仍有 47MB Python 助手；启动需 10–14s，含拼音 9–13s 同步阻塞。
- 根因（均有实测/代码证据，详见 DEV-NOTES 472）：
  ① 软件渲染下背景星空 300 粒子 @30fps + 常驻 rAF + 状态点 `.breathe` 无限 CSS 动画，单这两项就让渲染+GPU 常驻 ~44%；
  ② camera-path 离线时仍 1Hz 全读日志并顺序探 5 端口；apply/dispose 有异步竞态；
  ③ `/api/ports/check` 每 5 秒 2×netstat + 2×全量 tasklist（~600ms/次）+ 另起 VRC tasklist；vrcstatus 每 5 秒整份读 2.78MB 日志（2s 缓存 < 5s 节拍）；
  ④ media 禁用仍常驻 `smtc.py`；restart 后旧 exit 又排新助手 → 孤儿；`resolvePython` 同步探测（冷时 3–20s）阻塞 `/api/env`；
  ⑤ 启动期同步负载：拼音整句引擎 30MB `JSON.parse` 9–13s、插件 scan×2 + 三口径全目录哈希 ~1.18s、diagperf 自动常驻 300 秒；
  ⑥ 其它：特殊视频 probe interval 从不清理；mixer meter 30Hz + 每 tick 5 次全文档查询；`pollStatus` 无 in-flight/隐藏保护；startup-test iframe interval 泄漏；vrclog 无订阅仍常驻；`/api/plugins/call` 只读也写 config；`/api/mocap` 每次 parse 2.3MB VMD；视频流断开不销毁读流。
- 改动（代码提交见 DEV-NOTES 472）：fx.js 改 36 粒子/55% 位图/setTimeout 调度/仅聚焦/失焦停；删 `.breathe`；camera-path 日志缓存+退避+代际保护；server 端口体检单次 netstat + 进程名/结果缓存 + 异步 Python + 视频 pipeline + 只读插件调用不落盘；vrcstatus 日志增量读取 + PID 缓存；media 禁用不启/可停/无孤儿；pinyin 首次使用才 warmup；去掉重复插件 scan 并先比当前哈希；mixer/video/status/startup-test/vrclog/mocap 清理。
- 验证：真实 app 60s 空转 **3.3% 单核**（主 0.5 / 渲染 0.9 / GPU 1.7 / utility 0.2；基线 55%；同窗口动效开、camera-path+friend-welcome 启用、VRChat 未运行）；句柄稳定（主 1186→1184、渲染 364→364/60s）；启动「启动中→就绪」由 10–14s 降到 1–2s；`/api/ports/check` fresh 76–178ms（原 630–940ms）/cached 1ms；media 启用→1 个 smtc/禁用→0 个、快速 on/off 无残留；拼音首次调用 782ms 返回、后台 1.8s 就绪后 25ms，启动日志不再预热；`/api/mocap` 85→3ms；`gates` 15/0；`smoke` 15/0（backend-flow 203/0/1、plugin-behavior 102/0、capture-host 26/0/1）；GBOOT 增性能回归静态断言、plugin-behavior 增日志增量断言、backend-flow 改按需取证断言。
- 关联: DEV-NOTES 472 / commit `9d87336`；`src/web/public/fx.js`、`index.html`、`plugins/camera-path/index.js`、`src/vrcstatus.js`、`src/web/server.js`、`src/sources/media.js`、`src/pyhelper.js`、`src/pinyin.js`、`src/main.js`、`src/pluginsys/{manager,vrclog}.js`、`src/mocap/service.js`、`src/diagperf.js`、`scripts/checks/*`。

---

## 2026-12-19 收口（已修复；好友欢迎需用户启用 Full 日志）

### M-20261219-01 OSC 状态误判：能发 OSC，但控制台显示「OSC 未开」
- 状态: FIXED
- 严重度: S2（主状态误报，连带把「OSC 未开」当作不能发消息）
- 来源: 用户 2026-12-19 晚间反馈（当时 VRChat 正在运行且能发送 OSC）
- 根因: VRChat 的 `Settings → Debug → Logging` 为 **Errors Only**，当前 `output_log_*.txt` 只有 Error 行，没有旧实现依赖的 `OSC enabled: True` / `of type OSC on 9000`（`[Behaviour]` 行=0）。实际上 VRChat 正常在 UDP 9000 收 OSC，并在本机 TCP 随机端口（本次 13609）提供 OSCQuery；`GET /HOST_INFO` 返回 `NAME=VRChat-Client-E53A9D, OSC_PORT=9000`。
- 改动: `src/vrcstatus.js` 改为异步探测：`tasklist` 找 VRChat PID → `netstat -ano -p tcp` 找该 PID 的 LISTENING 端口 → 请求 `/HOST_INFO` 校验 NAME/OSC_PORT；在线即 OSC 已开（端口 9000，OSCQuery 13609），不读日志；断线/重启 VRChat 自动重发现；3 秒缓存。`main.js` 异步 5 秒轮询；`server.js` `/api/ports/check` 用同一结果并返回 `oscqueryPort/logFull/source`；`/api/status`、`/api/health` 带出；前端未确认状态显示"待确认"而非"关闭"，日志为仅错误时显示 `#vrcLogWarn` 并提示检查日志级别。新增测试 `plugin-behavior`(vrcstatus 解析 + mock `/HOST_INFO`) 与 `frontend-boot`(状态栏)。三语 919→924 键。
- 验证: `refreshVrcStatus({force:true})` 实测 400ms → `running:true, oscEnabled:true, oscPort:9000, oscqueryPort:13609, source:'oscquery'`；21:00 重启新版后 `/api/status` `vrcOn=true`、`oscEnabled=true`，`/api/ports/check` udp9000=VRChat.exe(23624)、`/api/health` 一致；`plugin-behavior` 77/0。
- 关联: DEV-NOTES 469；M-20261219-02（同一日志级别的另一后果）；代码提交 `5886d3f`

### M-20261219-02 好友欢迎不触发（VRChat 日志 Errors Only）
- 状态: FIXED（21:04:45 切 Full；21:08:54 / 21:09:23 两个好友进房已实机触发欢迎）
- 严重度: S2（官方随包插件完全失效；名单已配置）
- 来源: 用户 2026-12-19「好友欢迎的插件也不好用」
- 根因: 插件与 `player.joined` 接线均正常(`plugin-behavior` 覆盖)；但 `vrclog` 依赖 `[Behaviour] Entering Room / OnPlayerJoined`，当前日志为 Errors Only，一行都没有 → 永远不触发。`[Behaviour]`=0、`OnPlayerJoined`=0 为现场证据。**更正**：名单编辑实际走 `app.js` 自定义设置表格 `__plgset_friend_welcome`（插件卡「设置」），可用；旧式 `panel` 不支持不影响名单编辑。
- 改动: `vrclog.js` 加日志级别诊断 `lineLooksInfo()` / `getDiagnostics()`；前端状态栏 `#vrcLogWarn` + 健康胶囊「检查日志级别」+ 好友欢迎插件卡说明（Errors Only 高亮）；`main.js` 首次检测到 Errors Only 时日志警告一次，提示 `VRChat → Settings → Debug → Logging = Full`。不建议用 OSCQuery 代替加入事件（OSCQuery 无玩家列表，只有本地 avatar 参数；好友欢迎必须依赖 Full 日志或另一套社交 API，后者未引入）。现有名单 11 人在 `config.json`，插件卡「设置」自定义表格可编辑（旧式 panel 不用）。
- 验证: 本机模拟 Full 日志时序：初始仅 Error → `loggingLooksErrorsOnly:true`；追加 `Entering Room`/`Joining ...hidden(usr_self)`/joins 后 → hasInfoLines=true，Alice 标为进房快照不触发、Bob 触发 `player.joined`；`plugin-behavior` 由 67/0→77/0。已把 VRChat 注册表 `LOGGING_ENABLED_h120798204` 由 0 改 1，VRChat 于 **21:04:45** 热应用：日志出现 `Logging Enabled set to: Full` 与 `OSC enabled: True`，21:07 `/api/status` `logFull:true`。**实机欢迎**：21:08:53 `OnPlayerJoined 初阳大大` → 21:08:54 `[friend-welcome] 欢迎 初阳大大(进房后 24s)` + 两轮欢迎/专属句进 chatbox；21:09:22 `OnPlayerJoined 伊雪凌纱Mkw` → 21:09:23 `[friend-welcome] 欢迎 伊雪凌纱Mkw(进房后 53s)` + 两轮专属欢迎语进 chatbox；随后轮播恢复。
- 关联: DEV-NOTES 469；M-20260920-01（旧式面板 WONTFIX）；代码提交 `5886d3f`

### M-20261219-03 好友欢迎升级 v1.4.0：多人连进加速 + 挨个排队 / 超时截止
- 状态: FIXED（本机回归 + 重启/重新授权/API 读写已验证；真实多人进房待下次开游戏观察）
- 严重度: S3（功能增强；旧版多人同时进房会丢欢迎）
- 来源: 用户 2026-12-19 晚：“如果短时间多个好友同时进入就改变轮训展示的频率和间隔时间，可以选择挨个排队展示还是超过多久后终止展示内容。”
- 改动: `plugins/friend-welcome` v1.4.0：匹配好友全部入 FIFO 队列（不再 busy 丢弃）；相邻进房间隔 ≤ `burstWindowMs` 进入连进模式（`burstEachMs`/`burstLoops`/`burstGapMs` 实时加速，第一句后也能切换）；`burstMode` 可选 `queue`（全部排队）或 `cutoff`（同批≥2 人从本批第一位进房起 `cutoffMs` 截止，到点不发新句并清空剩余队列）；单人保持旧节奏；`getBurstConfig`/`saveBurstConfig`/`getWelcomeStatus` API。`app.js` 自定义设置表格加「多人连进设置」；`lang.js` 三语 924→937；`plugin-behavior` 用假时钟+send 记录扩到 99/0。**更正**：名单/设置 UI 实际是 `__plgset_friend_welcome` 自定义表格，可用（旧式 panel 不用）；此前 469 的“名单编辑不可用”说法已修正。
- 验证: 单人 4 句 0/6/12/18s；三人连进 queue 6 句 @0/6/10/13/17/20s（3s/片、1 轮、1s 间隔）；窗口外不加速仍排队；cutoff 12s 只发 `A1|A2|B1` 且 12s 停、Carol 不播；异常不锁死；设置夹取/非法模式回退；`i18n-check` 937 键；`frontend-boot`/`html-inline-check`/`plugin-check` 通过。23:15 重启：1.4.0 授权失效(预期) → `/api/plugins/approve` + `/enable` 成功 → approved/enabled=true，error=null；`getBurstConfig`=默认、`saveBurstConfig` 写入 config；`getRows` 仍 11 人；`getWelcomeStatus` 空闲。**真实浏览器 UI**：Edge headless 打开插件设置，读回默认 8/queue/3/1/1/20、11 行名单；改 7/cutoff/4/2/0/15 保存 → "连进设置已保存" & API 返回 7000/4000/2/0/cutoff/15000；再恢复默认成功。`smoke` 15/0（plugin-behavior 99/0、backend-flow 200/0/1、capture-host 26/0/1，VRChat 未运行窗口用例 SKIP）。VRChat 23:03 已退出，真实多人进房待下次运行验证。
- 关联: DEV-NOTES 470；`docs/FEATURES/F-20261219-01-好友欢迎多人连进.md`；代码提交 `a16a26a`

## 2026-12-18 收口（已修复）

### M-20261218-01 本地 OCR 退役：移除 tesseract 识别与 OCR 区域字幕源，截图翻译改为纯视觉模型
- 状态: FIXED
- 严重度: S3（按用户决定移除低精度后备方案；保留的视觉路线为主路线）
- 来源: 用户 2026-12-18 拍板——"本地 OCR 这个识别功能砍掉…本来想留着做后备方案现在也没必要了"（对应 M-20260928-01 选项 a）
- 改动: 删除 `plugins/ocrregion.js` 与 `tesseract.js` / `@tesseract.js-data/*` 依赖；`ocrtranslate.js` 去掉 OCR worker、LiveTranslate 翻译回退与 mode 分流，仅保留视觉模型；未配置视觉接口时直接报错；默认配置与启动迁移清理 `sources.ocrregion` / `ocrtl.mode` / ocrregion 插件记录；前端移除"识别方式"下拉与 OCR 来源/结果文案；三语字典 909→901；`THIRD-PARTY`/`SECURITY-BASELINE`/`make-dist`/`plugin-check`/`config-contract`/`frontend-boot`/`backend-flow` 同步；当前 `config.json` 由启动迁移清理。
- 保留: 多模态视觉截图翻译、截图区域/预览/倒计时/翻译范围/安全设置；LiveTranslate 语音字幕与状态检测；`ocrtl`/`/api/ocrtl*`/`ocrState`/`ocrResult` 作为内部兼容名保留。`plugins/bilibili-live` 的 DEFAULT_PROTECTED 仍含历史 id `ocrregion`（源已不存在、不改以保持插件授权哈希）。
- 验证: 见 DEV-NOTES 467（静态门禁、隔离冒烟与重启后 UI/配置清理结果）。
- 关联: DEV-NOTES 467；代码提交 `0854311`；M-20260928-01 已标 FIXED

### M-20261218-02 本地视觉模型指引: LM Studio + Qwen3-VL-4B(可选路线)
- 状态: FIXED
- 严重度: S3（可选功能增量; 不改变云 API 默认）
- 来源: 用户 2026-12-18 提出“引导用户本地部署小模型”, 选择 LM Studio, 并授权用本机笔记本做实验
- 改动: 翻译系统页新增「本地视觉模型（可选）」指引盒(六步 LM Studio 流程 + 6GB 显存/Instruct/TTL 提示)、一键填入 LM Studio 地址(`http://127.0.0.1:1234/v1` + `qwen/qwen3-vl-4b`)、读取本机模型(仅回环, 过滤 embedding)、测试视觉连接(640×200 合成图, 不截屏/不落盘); 新 API `POST /api/ocrtl-vision/models` / `/api/ocrtl-vision/test`; 本地回环 `captureWindow()` 自动 `maxdim=1024, scale=1`; 新资产 `assets/local-vision-test.png`; 三语 18 键(919); `docs/LOCAL-VISION.md` + 使用说明/README/THIRD-PARTY/路由基线与测试同步。
- 实验: 本机 RTX 3060 Laptop 6GB / LM Studio 0.4.31+1 / `qwen/qwen3-vl-4b`(Qwen3-VL-4B-Instruct-Q4_K_M, 3.33GB, Apache-2.0); 加载约 5.4s、约 3.5GB 显存(总已用 ~5.9GB); /models 读到模型; /test 首张 48.6s、重测 6.6s; 1920 全图 >100s 超时→本地限长边 1024; 960 全图预热后 ~9s; 1024 裁剪 ~6.6–7.6s; 智能档空结果正确; 4B 偶有误译, 非云端等价。
- 边界: 不随包分发 LM Studio/模型, 不自动安装/下载, 不把本机设为默认; 用户当前 `config.json` 已切到本地 LM Studio 供体验(API key 保留但不发回环; 原 DeepSeek 地址可改回); 6GB 卡不建议 8B/带思考版本。
- 关联: DEV-NOTES 468；`docs/LOCAL-VISION.md`；代码提交 `97f814d`

## 2026-12-17 收口（已修复）

### M-20261217-01 混音台收口审计：0 值回退 / 非循环进度 / 退役配置（附：听写 G4）
- 状态: FIXED
- 严重度: S2（0 增益/Cue 静音被静默改写、非循环 Cue 进度回绕）
- 来源: 2026-12-17 在笔记本接手，对 HEAD `29b3c8c` 做文档+代码+实测审计（原主力机故障）
- 现象: 系统/音乐/麦克风/Cue 音量设 0 后保存或回填被改回默认；非循环 Cue 播完进度可能回绕到 0%；旧 `virtual-mixer` 配置残留导致启动反复 WARN；附带发现实验听写 G4 在笔记本上 3/3 失败（按用户指示不作为本轮重点）。
- 根因: UI/manager 多处 `Number(x)||默认值` 把 0 当假值；Live CueHost 与 CueEngine 对所有 track 都取模；`Dictation` 切引擎未清旧状态、旧 proc 回调未绑定实例，且 SAPI stop 每条约 2.2–2.8s 而测试只等 900ms。
- 改动: `mixer-page.js`/`mixer-manager.js` 0 值与 lead 修复；`LiveEngine.cs`/`CueEngine.cs` 非 loop 夹 0..1、Done→1；`dictation.js` 状态/回调修复 + `backend-flow.js` 最多 20s 等齐 6 条 cmd；`configio.js`/`main.js` 迁移退役配置；`config.default.json` 补 mixer 段。
- 验证: 本机 core 19 PASS/0 FAIL/2 SKIP（缺 VB-CABLE）、常规门禁 15 PASS/0 FAIL（按用户指示绕过 G4）、GCONF 0 WARN；详见 DEV-NOTES 464。
- 关联: DEV-NOTES 464；代码提交 `4ed0c58`

### M-20261217-02 桌面版从网络盘启动时 Electron 缓存不完整，首次复制中断后一直无法启动
- 状态: FIXED
- 严重度: S1（桌面版完全无法启动）
- 来源: 用户 2026-12-17 20:24 笔记本实机测试反馈“没法启动”
- 现象: 双击 `启动桌面版.bat` 后无窗口、无进程、`logs/app.log` 无新增；Electron 缓存 `debug.log` 写 `Invalid file descriptor to ICU data received`。
- 根因: 首次从 Z: 复制 Electron 运行时到本地缓存时被中断/重入，只留下 8/75 个文件（有 `electron.exe`，缺 `icudtl.dat`、`resources.pak`、`locales` 等）；旧启动器只检查 `electron.exe` 是否存在，于是后续一直复用残缺缓存。
- 改动: `启动桌面版.bat` 现在校验 `.complete` 标记与关键运行文件，缺失/不完整就删缓存重拷（robocopy `/R:2 /W:2`），仍不完整则明确报错并退出，不再启动残缺缓存。
- 验证: 缓存补齐为 76 文件/377,893,601 字节后，20:27 启动成功：窗口 `VRCLiveBoard 控制台`、19190/19191 监听、`/api/health` 200；启动日志含迁移 INFO。
- 关联: DEV-NOTES 465；代码提交 `ca69623`

### M-20261217-03 桌面端周期性卡顿：硬件变量刷新与 OCR 截图并发
- 状态: FIXED
- 严重度: S1（整机交互每隔数秒卡顿、接口超时）
- 来源: 用户 2026-12-17 20:41 笔记本实机反馈“桌面端程序隔几秒卡顿一下”
- 现象: 控制台卡顿、接口偶尔超时；进程里出现多个 PowerShell；perf 20:35–20:40 记录事件循环 p90 2179ms / p99 7009ms / 67 次尖峰，硬件采集慢操作 17.2s/25.5s，OCR tick 22s。
- 根因: ① `refreshVars` 不看 hardware/pages 开关仍每 5s 调 `collectHardware`，无 in-flight 合并；`si.networkStats` 19.5s 且阻塞事件循环 8.7s。② `composer.tick` 无源级在途保护，OCR 区域源（目标窗口不存在）被反复重入，截图助手冷启动 19.5s 超过 8s 超时后不断回退。③ 诊断还发现 `resolvePython` 同步 21s 及 Z: 模块冷加载极慢。
- 改动: 硬件源懒加载 `systeminformation`、os 内存、异步 `netstat -e`、in-flight 合并；`refreshVars` 按实际变量需求采集；composer 加 `_busy` 与完成后冷却；`diagperf.arm` 会话结束后可重开；`resolvePython` 结果缓存；electron 慢启动后反复重载控制台直到 `did-finish-load`；本机配置关闭 OCR 区域源。
- 验证: 最终重启控制台自动加载成功；`/api/status` 30s 探针 60/60 正常（p50 1ms / p90 2ms / p99 45ms / max 45ms）；完整 300s perf p50 19ms / p90 22ms / p99 145ms / max 503ms（3 次尖峰，启动期最大）、无 slowOps/硬件/OCR tick；`/api/env` 147ms；app.log 无 capture 重试。详见 DEV-NOTES 466。
- 关联: DEV-NOTES 466

## 历史问题账（原“进行中”；含已结案，勿直接当未结清单）
### M-20261030-05 1.4.7 桌面版从网络共享目录启动崩溃(Electron 43.8.4 install dir ACL)
- 状态: FIXED
- 严重度: S2(桌面版无法启动)
- 来源: 用户 2026-10-30 “1.4.7 的桌面板似乎无法正常启动”
- 现象: 从 `Z:\新建文件夹\VRCLiveBoard-Desktop-SelfContained-v1.4.7` 双击“启动桌面版.bat”, 进程崩溃, 无窗口; Windows 事件日志 `electron.exe 43.8.4.0` 异常 `0x80000003`, 路径指向 `...\node_modules\electron\dist\electron.exe`。
- 根因: Electron 43.8.4 新增 install_dir_access 检查: 沙箱进程要求安装目录 ACL 含 **ALL APPLICATION PACKAGES** 读取权限; 网络共享目录不满足该 ACL(本地盘解压正常)。1.4.6 的 Electron 43.4.0 没有这项强制检查, 所以升级后暴露。
- 改动: `启动桌面版.bat` 检测 UNC/映射网络盘; 若为网络路径, 将 `node_modules\electron\dist` 复制到 `%LOCALAPPDATA%\VRCLiveBoard\electron-cache\<electron版本>` 并从本地缓存启动, 应用本体仍从包目录加载。开始使用延迟变量展开, 避免批处理块内变量为空。
- 验证: 在用户同一网络路径 `Z:\新建文件夹\VRCLiveBoard-Desktop-SelfContained-v1.4.7` 运行修好的 bat -> 自动复制 electron 缓存 -> 进程从本地缓存启动 -> `:19190/api/health` 返回 `version=1.4.7`, 正常; 本地盘路径仍走原启动方式。
- 关联: DEV-NOTES 391; 1.4.8 热修

### M-20261030-04 依赖安全: npm audit 3 个 high(Electron/systeminformation/undici)
- 状态: FIXED
- 严重度: S2(供应链/桌面壳安全)
- 来源: 用户 2026-10-30 “定期的安全漏洞检查”
- 现象: `npm audit` 报 3 high: Electron 43.4.0 的多个沙箱/协议漏洞、systeminformation 5.33.5 的 Windows 命令注入、undici 7.30.0 的多个 DoS/证书校验问题。
- 改动: electron 43.4.0→43.8.4; systeminformation ^5.33.5→^5.33.19; lock 内 undici 7.30.0→7.30.1; `docs/SECURITY-BASELINE.json` 的 supplyChain 依赖同步更新。
- 验证: `node scripts/checks/dep-audit.js` → 依赖/产物基线一致 + npm audit 0 严重/0 高危/0 中/0 低; `secret-scan` → 386 工作区文件/1908 历史 blob PASS.
- 环境坑: Electron 43.8.4 在 UNC 共享目录启动时要求 dist ACL 含 ALL APPLICATION PACKAGES; 产品包解压本地不受影响, 本机验收用本地 staging 副本。
- 关联: DEV-NOTES 389; PROCESS-03 §2

### M-20261030-01 好友欢迎: 导出的名单直接导入显示失败(且表头可能被当好友)
- 状态: FIXED
- 严重度: S2(插件主功能不可用)
- 来源: 用户 2026-10-30 反馈“用导出的名单直接导入会失败”
- 现象: 用“下载当前名单”导出的 xlsx 再点“从 Excel 导入”, 界面提示“导入失败”; 繁中/英文界面导出的表头也可能被当成一位好友。
- 复现: 1. 好友欢迎插件添加若干好友 2. 导出名单 3. 直接导入刚导出的文件 4. 期望成功并回显人数, 实际提示失败; zh-TW/en 下还会多出一条以“顯示名/Display name”为名字的假好友。
- 影响面: friend-welcome 1.3.3 及之前; 所有语言界面(zh-TW/en 更明显)
- 根因: ① importRows() 只返回 {count,deduped} 没有 ok:true, 而前端按 j.ok 判定成功 -> 实际导入成功也永远显示失败; ② 表头识别只认“显示名”, 导出文件用当前界面语言表头, zh-TW “顯示名”/en “Display name” 不会被跳过。
- 改动: plugins/friend-welcome/index.js: importRows 返回 {ok:true,...}; 表头识别改为多语言关键字(显示名/顯示名/display name/欢迎语/greeting/轮巡/loops/启用)。
- 验证: plugin-behavior.js 新增 6 条回归(zh-CN/zh-TW/en 三种表头各 2 条, 断言 ok/count=1 且表头被跳过、启用=否 保留)全 PASS。
- 关联: DEV-NOTES 389; F-20260925-02 / F-20260903-01

### M-20261030-02 好友欢迎: VRChat 更新后已在场玩家重复欢迎(快照窗口失效)
- 状态: FIXED
- 严重度: S2(打扰他人/刷屏)
- 来源: 用户 2026-10-30 反馈“VRC 更新后又有进了房间后已经在房间内的人会重复欢迎”
- 现象: 进入人数较多的房间后, 房间里原本就存在的好友被当成“新进房”触发欢迎。
- 复现: 1. 进入一个已有多人的世界 2. 等 VRChat 把已在场玩家补写成 OnPlayerJoined 3. 旧逻辑只在“进房后 15 秒”内算快照, 但新版本实测可到 +25 秒(如 15:10:32 进房, 15:10:57 才出现已在场玩家+自己) 4. 期望不欢迎已在场者, 实际重复欢迎。
- 影响面: friend-welcome 全版本 + 所有 VRChat 更新后快照延迟较大的世界
- 根因: 用固定时间窗口猜“快照批次”; VRChat 更新后批次延迟变长 -> 猜错。
- 改动: src/pluginsys/vrclog.js: 解析 Joining ...~hidden(usr_xxx) 得到本地 UID; 进房后先缓冲 join, 等“自己”的 OnPlayerJoined 出现; 自己之前的 join 全部标记 alreadyInWorld=true, 之后的才是真实进房; 60 秒兜底; seen 按去 UID 的显示名去重; 新增测试钩子。
- 验证: plugin-behavior.js 新增 5 条回归(缓冲不先播报 / 25s 延迟仍识别 / 自己之后正常播报 / 重复去重 / 原有纯函数窗口断言保留)全 PASS; 实机日志时间线已核对。
- 关联: DEV-NOTES 389; DEV-NOTES 216/条目 387

### M-20261030-03 AI 调用结构性安全: 端点/密钥/响应/输出 schema
- 状态: FIXED
- 严重度: S2(安全加固, 用户拍板纳入 1.4.x EA)
- 来源: 用户 2026-10-30 “担心本地部署 AI 被我们的程序调用给干穿; 料敌从宽”
- 现象: 旧实现可配置任意 apiBase; 会把云端 key 发给该地址; 响应 r.text() 无上限; JSON 解析失败会回退自由文本 —— 恶意/被劫持端点可打爆内存或把任意文本送进聊天框。
- 改动: 新增 src/aiPolicy.js; ocrtranslate.js / pluginsys/aigateway.js 接入: ① 官方 https / 本机回环端点白名单(拒绝私网/元数据/仿冒域名/带账号密码 URL, 不跟随重定向); ② 云端 key 只发官方域名, 本地/第三方不发送; ③ 响应硬上限 1MB + 超时; ④ 默认只接受 {translation:string} 严格 schema, 不回退自由文本, 输出长度上限; ⑤ sanitizeTranslation 词库加强 + Unicode NFKC/零宽归一化。
- 验证: backend-flow.js 新增 AI 安全断言(端点/密钥作用域/严格 schema/超限响应/重定向/零宽注入/正常长文本不误杀); plugin-behavior.js 好友欢迎回归全过。
- 关联: DEV-NOTES 389; F-20260903-02; PROCESS-03 §2 提示词注入


### M-20260902-05 快捷导航 ☰ 按钮不显眼, 改为文字
- 状态: FIXED
- 严重度: S4
- 来源: 用户反馈(2026-09-02)
- 现象: 侧边栏收起时页头只显示 ☰ 符号, 视觉上不明显
- 复现: 窄屏(<980px)或收起侧边栏后看页头按钮
- 影响面: 全部控制台用户
- 根因: 按钮是静态 HTML 文本 '☰', 无文字标签
- 改动: index.html:navToggle 加 data-t="navMenu"; lang.js 三语新增 navMenu(菜单/選單/Menu)
- 验证: GATES 9/9 PASS(GHTML/GI18N/G4 专项断言 navMenu); 独立实例 19260 验证 lang.js 三语含 navMenu
- 关联: DEV-NOTES 条目 93

### M-20260902-06 健康总览 UDP 9000 行红色指示灯误报
- 状态: FIXED
- 严重度: S3
- 来源: 多名使用者反馈
- 现象: "UDP 9000 空闲: VRChat 没在监听" 一直红灯, 被误认为软件异常
- 复现: 不开游戏打开控制台 → 健康总览 UDP 9000 行显示 🔴
- 影响面: 全部用户
- 根因: healthLoad 把 UDP 9000 空闲(游戏没开/没开 OSC 的常态)标成 🔴, 文案也未说明这是正常状态
- 改动: app.js healthLoad 空闲态 🔴→⚪; lang.js 三语 portsUdpFree 改为"未运行或没开 OSC(正常; 打开游戏后会自动变绿)"
- 验证: GATES 9/9 PASS(GI18N/G4); 独立实例验证 /app.js 空闲态已用 ⚪(🔴 已消失)+ 三语新文案
- 关联: DEV-NOTES 条目 93

### M-20260902-07 公告板变量 {song} {artist} {album} 不好用
- 状态: FIXED
- 严重度: S3
- 来源: 使用者反馈(现象经回问拍板: 停播后残留 + 默认关闭无提示, 两项都修)
- 现象: 停播后公告板 {song} 残留最后一首歌; 媒体功能默认关闭时变量恒为空却无任何提示
- 复现: 1. 开启"正在播放的歌"并放歌 2. 停止播放 3. 公告板含 {song} 的页面仍显示上一首歌
- 影响面: 使用公告板 + 媒体变量的用户
- 根因: media.js 只在有新鲜 SMTC 数据时写 vars, 停播/超时直接 return null 不清空 → 残留; 且媒体源默认关闭时 vars 从未赋值
- 改动: media.js getText 无新鲜数据时清空 song/artist/album; lang.js 三语 pagesVars 注明媒体变量需开启"正在播放的歌"
- 验证: GATES 9/9 PASS(G1/GI18N/G4); 独立实例验证: 停播超 6s 后 getText 返回 null 且 song/artist/album 三变量清空
- 关联: DEV-NOTES 条目 93

### M-20260902-08 网易云歌词设置描述文本过时
- 状态: FIXED
- 严重度: S4
- 来源: 用户要求
- 现象: 插件面板与使用说明第六节的"首次使用"步骤仍描述旧流程(完全退出网易云→双击桌面快捷方式), 未提面板内已有的一键启动按钮(v1.1.2 起)
- 复现: 打开网易云歌词插件面板看顶部说明段; 使用说明.txt 第六节步骤 2/3 与 FAQ
- 影响面: 网易云插件用户
- 根因: 1.1.2 增加 launchCdp 一键启动后, 面板描述与使用说明未同步更新
- 改动: plugins/netease-lyrics/index.js 面板描述(拖动/暂停/切歌全同步; 首次使用改为一键启动为主、桌面快捷方式为备); 使用说明.txt 第六节步骤与 FAQ 同步(插件版本保持 1.1.3, 授权哈希不失效)
- 验证: GATES 9/9 PASS(G1/G2/GPLUG); 独立实例 approve+enable 后面板返回新文案且旧文案已消失
- 关联: DEV-NOTES 条目 93

### M-20260901-04 插件 vendor 重复导致包体积膨胀
- 状态: FIXED(2026-11-23 收尾确认)
- 严重度: S4
- 来源: 流程 2 落地时实测(启用官方插件恢复备份后)
- 现象: friend-welcome / scheduled-board / weather-board 各自带一份 ~7MB 的 xlsx vendor(仓库内合计 21MB);启用"官方可选插件"恢复备份后,lite 包 11.9MB → 20.2MB,自包含包 221.7MB → 230.0MB
- 根因: 三个插件各自复制了完整 xlsx 发行版(含 .map / extendscript / full.min / mini.min 等运行时用不到的文件),打包时又复制一份作恢复备份 → 同一份库进包 6 次
- 候选方案: ①**裁剪 vendor**(保留运行时实际引用的 4 件: `vendor/xlsx.js` + `vendor/xlsx.full.min.js` + `vendor/dist/cpexcel.js` + `vendor/dist/LICENSE`,预计每插件省 ~4.8MB,且不破坏"复制文件夹即可装回"的自包含特性)②共享 vendor(会破坏插件自包含,不推荐)③备份不含 vendor(恢复后 Excel 导入会坏,不推荐)
- 影响面: 仅体积;功能不受影响
- 改动(2026-09-04, 已完成): 每插件删 vendor/dist 的 11 个死重文件, 保留 vendor/xlsx.js + vendor/xlsx.full.min.js + vendor/dist/cpexcel.js + vendor/dist/LICENSE; 各插件 vendor 15→4 文件(friend/sched 7,166,350→2,340,405B, weather 7,026,165→2,200,220B), 源码层每插件省 4,825,945B ×3 ≈ 14.48MB
- **最终收尾(2026-11-23)**: 当前三插件 vendor 均 4 文件(2.34MB/2.34MB/2.20MB);1.4.8 Lite 包 **8.99MB**(vs 问题登记时 15.74MB / 带恢复备份 20.2MB),Desktop 包 281.44MB(主要被 Electron 运行时与 52MB 彩蛋视频占据)。Lite 包内 vendor 条目 24 个、压缩后 4.20MB(含 plugins 与官方可选插件恢复备份各一份)。
- 未采用方案: 共享 vendor 会破坏"复制文件夹即可装回"的自包含恢复;备份不含 vendor 会让恢复后的 Excel 导入失效。两项均明确不做。
- 验证(2026-11-23): 1.4.8 release-audit AUDIT PASS; GPLUG 插件契约/离线单测通过; 三插件 import/export 路径与隔离实例 asset 加载沿用 2026-09-04 验证; pack-audit 两包 PASS; zipVolumes 基线已随 1.4.7/1.4.8 打包更新。
- 关联: DEV-NOTES 108, 392

### M-20260902-09 run-gates 多断言转发被嵌套 powershell 空格合并
- 状态: FIXED
- 严重度: S4(流程工具)
- 来源: 条目 93 四修复跑门禁时发现
- 现象: run-gates.ps1 -Smoke -Assert 'a|/x|r1','b|/x|r2' 经嵌套 powershell -File 转发后, 数组被空格合并成单个参数, smoke 只收到一条拼串断言(且中文断言还会被 Invoke-WebRequest 按拉丁-1 解码成乱码, 永远匹配不上)
- 复现: run-gates.ps1 -Smoke -Assert 两个以上断言 → G4 只跑出一条专项且必 FAIL; 单条纯 ASCII 断言正常
- 影响面: 只有开发者跑门禁时; 不影响用户
- 根因: ①PS 把数组传给原生 exe(powershell.exe -File)时按空格合并成一个参数 → 多断言塌成一条; ②smoke 的 T() 用 Invoke-WebRequest 的 .Content, 响应无 charset 头时按拉丁-1 解码 → UTF-8 中文变乱码
- 改动: smoke.ps1 改用 RawContentStream 按 UTF-8 解码响应体 + 断言参数按 [char]31 拆分; run-gates.ps1 转发前用 [char]31 拼接 + 新增 -SmokeOnly(只跑 G4, 供门禁自测); feature-accept.ps1 同步先拼接再转发; gate-selftest.ps1 新增第 10 夹具(中文多断言经 run-gates→smoke 全链路自检)
- 验证: gate-selftest 10/10(含新第 10 夹具); run-gates 中文双断言 G4 冒烟 10/10(专项 2/2 PASS, 端口 19250 释放、TEMP 清理)
- 关联: DEV-NOTES 条目 94

### M-20260903-01 运行时垃圾文件管理(已梳理并修复累积点)
- 状态: FIXED
- 严重度: S4
- 来源: 用户提出"稍后想确认一下运行中的垃圾文件管理的问题"(2026-09-03)
- 现象: 用户问"运行中是否会累积垃圾文件"
- 复现: 取证结论 —— 真累积点两个半: ①logs/plugin-audit.log 每次插件调用都落盘但不在截断清单, 无限增长; ②Electron 用户数据目录(%APPDATA%\vrcliveboard)的 Chromium 缓存(Cache/Code Cache/GPUCache/ShaderCache)运行中持续增长, housekeeping 管不到; ③logs/app.log 只在启动时截断, 长期挂机会缓慢增长。其余均有管理(.ocr-cache 30天、.ocr-tmp.png 单文件、config.json.bak 设计内、插件 data 目录随删除清理、.tmp-import finally 清理)
- 根因: 见上
- 改动: housekeeping 截断清单加 plugin-audit.log + 清理 >1 天的 .ocr-tmp.png 残留; main.js 的 runHousekeeping 周期化(6 小时一次, 不再只跑启动时); 新增 electron/userdata-cleanup.js(GPU/Shader 类缓存启动即清, Cache/Code Cache/blob_storage 只清 >7 天未动的)+ electron/main.js 启动时接线并 clearCache()
- 验证: 夹具实测 —— plugin-audit.log/app.log 1.5MB 截断为 100KB、.ocr-tmp.png 2 天旧文件被清; userData 夹具 GPUCache/ShaderCache 清、过期 Cache 清、新 Code Cache 保留; GATES(回填)
- 关联: DEV-NOTES 条目 101

### M-20260903-02 UDP 9000 探测不可靠: 游戏正常运行时仍显示空闲
- 状态: FIXED
- 严重度: S3
- 来源: 用户实机反馈(2026-09-03, M-06 指示灯修复之后)
- 现象: 游戏与软件正常运行时, 健康总览 UDP 9000 行大部分时间仍显示"空闲"
- 复现: 开 VRChat(OSC 已开, 默认 9000)并运行软件 → 健康总览仍显示"空闲"
- 根因: udpProbe 用 bind 探测 —— Windows 上 Node UDP 默认 SO_REUSEADDR, VRChat 已持 0.0.0.0:9000 时我们对 127.0.0.1:9000 的 bind 依然成功 → 永远返回 occupied:false
- 改动: server.js udpProbe 改为查 netstat UDP 端点表(有进程绑定 :9000 即占用); 健康总览与端口体检: 占用且进程名含 VRChat → 🟢"正常", 其他程序占用 → 🔴"被占用"; lang.js 三语 portsUdpFree 补"改了自定义接收端口"说明
- 验证: 隔离实例(19260)实测 —— VRChat 运行中(用户正实机测试)时新探测返回 occupied:true + name VRChat.exe(旧探测此场景必报空闲, 正是用户反馈的现象); 假监听器因 EADDRINUSE 无法抢占(证明 VRChat 套接字未被影响); GATES 9 PASS / 0 FAIL(冒烟 10/10 含两专项断言)
- 关联: M-20260902-06、DEV-NOTES 条目 97

### M-20260903-03 桌面版首次启动任务栏仍显示默认图标
- 状态: FIXED(含一次回归与回滚, 用户最终确认恢复正常)
- 回归记录(2026-09-03): 增加"开始菜单快捷方式自愈(带 AUMID+图标)"后用户反馈任务栏图标变空白("一张白纸" —— Windows 图标源解析失败的典型表现); 已删除已写入的 VRCLiveBoard.lnk 并移除 ensureShortcut 逻辑, 保留首帧修复(show:false + ready-to-show); 用户回滚后确认"现在正常"
- 最终结论: 三层方案收敛为两层 —— 首帧时序修复(有效)+ ClearIconCache.bat(一次性兜底); 快捷方式层证伪(IShellLink 对 PNG-in-ICO 的图标提取不可靠, 反而空白)
- 严重度: S3
- 来源: 用户反馈(2026-09-03, 坑 20/23 之后的第三次)
- 现象: 桌面版第一次启动时任务栏显示 Electron 默认图标
- 复现: 全新环境/清过图标缓存后第一次启动桌面版 → 任务栏默认图标
- 根因: ①窗口创建即显示, 首帧前 Windows 按默认图标缓存了 AUMID 分组; ②未打包的 electron.exe 场景下, 自定义 AUMID(com.vrcliveboard.app)没有任何持久图标源(开始菜单无快捷方式), 任务栏只能拿 exe 默认图标; ③历史默认图标已进 Windows 图标缓存
- 改动: electron/main.js 窗口 show:false + ready-to-show 再显示(3 秒兜底); 启动时自愈写入开始菜单快捷方式 VRCLiveBoard.lnk(带 app.ico + AUMID, 给分组持久图标源); 新增根目录 ClearIconCache.bat(清图标缓存一次性工具, ASCII+CRLF)
- 验证: app.ico 168,394B 且 7 尺寸条目; electron/main.js 语法过; 无头 SHELL-OK; GATES(回填)
- 关联: 坑 20/23、DEV-NOTES 条目 99

### M-20260904-01 三个官方插件 xlsx vendor 版本不一致
- 状态: OPEN(已登记, 待后续统一版本 —— 用户 2026-09-04 拍板"稍后再更新版本")
- 严重度: S4(优化)
- 来源: M-20260901-04 裁剪时顺带发现(2026-09-04, 见 DEV-NOTES 条目 108 遗留②)
- 现象: weather-board 的 vendor/xlsx.js 为 SheetJS 0.18.5, 而 friend-welcome / scheduled-board 为 0.20.3
- 复现: 读各插件 plugins/<id>/vendor/xlsx.js 首行 "XLSX.version = 'x.y.z';"
- 影响面: 仅版本漂移与维护负担; 当前各插件自带 vendor 且隔离实测正常, 无运行时冲突
- 根因: 三插件各自复制完整 vendor, 复制时间线不同导致版本漂移
- 候选方案: ①统一为 0.20.3(用 friend/scheduled 所带版本替换 weather-board 的 vendor/xlsx.js 与 vendor/dist/cpexcel.js, 再回归 Excel 导入/导出)②维持各自版本(现状, 不推荐但无害)
- 待办: 统一版本 → 回归三插件 Excel 导入/导出 → 与 M-20260901-04 一并重打包
- 关联: M-20260901-04、DEV-NOTES 条目 108

### M-20260904-02 加速器拦截 loopback UDP 9000 → 聊天框设置正常却不显示
- 状态: FIXED(根因确认, 用户实机恢复)
- 严重度: S2(主功能不可用)
- 来源: 使用者反馈(2026-09-04) + 排查确认
- 现象: VRChat OSC 已开、监听 9000、软件健康总览正常, 但软件发送的 /chatbox/input 不在聊天框显示; 用户手动打字能显示
- 复现: 开启"加速器(小黑盒)"时出现; 手动打字正常、软件 OSC 不见即此症状
- 影响面: 使用加速器/虚拟网卡的 VRChat 用户
- 根因: 加速器创建虚拟网卡或劫持 loopback, 使发往 127.0.0.1:9000 的 OSC 包到不了 VRChat 真实监听地址
- 处置: 退出加速器(或排除 loopback) + 重启 VRChat 即恢复
- 验证: 用户实机"退出加速器 + 重启 VRChat"后立即显示
- 关联: DEV-NOTES 条目 109; M-20260903-06(同类相关, 但症状为全红待复现)

> **从归档块保留的未关闭项(2026-09-27)**: 下列 1 张卡归档时仍未关闭(编号沿用旧编号), 因此留在主表。

### M-20260903-06 VRChat 已开 OSC 但软件显示无法连接(全红)
- 状态: NEED-REPRO(已回问, 待反馈者提供信息)
- 严重度: S2(主功能不可用)
- 来源: 使用者反馈(2026-09-03)
- 现象: "VRC 中开启了 OSC 功能, 但软件无法连接, 所有状态指示都是红灯"
- 复现: 无(待回问: ①软件版本是否 v1.3.2 ②顶部圆点颜色(绿/黄/灰) ③是否在世界内 ④启动方式/加速器/自定义端口 ⑤UDP 9000 行具体文字 ⑥一键诊断报告)
- 影响面: 待定
- 初步假设(按概率): ①旧版本(≤1.3.1)UDP 空闲=红的旧误报设计, v1.3.2 已修复 → 先升级复测; ②OSC 未真正生效(需进世界/每账号设置); ③日志未读到(USERPROFILE 不一致/非标准启动); ④OSC 端口不一致(--osc 参数); ⑤9000 被其他进程占用; ⑥加速器/杀软拦 loopback
- 关联: M-20260902-06(UDP 指示灯旧误报, v1.3.2 修复)、DEV-NOTES 105
- 排查资料(2026-11-23): `docs/SUPPORT/M-20260903-06-OSC排查资料.md` —— 已固定“给反馈者的 6 问 + 用户 3 分钟自查 + 证据清单 + 开发者分诊表 + 最低关闭证据”; 等反馈者按材料补充后再判定, 不凭猜测关闭.

> **归档说明(2026-09-27)**: 2026-09-03 全量审计的 C4 记录 + 已关闭卡片 + 2026-09-11 那一整批 CLOSED 卡(共 61 张)已移入 **`docs/ISSUES-ARCHIVE.md`**(编号未重排); 主表只留卡片模板 + 进行中 + 2026-09-19 之后的卡。
## M-20260919-01 截图翻译: 拍不到画面时把“全黑图”当成成功 + 抬窗只第一次生效(用户实机反馈)
- 状态: FIXED(待用户 VR 实机确认)
- 严重度: S2(主功能: 窗口最小化/被遮挡时, 截图翻译会 OCR 空图或拍错窗口)
- 来源: 用户反馈(2026-09-19): “截图翻译似乎只有第一次会在截图时避让窗口…我们需要保证即使是在 VR 多窗口下也能正确截到 VRC 的窗口”
- 现象: 用户观察到“抬窗”只有第一次生效, 怀疑后续截的是屏幕上恰好显示的东西。本机实测(VRChat 在跑): 窗口 1920x1080、未最小化、**不是前台**(前台是另一个 1294x767 的窗口), 此时 PrintWindow 仍拿到正常画面(平均亮度 187 / 近黑 0%) —— 说明**拍窗口内容本身与遮挡无关**, 隐患在别处。
- 根因(四处): ① 只判断 PrintWindow 的**返回值**, 不判断**画面是否有效** —— Unity/D3D 窗口在最小化等状态下常见“返回 true 但整幅全黑”, 改前照收, 于是 OCR 拿空图, 用户看到“没翻译/没反应”; ② 抬窗用裸 SetForegroundWindow: 后台进程会被 Windows 拒绝(只闪任务栏) —— 这就是“只有第一次”的真身(第一次多半是前台恰好允许); ③ 窗口解析取 UIA 首个同名匹配, 多窗口下不明确, 且**没有任何日志**说明拍了哪个窗口; ④ 失败没有专门错误码, 排障无从下手。
- 影响面: 所有截图翻译用户; 窗口最小化 / 被其它窗口完全遮挡 / 长时间不在前台时必然受影响 —— VR 用户(桌面窗口常最小化)首当其冲。
- 改动: ① 候选窗口**枚举 + 打分**(标题精确/包含、Unity 类、VRChat 进程、可见、未最小化、面积; **永不含自家进程**, 仅门禁可用 allowSelf 打开); ② 新增**空画面判定**: 近黑率 ≥92% 或采样颜色 ≤3 视为无效; ③ 抓取改为**分级阶梯**: PrintWindow(**不动窗口**) → 无效才恢复(若最小化)/抬窗(AttachThreadInput + SetWindowPos(HWND_TOP) + SetForegroundWindow)/等待/重拍 → 再无效才屏幕拷贝 → 仍无效回新错误码 EMPTY-CAPTURE; ④ 新增诊断日志 logs/capture-diag.log(窗口描述/策略/亮度/近黑率/候选数/是否抬窗); ⑤ 新增 probeimg 模式(同一判定器检查任意 PNG); ⑥ 调用方识别 EMPTY-CAPTURE 并给明确中文提示(绝不拿空图去 OCR)。
- 验证: ① 本机实测真实 VRChat 窗口: strategy=printwindow avg=187 black=0pct raised=False —— **拍到了, 且完全没打扰窗口**; ② 门禁 capture-host.js 20 → **27 条**(黑图/纯色图判为不可用、正常图判为可用、缺图回 PROBE-FAIL、真实窗口“抓到且未打扰”、全黑窗口必须被拒); ③ 契约回归: title=NoSuchWindowXYZ 仍回 NO-WINDOW(候选兜底不会劫持别的标题); ④ 隔离冒烟 15/15。
- 教训: ① **“API 返回成功”不等于“拿到了有用的东西”** —— 图像/渲染类接口必须对**内容**做体检(本项目第二次栽在这类“不会报错的错”上); ② **抬窗在 Windows 上不可靠**, 不该放在关键路径上: 能用“拍窗口自身内容”解决的就别动 z-order; ③ 窗口类功能必须留“到底拍了哪个窗口”的日志, 否则用户报“拍不到”时没有任何抓手。
- 关联: DEV-NOTES 180
- 状态: FIXED(等用户在 VR 实机确认)

## M-20260919-02 默认模型名写成接口不存在的 deepseek-v4.1-flash → 每次截图都静默回退本地 OCR(我自己引入)
- 状态: FIXED(待用户实机确认)
- 严重度: S2(主功能降级: 截图翻译一直走本地 OCR, 用户只看到“翻译很糊”)
- 来源: 用户反馈(2026-09-19): “我怎么感觉现在用 deepseek-v4.1-flash 好像都是 OCR 模式啊？V41 是有视觉多模态的”
- 现象: 截图翻译有结果, 但都是本地 OCR 的糊字; 界面**没有任何提示**, 只有日志里有 `HTTP 400 ... but you passed deepseek-v4.1-flash`。
- 根因: ① 我在条目 177 把用户口述的模型名直接写进了 `config.default.json`, **没有对着真实接口验一次**; ② 接口实际只支持 `deepseek-flash` / `deepseek-v4-pro`; ③ 视觉失败路径**只写日志**(与 M-20260911-41 同款的“静默回退”毛病)。
- 影响面: 1.4.1 之后按新默认真空装的用户; 手动填该名字的老用户同样中招。
- 改动: ① 默认值改 **deepseek-flash**(config.default.json / lang.js 示例 / 使用说明); ② **视觉失败可见化**: 失败时往聊天框推 transient + 把 `visionError` 放进结果对象, 界面在按钮旁与结果块显示(复用既有三语键 visionFail, 此前是死键)。
- 验证: ① 接口实测: `GET /models` = deepseek-flash / deepseek-v4-pro; 图片请求两者 200、`deepseek-v4.1-flash` 400、旧名 `deepseek-v4-flash-vision-exp` 200 但别名到 deepseek-flash; ② 端到端实测(用户密钥 + 合成英文图): full 与 smart 两档各约 1.5s, 行为与设计一致( smart 跳过 Join/世界名/UI 标签, 只翻简介/规则/作者公告并保留 SDK 2.0 原词); ③ 门禁 14 PASS + 隔离冒烟 15/15。
- 教训: **外部标识符(模型名/URL/参数名)必须对着真实接口验一次再写进默认值**; 手边就有密钥, 一次 `/models` 就能避免。“能用 ≠ 名字对”(旧名是被别名过去的)。
- 关联: DEV-NOTES 181(更正 177)
- 补充(2026-09-19, 用户提醒我查官网后核对): 官网模型表写明 **deepseek-v4-pro 不支持 Vision**, 且思考模式默认开启(effort=high) —— 实测同图 关闭思考 1.0s/41 token vs 默认 5.0s/1126 token(思考占 1077), v4-pro 直接回“图片无法显示”。已按文档改为: 视觉请求默认关闭思考(官方域名; 第三方端点默认不带该字段, 可用 ocrtl.vision.thinking 覆盖)=见 DEV-NOTES 182。
- 状态: FIXED(待用户实机确认)

## M-20260919-03 插件卡片上「没有优先级设定框」(其实有, 被折叠区重渲染抹掉了)(用户实机反馈)
- 状态: FIXED(待用户实机确认)
- 严重度: S3(体验: 单个插件的优先级改不了, 只剩页顶的一键重置)
- 来源: 用户反馈(2026-09-19): 「插件系统里的插件少了优先级的设定框」
- 现象: 插件卡片上看不到优先级输入框; 只有插件页顶部的「优先级重置」按钮。
- 根因(**代码里其实有这个输入框, 只是活不过一次渲染**): `app.js` 把它 `insertBefore` 进了 `.plgcard-body` —— 那是**可折叠的设置区**: ① 默认 `display:none`, 不展开就看不见; ② 一展开, `loadPlgSettings()` 会用 `innerHTML = ...` 重写整块, **把刚建好的输入框抹掉**。同一类坑 M-20260911-47 已经踩过一次(删除按钮当时也在折叠区里, 不展开根本看不到)。
- 影响面: 所有想单独调某个插件优先级的用户; 官方与第三方插件一视同仁。
- 改动: 输入框移到**卡片头** `.plgcard-ctrl`(与删除按钮同处, 常显), 带「优先级」标签 + 占位「默认」+ 悬停说明(复用 `thPrio` / `plgPrioPh` / `plgPrioHint` 三个此前躺着没用的键); **留空 = 交回插件自带默认**(与旧版同口径 `priority:null`), 输入夹到 ±999, 保存后给回执(新键 `plgPrioSaved`, 三语)并刷新卡片。
- 验证: 门禁 `frontend-boot.js` 新增断言「卡片头里必须有优先级输入框(带占位提示)」, 并**红队验证**: 把控件改回折叠区 → 门禁报 `FAIL 插件卡片的卡片头里没有优先级输入框(控件被挂到了会被重渲染的折叠区?)`, 恢复后 exit=0; 常规门禁 14 PASS + 隔离冒烟 15/15。
- 教训: **「控件在不在用户看得见的地方」是产品属性, 不是实现细节** —— 同一个坑(卡片级控件放进折叠区)在删除按钮和优先级输入框上各踩一次; 这次把它变成门禁: 只要控件被挪回折叠区就 FAIL。
- 关联: DEV-NOTES 185; 审计 AUDIT-20260911-03 第 28 行
- 状态: FIXED(待用户实机确认)

## M-20260919-04 插件页新增「打开插件文件夹」按钮(用户建议)
- 状态: FIXED(待用户实机确认)
- 严重度: S4(体验优化)
- 来源: 用户建议(2026-09-19): 「给插件导入那个卡片里加个打开插件文件夹目录的按钮如何?」
- 现象/诉求: 安装插件第 1 条路是"把插件文件夹放进程序目录的 plugins", 但用户得自己找路径; zip 导入那条路要手打完整路径。
- 改动: ① 后端新增 `POST /api/plugins/open-dir` —— **不接受任何路径参数**, 只开 `<程序目录>/plugins`(否则等于对外提供了一个"打开任意路径"的接口); 桌面壳走 Electron `shell.openPath`, 纯 Node 走 `cmd /c start`(与既有 `/api/devdocs/open` 同一套做法); ② 插件卡新增「打开插件文件夹」按钮 + 成功/失败回执(三语); ③ 路由基线登记(level 0)并写明理由; ④ **无人值守护栏**: `VRCB_NO_SHELL=1` 时只回路径不弹窗 —— 否则每跑一次冒烟都会在用户桌面弹出资源管理器; 冒烟脚本已设该变量。
- 验证: 门禁 14 PASS; 隔离冒烟 15/15(backend-flow 100 → **105 条**): 接口可用 / 只回 plugins 路径 / **传入 path 参数被忽略** / 无人值守 skipped=true / GET 不匹配 404; 使用说明第七节补了两行。
- 关联: DEV-NOTES 186

## M-20260920-01 控制台「打开页面」(第三方面板)是死按键 —— 面板容器在 1.4.x 控制台里缺失(开发 B站插件时自查)
- 状态: **WONTFIX-面板 / FIXED-死按键**(2026-09-25 结论): 面板容器缺失已久且没有真实需求方, 决定**不支持插件自带面板**; 「打开页面」死按键与关闭残留逻辑**已摘除**, 带 panel 的插件改为显示一行说明(三语 `plgPanelGone`), 设置统一走 `manifest.settings`(见 PLUGIN-DEV.md)。恢复面板能力需另立功能卡。
- 严重度: S3(体验: 插件自带设置页打不开, 第三方插件的面板能力等于没有)
- 来源: 做 B站插件设置界面时顺手核对 —— 点按钮 → 前端找不到容器
- 现象: 插件卡片上的「打开页面」按钮点了没有任何反应。
- 复现: 1. 启用任一带 `panel` 的插件(如 weather-board); 2. 在插件卡片点「打开页面」; 3. 期望弹出面板, 实际什么都不发生。
- 根因: ① `app.js` 的处理器取 `plgPanelOverlay` / `plgPanelFrame`, 而这两个元素在 `index.html` 里**根本不存在**(新版控制台重写时丢了容器, 同类遗漏见 M-20260907-01「缺失面板类」), 处理器开头 `if (!ov || !fr) return;` 于是静默返回; ② `GET /api/plugins/panel` 只回 JSON(`{title, html}`), 没有把面板 HTML 渲染成 iframe 页面的壳, 也没有 `wxSaveAll` / `plgPickXlsx` 这类"面板内函数 → 插件 `api` 方法"的桥 —— 也就是说面板即便弹出来也调不到插件方法。
- 影响面: 1.4.x 全版本; 官方 weather-board / friend-welcome / scheduled-board 与所有带面板的第三方插件。
- 改动(本次**未修**, 只登记并绕开): B站插件不走面板, 改用 `manifest.settings` + 插件卡片自动渲染(见 DEV-NOTES 197); 面板本身两个选项: 补"容器 + 渲染壳 + api 桥", 或明确废弃并摘掉「打开页面」按钮。
- 验证: 本次只做静态走查(`app.js:236` / `app.js:471` / `server.js:559`); 待修时补断言(点按钮必须出现 iframe 且能调到插件方法)。
- 关联: DEV-NOTES 197; M-20260907-01(缺失面板类)

## M-20260920-02 占位插件的 README 说"拷进 plugins/ 能正常加载", 其实导出形状不符合插件契约(自查)
- 状态: FIXED
- 严重度: S4(开发期误导, 不影响用户)
- 来源: 自查(把占位代码搬进 `plugins/` 时)
- 现象: `插件研发/bilibili-live/index.js` 导出的是 `{onLoad, onUnload}`, 而契约要的是 `module.exports = function (ctx) { return { apply, dispose, api, panel } }`。
- 根因: 写占位骨架时按"类钩子"的直觉写的, 没对着 `docs/PLUGIN-DEV.md` 逐字核对导出形状; 而"能正常加载"**从未真正验证过** —— 门禁不扫 `插件研发/`(不随包出厂), 谁也没试过把它拷进 `plugins/`。
- 改动: 代码搬进 `plugins/bilibili-live/` 并改成真正的插件工厂(`apply` / `dispose` / `api`), 从此由 GPLUG 门禁按同一套契约校验; 占位 README 里那句话已删掉。
- 验证: `node scripts/checks/plugin-check.js` → `OK bilibili-live v0.2.0 (api 2.0.0, 授权哈希 bilibili-live@0.2.0|2.0.0|cc04ae4c...)`; 插件离线单测 166 条全绿。
- 教训: **"文件放对了"不等于"契约对"** —— 契约类的东西要对着规范逐字写, 并且让门禁覆盖得到(现在由 GPLUG 覆盖)。
- 关联: DEV-NOTES 197

## M-20260925-01 【C3·审计器自身】dep-audit 的 npm audit 是**假通过**(ENOLOCK 被当成"0 漏洞")(PROCESS-03 3A 发现)
- 状态: FIXED(假通过已消除; 让 npm audit 真正可跑需用户决定加不加根 lockfile)
- 严重度: C3(依赖侧防线形同虚设, 但不直接可利用)
- 来源: 2026-09-25 走 PROCESS-03 3A 时, 注意到 dep-audit 打印 OK 而其 stderr 里有 npm 报错
- 现象: `node scripts/checks/dep-audit.js` 打印 `OK npm audit: 严重 0 / 高危 0 / 中 0 / 低 0`, 但 npm 实际**没跑成功**。
- 根因: 本机工作区在 UNC 路径上且**仓库根没有 package-lock.json**, `npm audit --json` 回 `{"error":{"code":"ENOLOCK",...}}` 并退出 1; dep-audit 的 catch 分支解析该 JSON 后取 `j.metadata.vulnerabilities`(**不存在**)→ 得到 `{}` → 当成"0 个漏洞"打 OK。**扫描器说自己绿了, 比漏报更危险**。
- 改动: `scripts/checks/dep-audit.js` catch 分支: 没有 `metadata.vulnerabilities` 就报 **WARN + 原因**, 不再算通过(新增 warn 计数与汇总行)。
- 验证: 复跑输出 `WARN npm audit 没有给出结果(ENOLOCK: This command requires an existing lockfile.) —— 这条不算通过, 需人工确认` + `---- 1 WARN ----`; 依赖清单与 8 项受监控产物哈希仍 OK。
- 已修(2026-09-25, 用户"继续完成修补"): ① 生成并提交根 `package-lock.json`(**26KB**, 在本地临时目录用 `npm install --package-lock-only --ignore-scripts` 生成后拷回 —— UNC 工作区里 npm 的 cmd 包装器跑不了); ② 修掉 `dep-audit` 执行 npm 的方式: Windows 上 `.cmd` 必须 shell 才能 spawn, 而 shell(cmd.exe) 不接受 UNC 做 cwd → 改为**用当前 node 直接跑 npm 的 CLI js**。复跑结果: `OK npm audit: 严重 0 / 高危 0 / 中 0 / 低 0(合计 0)` —— 依赖审计从"假通过"变成**真的在跑**。
- 关联: DEV-NOTES 208; PROCESS-03 §0「审计器本身也要被审计」

## M-20260925-02 【C2·已修】弹幕服务器地址未做白名单校验 —— 认证令牌可能被发到任意主机(PROCESS-03 3A 发现)
- 状态: FIXED
- 严重度: C2(令牌外泄的前提是 start 响应被篡改, 但代价高、修起来便宜)
- 来源: 审计新插件代码时自查(manifest 声明的域名只对 `ctx.http.request` 生效, WebSocket 不受门禁约束)
- 现象: `session.js` 直接用 start 响应里的 `host_server_url_list` 建连接; 而**认证帧里带 auth_body(令牌)** —— 被篡改/劫持的响应就能把令牌发到 `wss://evil.example.com`。
- 根因: 动态返回的服务器地址是**外部输入**, 原实现照单全收(`07-接入实现要点.md` 里其实写过"需白名单校验", 但没实现)。
- 改动: `session.js` 新增 `hostAllowed()` 与 `allowHosts`(默认 `*.chat.bilibili.com` + 本机回环); 白名单外**不建连接**、记 `lastError` 并写日志; 纯函数导出便于断言。
- 验证: 新增 9 条单测 —— 官方域名/子域/回环放行; 陌生域名拒绝; **伪造后缀 `chat.bilibili.com.evil.com` 拒绝**(按域名边界匹配); 白名单外主机 wsFactory **一次都没被调用**。
- 残余边界(诚实): 框架层仍不会拦"插件自己 new WebSocket(...) 去别处" —— 本次是**插件自己**加了闸; 要框架级强制需另立卡。

## M-20260925-03 【C3·已修】帧解析缺三道闸: 压缩炸弹 / 超长帧 / 缓冲无限涨(PROCESS-03 3A 发现)
- 状态: FIXED
- 严重度: C3(内存类 DoS; 触发前提是服务端被控制或数据被篡改)
- 根因: 帧头长度由对端说了算; `brotliDecompressSync` 无上限(几百 KB 可解出几百 MB); 压缩帧可嵌套; `session` 接收缓冲无上限。
- 改动: `frame.js` 三道闸 —— ①单帧声明长度上限 8MB(`too-large` 错误帧, 不去分配内存)②解压后上限 4MB(`maxOutputLength`, 抛错即当坏帧)③压缩嵌套 ≤3 层; `session.js` 加 8MB 接收缓冲上限(超限断开重连)并把错误帧写进日志。
- 验证: `frame.test.js` 新增 4 条(超长帧 / 真·压缩炸弹 / 5 层嵌套 / **正常一层压缩仍照常展开**), 既有用例全绿。

## M-20260925-04 【C4·已修】surface-scan 扫描器盲区: 把"永不进包"的测试文件算进了出厂攻击面(PROCESS-03 3A 发现)
- 状态: FIXED
- 严重度: C4(扫描器噪音, 会逼着基线无意义扩容或被忽略)
- 现象: 报 `新增域名 i0.hdslb.com, x` 与 `新增危险API child_process: plugins/bilibili-live/test/run-all.js` —— 全是测试夹具里的假 URL 与测试汇总脚本。
- 根因: 脚本注释写着"只扫会随包出厂的代码", 实现却只跳过 `node_modules/vendor/.git`, 不知道 `scripts/pack-exclude.json`(打包脚本用的唯一排除清单)。
- 改动: 读 `pack-exclude.json` 的 dirs/files 并在遍历时跳过; 复跑后只剩两个**真实**新增域名。
- 验证: `FAIL 外部域名 新增: api.live.bilibili.com, live-open.biliapi.com`(人工复核后进基线: 域名 14 → **16**, `updatedAt` → 2026-09-25), 其余类别全部 OK。

## M-20260925-05 【C3】i18n 取词函数 `tr` 在加载期不可用(app.js 依赖后加载的 app-security.js)(本轮实机发现)
- 状态: **FIXED**(2026-09-25 根因已除: `tr`/`t`/语言码归位 `lang.js`(head 最先加载), app-security.js 只留 `langGet/langSet`; GBOOT 加断言"lang.js 执行后 tr 立刻可用"; 前端桩件阶段 2~8 的沙箱统一补跑 lang.js)
- 严重度: C3(实机日志 `[前端] Promise拒绝: tr is not defined`)
- 现象: 页面加载期的异步路径(微任务/立刻返回的 fetch 回调)调 `tr()` 抛 ReferenceError → 某处文案不更新, 只留一条 Promise 拒绝。
- 根因: `function tr()` 定义在 **app-security.js**, 而它在 app.js **之后**执行; GBOOT 原来只拦"顶层同步调用", 异步路径是漏网。
- 已做(兜底): app.js 顶部加 `window.tr` 兜底(按原键显示 + 英文 console 提醒一次), app-security.js 执行后用真 tr 覆盖。
- 待修(**根因**): 把取词函数与词典初始化从 app-security.js 挪到 lang.js(或独立 `i18n.js`, 排在 app.js 之前), app-security.js 只留安全策略; GBOOT 补断言"app.js 执行前 tr 必须已可用"。
- 关联: DEV-NOTES 208

## M-20260925-06 【C3】隔离冒烟的"插件生命周期"用例只覆盖了 1 个插件(本轮新建, 泛化待做)
- 状态: **FIXED**(2026-09-25: `plugin-behavior.js` 新增"通用插件生命周期"块, 遍历 `plugins/` 全部 5 个插件跑 factory→apply→dispose, 断言"不抛错 / 数据源 enabled+priority+getText 齐 / dispose 后定时器全取消"; 结果 45 PASS / 0 FAIL)
- 严重度: C3(本轮正是这类缺口放过了"数据源没 enabled")
- 现状: `backend-flow.js` ⑦c 只对 `bilibili-live` 跑"批准→启用→调接口→停用→再启用", 并断言"数据源已注册/停用后接口不可调"。
- 待修: 泛化成遍历 `plugins/` —— 每个插件至少断言: 工厂 apply/dispose 不抛错、启用后列表 enabled、停用后接口 400、注册的数据源 `enabled` 为真(后者用假 ctx 在 plugin-behavior.js 做即可)。
- 关联: DEV-NOTES 209/210

## M-20260925-07 【C4】`feature-accept.ps1` 的 ASSERT 正则不能含引号(框架传参把引号吃掉)(本轮写功能卡时踩到)
- 状态: **FIXED**(2026-09-25): 断言改走 **base64** 通道(`feature-accept.ps1` 编码 → `smoke.ps1 -AssertB64` 解码), 引号/竖线不再经过命令行解析层; 功能卡里那条正则已改回自然的 `"id":"bilibili-live"` 写法并复跑 **19 PASS / 0 FAIL**。
- 严重度: C4(工具坑: 写卡片的人会以为是自己正则写错)
- 现象: `- ASSERT: 插件已被装载并列出|/api/plugins|"id":"bilibili-live"` 永远 FAIL, 去掉引号(`bilibili-live`)立刻 PASS, 而打印出的响应体里明明有 `"id":"bilibili-live"`。
- 根因: 断言文本经 PowerShell 参数/字符串层传递, 双引号在某层被剥掉。
- 待修: 改成不经引号层的传递(写临时 JSON 再读 / base64 / 单引号包裹), 并删掉卡片模板里的规避说明。
- 关联: DEV-NOTES 207/210

## M-20260925-08 【C4】官方插件设置"死面板 + 老内联渲染器"两套并存(与 M-20260920-01 同源)
- 状态: OPEN
- 严重度: C4(体验/维护: 用户点了没反应; 两套机制并存容易漏改)
- 现状: ① 「打开页面」仍是死按键 —— 4 个官方插件的 `panel` 全部打不开; ② 官方插件设置走各自 `window.__plgset_<id>` 内联 HTML, 而本轮新增的通用机制是 `manifest.settings`(数据驱动 + 密钥不回显 + 保存热生效)。
- 待修: 先对面板给出结论(补齐 或 废弃并摘按钮), 再把 4 个官方插件设置逐步迁到 `manifest.settings`(**迁移完成前不要删 `__plgset_*`**, 否则设置界面直接消失)。
- 关联: M-20260920-01; DEV-NOTES 197/210

## M-20260927-01 【C4】轻量版在 Node 18/20 上会以"看不懂的方式"失败: 说明没写清 + 主程序无版本自检(PROCESS-01/02/03 标准审计发现)
- 状态: FIXED
- 严重度: C4(文档口径缺口; 直接后果是用户装完跑不起来却拿不到可读提示)
- 来源: 2026-09-27 标准与记录审计(汇报 P0-5, 用户拍板"连启动检查一起做")
- 现象: `package.json` 已是 `engines.node >=22`、README 也写明 22+("随包的插件用了全局 WebSocket, Node 18/20 会失败"), 但《使用说明》轻量版一段只写"需要电脑已安装 Node.js"; 且**主程序启动时没有任何版本自检** —— Node 18/20 用户只能看到插件在后台报 `WebSocket is not defined` 之类的错, 或某个功能"就是不动"。
- 复现: 1. 在 Node 18/20 环境解压 Lite 包; 2. 双击 `启动.bat`; 3. 期望: 明确告知需要 Node 22+; 实际(改前): 启动看似正常, 启用歌词/B站插件后才以无关报错的形式失败。
- 影响面: 按《使用说明》装轻量版且系统 Node < 22 的用户。桌面版不受影响 —— 实测 `ELECTRON_RUN_AS_NODE=1 electron -e ...` → `electron-node 24.18.1 / electron 43.4.0 / ws-global function`。
- 根因: ① `engines` 字段只对 npm 安装生效, 双击 bat 的用户走不到; ② "运行要求"写在说明文件的**插件章节**(第 395 行)而不是安装章节; ③ 主程序把环境判定权完全交给插件运行时。
- 改动: ① `使用说明.txt` 轻量版段 → "需要电脑已安装 Node.js **22 或更高(18/20 会跑不起来)**"; ② `src/main.js` 启动横幅之后加自检: `process.versions.node` 主版本 < 22 → `logger.warn` 明确提示并给出升级指引(**只提示、不拦启动**); ③ `docs/DOC-BASELINE.json` 把 `Node.js 22 或更高` 固化为 must 断言(GDOC 从此守这条口径)。
- 验证: 常规门禁 **14 PASS**(G1 覆盖 main.js 语法 / G2 编码 / GDOC 含新断言 0 FAIL)+ 隔离冒烟 **15/15 PASS**; 详见 DEV-NOTES 219。
- 关联: DEV-NOTES 219; 条目 218(审计批 A)

## M-20260927-03 【C3】manifest.ai 没进 status().permissions → AI 插件既不显示也不走高危确认(功能卡收口时发现)
- 状态: FIXED(2026-09-27)
- 严重度: C3(安全 UX 静默降级; 当时没有任何插件声明 ai, 属潜在缺口 —— 一旦有 AI 插件, 用户会在"不知道它要花我的 AI 额度"的情况下授权)
- 来源: 2026-09-27 功能卡收口时跑 feature-accept, F-20260903-02 的"审批窗AI能力显示"断言 FAIL, 顺链查到根因
- 现象: 声明 `manifest.ai.tasks` 的插件在审批窗里**看不到 AI 能力项**, 也**不需要输入插件名确认**; 而《使用说明》第 138/221 行明确承诺"声明进程执行或 AI 能力的高危插件还需输入插件名确认"。
- 根因: `manifest.ai` 是**顶层**字段(PLUGIN-DEV 示例), 但 `PluginManager.status()` 只回 `permissions: e.manifest.permissions`; 前端 `app.js` 的 `plgPermsDesc` / `plgPermsHtml` / `plgWarn` 一直按 `p.permissions.ai` 判定 → 恒为 undefined(既不显示、也不进高危档)。
- 影响面: 所有走控制台审批的 AI 插件(当前 **0 个**; 官方 5 个插件均未声明 ai)。潜在面: 未来任何 AI 插件。
- 改动: ① `src/pluginsys/manager.js` 新增纯函数 `permsViewOf(manifest)`(把 `manifest.ai.tasks` 归并进 `permissions.ai`, 其余字段原样透传), `status()` 改用它, 并导出供门禁断言; ② `scripts/checks/plugin-check.js`(GPLUG)新增 **6 条断言**: 5 条纯函数(映射成功 / 不覆盖原字段 / 未声明不产生 / 空数组不产生 / manifest 缺失安全回退)+ **1 条行为级**(临时目录造一个声明 ai 的假插件, 真实 `new PluginManager(...)` 后断言 `status().plugins[0].permissions.ai.tasks` 存在)。
- 验证: ① GPLUG → `0 FAIL / 0 WARN`(6 条新断言全绿); ② **红队**: 把 `status()` 改回旧写法 → 门禁报 `FAIL status() 行为: 声明 ai 的插件没有带 permissions.ai —— 审批窗会漏掉 AI 高危确认与 AI 显示`(exit=1), 恢复后 `0 FAIL`; ③ 常规门禁 14 PASS + 隔离冒烟 15/15。
- 关联: DEV-NOTES 221; F-20260903-02; 使用说明 第 138/221 行
## M-20260927-02 【C4】两张功能卡的 ASSERT 指向重构后不存在的标识符 → feature-accept 假 FAIL(功能卡收口时发现)
- 状态: FIXED(2026-09-27)
- 严重度: C4(记录与工具: 卡片"自测"常年 FAIL, 反而没人看得出功能到底还在不在)
- 来源: 2026-09-27 功能卡收口时跑 feature-accept
- 现象: `feature-accept.ps1 -Card F-20260903-01` → `SMOKE RESULT: pass=13 fail=2`; `-Card F-20260903-02` → `pass=13 fail=1`。失败项 = "审批窗风险分级在页面脚本|/app.js|plgRiskHigh / plgPermsRisk" 与 "审批窗AI能力显示|/app.js|permAi"。
- 根因: 这三条断言写于 2026-09-03, 之后前端经历 2026-09-11 的拆分与重写(app.js 拆出 app-security.js 等), 审批窗实现改名为 `plgPermsHtml` / `plgWarn` / `plgRiskNote` / `plgAiShort`; **旧标识符 `plgRiskHigh`、`permAi` 只剩 lang.js 里的死键, `plgPermsRisk` 从来没有过**。断言没人跑, 于是没人发现(这正是 M-20260927-03 那种真缺口能藏两个月的原因)。
- 影响面: 这两张卡的自测长期假 FAIL; "功能还在不在"没有机器证据(实际功能仍在, 见验证)。
- 改动: ① 两张卡的 ASSERT 行改为**真实且带行为含义**的标识符(F-20260903-01: `plgPermsHtml` + `plgRiskNote`; F-20260903-02: `plgAiShort`), 每张卡加一行"断言重校(2026-09-27)"说明; ② F-20260903-02 用文字指向 GPLUG 的 6 条 AI 映射断言 —— **不写实例断言**(当前无插件声明 ai, 写了就是假绿); ③ 两张卡的 D3/D4 勾选项按实测补全。
- 验证: 改后重跑 —— F-20260903-01 `SMOKE RESULT: pass=15 fail=0`(exit=0); F-20260903-02 `pass=14 fail=0`(exit=0); 功能本体走查 `app.js:176-186`(风险着色 + 高危判定 + 输入插件名/ID + 5 秒倒计时)与 `index.html:365-376`(`plgModal` / `plgRiskNote` / `plgConfirm` 容器在)。
- 遗留: ~~`plgRiskHigh` / `permAi` 死键~~ **已于 2026-09-27 清理**(三语各删 2 键, 649 → 647 键, 见 M-20260927-04); `plgPermsRisk` 从未存在过(只出现在卡片文本里, 卡片已改)。
- 关联: DEV-NOTES 222; F-20260903-01 / F-20260903-02; M-20260927-03
## M-20260927-04 【C4】i18n 死键清理: `plgRiskHigh` / `permAi`(前端重写后被更强措辞取代)+ 台账数字同步
- 状态: FIXED(2026-09-27)
- 严重度: C4(i18n 卫生; 直接后果是"看键猜功能"—— 本轮正是靠死键才误判过审批窗功能是否还在)
- 来源: M-20260927-02 的遗留项(功能卡收口时发现)
- 现象: `lang.js` 主字典里三语各有一条 `plgRiskHigh`("(高危: 可执行任意命令!)")与 `permAi`("AI 能力(使用你的 AI 配置与密钥, 可能产生费用):"), **全仓库无任何代码引用**(已用 `plgRiskHigh|permAi|plgPermsRisk` 扫 `src/**`、`plugins/**`、`electron/`、`index.html` 佐证)。
- 根因: 2026-09-11 前端重写把审批窗改成按权限逐项渲染 + 风险着色, 旧的两条"整块警告"文案被新键取代, 但旧键没人删 —— GI18N 只管"三语键集合是否一致", **不管"键有没有人用"**(这点在条目 214 里已有过同款记录)。
- 关键判断(先核实再删): 删之前确认**新措辞没有变弱** —— 现值 `plgAiCons` = "可能把屏幕/聊天内容发送给第三方(内容外泄)+ 产生调用费"、`plgProcCons` = "可能执行任意命令、控制整台电脑、装后门"、`plgWarnNote` = 明确的批准/取消告知; 旧键的"(高危: 可执行任意命令!)"与"可能产生费用"**已被覆盖且更具体**, 故不存在"删掉就丢警告"的风险。
- 改动: ① `src/web/public/lang.js` 三语各删 2 键(共 6 处), 649 → **647 键**, 85,609 → **85,247 字节**; ② `docs/PROCESS-02` §7 台账同步为实测值(647 键 / 85.2KB); ③ 本卡与 M-20260927-02 的遗留互相勾销。
- 验证: `i18n-check.js` → 三语 **647 键(缺 0 / 多 0 / 空 0)**; `i18n-usage.js` → 引用完整性 OK(tr() 269 / data-t 234 / 字典 647); `i18n-hardcode.js` → 白名单基线不变(21 + 6 项); 常规门禁 14 PASS + 隔离冒烟 15/15。
- 关联: DEV-NOTES 223; M-20260927-02(发现者); 条目 214(同类: 死键是移植遗漏的指纹)
## M-20260927-05 【C4】DEV-NOTES 历史结构异常 4 处: 编号倒序 ×2 + 空条目 ×2(建 GNOTES 门禁时发现)
- 状态: **FIXED**(2026-09-27 同日清理完毕: 倒序搬正 + 空条目加标注 + 白名单清空)
- 严重度: C4(检索与可信度: 记录乱序会让"按编号读历史"的人走错方向)
- 来源: 2026-09-27 新建 `dev-notes-index.js`(GNOTES)时, 门禁**第一次运行**就报出来
- 现象(4 处, 门禁输出为证): ① 条目 **122 在 121 之前**(269/283 行); ② 条目 **214 在 211 之前**(962/969 行); ③④ 条目 **110、111 是空条目**(只有标题没有正文, 184/185 行, 且 112 号缺失)
- 根因: 与本次会话我自己犯过两次的错**同一类** —— 追加条目时锚点取成"上一条内部的某一行", 新条目被插进上一条中间/之前; 当时的门禁(GDOC 等)只守说明文件, 不守 DEV-NOTES 的结构, 所以没人发现。
- 处置(本次): **先登记 + 进基线白名单**(`docs/DEV-NOTES-INDEX-BASELINE.json`): GNOTES 对白名单内报 WARN、白名单外报 **FAIL** —— 新事故立刻红灯, 历史项不阻塞提交。
- 待办(需要用户定): ① 两处倒序**可以纯搬块修正**(用"输入集合 = 输出集合"断言保证一个字节不丢), 但会改动历史记录的行序; ② 空条目 110/111 的正文已不可考(标题即全部信息): 要么补写"当时发生了什么", 要么标注"(正文缺失, 仅存标题)"。**建议**: 倒序搬正 + 空条目加标注, 一次做完并把过程写进 DEV-NOTES。
- **清理结果(2026-09-27)**: ① 两处倒序用脚本**按编号重排**(断言: 块集合一致 + 内容零丢失 + 重排后严格递增, 全部 true; 位置变化的块 = 121/122/211/212/213/214); ② 两个空条目各加一行"正文缺失"标注并指向同期条目(113/114), **不追补、不臆造内容**; ③ `docs/DEV-NOTES-INDEX-BASELINE.json` 两张白名单表**清空**(留 `clearedAt/clearedBy` 字段说明来龙去脉), 从此非空即代表存在被容忍的历史异常。
- 验证: `node scripts\checks\dev-notes-index.js` → **0 FAIL / 0 WARN**(条目编号严格递增 119 条 / 每条目都有正文 / 索引一致); 常规门禁 15 PASS + 隔离冒烟 15/15。
- 关联: DEV-NOTES 225(门禁建立)、**226(清理)**; M-20260927-02 / M-20260927-04(同类写入事故)
## M-20260927-06 【S3】启动彩蛋"按日期触发"从未真正生效: mmddOf 不认 ISO 日期(用户实机"不播放视频")
- 状态: FIXED(2026-09-27)
- 严重度: S3(彩蛋是锦上添花, 不播不影响正常使用; 但"从不触发"= 该功能 100% 失效)
- 来源: 用户实机测试 —— 我把触发日期改成今天后请其自测, 反馈"不播放视频"(2026-09-27)
- 现象: 事件窗口设成今天 → 重启程序 → 启动画面只有普通动画, 不播视频; `config.json` 的 `efx.played` 始终为空(证明判定根本没命中)。
- 根因(E1 实测): `efxDecision` 的**默认路径**用 `mmddOf(localDateStr())`, 而 `localDateStr()` 返回 **'YYYY-MM-DD'**, `mmddOf` 的正则只接受 **MM-DD** → 返回空串 → `dayNumOf('') = -1` → `efxInWindow` 恒为 false。`?date=` 与测试页路径总是显式传 MM-DD, 所以一直显示正常 —— 这个 bug 从功能上线(`486790a`, 2026-09-12, 1.4.0)一直藏到 1.4.5。
- 影响面: **1.4.0 ~ 1.4.5 全部版本**: 任何"按日期窗口"的特殊彩蛋都不播("开关关→强播一次"的路径同样走这个判定, 也不播)。显式传 `date=MM-DD` 的调用(开发测试页预览)不受影响。
- 改动: ① `src/web/server.js`: `mmddOf` 改为与 `parseDateArg` 同口径(`^(?:\d{4}-)?(\d{2})-(\d{2})$`), ISO 与 MM-DD 都接受, 垃圾输入仍返回空串; ② `scripts/checks/backend-flow.js` 新增 **3 条回归断言**(隔离实例): 默认路径(不传 date)命中今天 / 显式传 ISO 日期命中 / 窗口外日期不命中 —— 全部 `dry=1`, 不写已播状态。
- 验证: **红队对照**(必做): 把 `mmddOf` 改回旧实现 → 断言报 `FAIL 启动彩蛋: 默认路径(不传 date)命中今天的窗口(action=normal)`(backend-flow 134 PASS / 1 FAIL); 恢复修复 → `PASS ... (action=special)`(backend-flow **135 PASS / 0 FAIL**) —— 断言确实抓得住这个 bug。常规门禁 15 PASS + 隔离冒烟 15/15。
- 遗留: 已发布的 **1.4.5 带此 bug**, 修复随**下一个版本(1.4.6)** 出厂; 用户本机从仓库运行, 重启即生效。
## M-20260927-07 【S3】**彩蛋视频播放每几秒卡顿一下**(用户实机; 主假设: 窗口被遮挡时的后台节流)
- 状态: **FIXED(2026-09-27 深夜结案)** —— 真因是"**硬件视频解码路径在这台双显卡机器上呈现跟不上**"; 证据与验证见文末第五/六轮与【结案】。修复随 1.4.6 出厂, 用户本机重启即生效(本轮已实机验证)。
- 严重度: S3(彩蛋视频可看但观感差; 不影响主功能)
- 来源: 用户实机反馈(2026-09-27): "播是播了, 但是播放三秒就卡顿一下"(承接 M-20260927-06 修复后)
- 现象: 启动彩蛋视频能播, 但**周期性卡顿**(用户描述周期约 3 秒)。本机复现不了(用户环境: 戴 VR, 窗口被 VRChat 盖住)。
- 已排除(证据): ① **文件本身干净** —— 解析 mp4: faststart(moov 在 mdat 前)、视频 avc1 30fps(16000 时间基的 2×528+1×544 是标准的 30fps 表达, 无抖动)、音频 mp4a(AAC) 48kHz、总长 59.47s、平均码率仅 1058 kbps; ② **服务端流式传输无问题** —— `/api/special/video` 支持 Range(206/416 都有断言)、`createReadStream` 直传且带 `Content-Length`; ③ **采样不是原因** —— 用户 config 里 hardware/media/pages 三个数据源**全部停用**。
- 主假设(待验证): 窗口被 VRChat 遮挡时, Chromium 的**后台节流**(`backgroundThrottling` 默认 true)对该窗口降频绘制 → 视频合成周期性掉帧。本程序的设计场景恰恰是"窗口常年被盖住"。
- 改动(低风险, 一行 + 一个开关): ① `electron/main.js` 主窗口加 `webPreferences: { backgroundThrottling: false }`; ② 启动时 `app.commandLine.appendSwitch('disable-background-timer-throttling')`。
- **判据测试(请用户做, 用来证实/证伪)**: ① **浏览器直放同一个文件**: 在浏览器打开 `http://127.0.0.1:19190/api/special/video?file=assets%2Fvideos%2Ffes-0615.mp4` —— 浏览器流畅而程序窗口卡 → 指向窗口/渲染层(与本次改动方向一致); 两边都卡 → 指向文件或机器负载(GPU 被 VR 占满)。② **窗口切前台**看同一段视频: 若卡顿明显减轻 → 证实后台节流假设。③ 补充信息: 是"每 3 秒规律一次"还是"只在前 3 秒一次"? 当时是在 VR 里看桌面(VD/SteamVR)?
- 下一步(若改动无效): ① 用控制台页面周期轮询做 A/B(临时关掉 3s/5s 轮询看是否消失); ② 试 `--disable-gpu` 或 `app.disableHardwareAcceleration()` 对比; ③ 重新编码测试视频(结构虽干净, 但换一版可彻底排除文件因素)。
- **第一轮验证结果(2026-09-27 晚, 用户)**: ① **浏览器直放不卡** ✓(文件/机器/传输全部没问题, 差异确实在窗口/渲染层 —— 与主假设方向一致); ② 桌面端**不播放** —— 经查**不是回归, 是设计里的 `oncePerDay` 生效**: `config.efx.played = {"fes-0615@1":{"forced":false,"last":"09-27"}}` 说明当天已播过一次(`logs/app.log` 20:42 那次), 随后的 20:50 / 20:51 两次启动按设计返回 `off`(理由"开关开但今天已播过")。**即: 节流改动实际上还没被验证过**(后两次启动根本没播视频)。处置: 本地测试事件 `version` 1 → 2(key 变 `fes-0615@2`, 无已播记录 → 下次启动会播); 想反复测可在控制台执行 `fetch('/api/config',{method:'POST',body:JSON.stringify({efx:{oncePerDay:false}})})`, 测完记得改回 `true`。
- **第二轮验证结果(2026-09-27 晚, 用户)**: 桌面端**仍然每 ~3 秒卡一次**, 且"**视频明显掉帧 + 声音同时暂停, 恢复后直接跳过中间那段对上时轴**"。浏览器(同一服务进程 19190 直放)**依旧流畅**。
  · **关键推理**: 浏览器与桌面端**访问的是同一个服务进程**(19190 由桌面壳主进程托管), 所以"服务端/主进程周期性阻塞"被排除 ✓; 同样的文件、同样的 Chromium 内核, **唯一差别是窗口上下文**(桌面窗口被 VRChat 盖住 / 可能最小化) → 指向 Chromium 的**遮挡检测与后台降级**(`CalculateNativeWinOcclusion` / `--disable-backgrounding-occluded-windows`)。
  · 处置: ① 保留 `backgroundThrottling:false`(它单独不够, 但方向正确); ② **新增三个开关**: `disable-backgrounding-occluded-windows` / `disable-renderer-backgrounding` / `disable-features=CalculateNativeWinOcclusion`。
  · 待验证的判据(若仍卡): (a) **关掉 VRChat** 再放一遍 —— 判 GPU 争抢; (b) 命令行带 `--disable-gpu` 启动 —— 判硬件解码/合成路径; (c) **把程序复制到本地盘**跑一遍 —— 用户实例跑在 `Z:` 网络映射盘上, 视频与所有 I/O 都走 SMB, 这是第三假设; (d) 当时窗口是**最小化**还是只是被盖住?
- **追加(2026-09-27 晚)**: ① 用户要求**去掉"每天只播一次"** —— 已落地(见 DEV-NOTES 234): 窗口内每次启动都播, `played` 只记录不拦, `oncePerDay` 成了兼容字段; 这样用户可反复启动做 A/B 验证, 不用再改版本号。② **撤回"网络盘 I/O"假设**: 浏览器直放与桌面端**走的是同一条服务端读取路径**(同一进程同一文件), 若 SMB 抖动是主因, 浏览器端也该同样卡 —— 与实测"浏览器流畅"直接矛盾; 且用户网络是 2.5G 网卡 + 10G 光纤交换机, 带宽/延迟都不是瓶颈。该假设降为最后手段。③ 主假设仍是**窗口上下文**(遮挡检测/后台降级), 已加三个开关待重启验证; 若无效, 剩下两条对照: 关 VRChat(资源争抢) / `--disable-gpu`(解码·合成路径)。
- **第三轮(2026-09-27 深夜, 用户"还是那样卡, 开始播放 5 秒后 3 秒一卡, 游戏现在也没运行")**:
  · **"资源争抢(VRChat/VR)"这条被排除** ✓(游戏没开也照卡); **"遮挡/后台降级"也无效** ✗(已加的四个开关没解决问题)。
  · **"网络盘 I/O"被实测否定**: 逐块读同一文件 —— UNC 122 块 **2ms** / `Z:` 122 块 **2ms** / 本地盘 1ms(全部已缓存, 无一块 >30ms) → 用户判断正确, 该假设**彻底撤回**。
  · **新线索(高度可疑, 待自证)**: 我用 `electron --no-sandbox <探针>` 读 `app.getGPUFeatureStatus()` 得到 `video_decode = disabled_software`、`gpu_compositing = disabled_software`、`glImplementationParts = (gl=none,angle=none)`、`inProcessGpu = true` —— **软件解码 + 软件合成**。这解释得通"浏览器(硬件解码)流畅 / 壳内(软件路径)周期性掉帧"。
  · **但这个探针有混淆, 不能据此下结论**: 我这边跑 Electron 时可能根本拿不到那张 5070 Ti(双卡: RTX 5070 Ti + AMD 核显), 而用户**运行中的壳**不一定相同(它的进程表里确实有 `--type=gpu-process`)。
  · **因此加了可自证的诊断字段**: `/api/diagnose` 现在带 `gpu`(取自**运行中那个壳**的 `app.getGPUFeatureStatus()`, 纯 Node 模式如实回 `available:false`)。**请用户在桌面壳运行时打开 `http://127.0.0.1:19190/api/diagnose`, 把 `gpu` 段发回来** —— 若 `software: true` 则方向锁定为"硬件加速没起来"(候选修法: `--ignore-gpu-blocklist` / `--disable-gpu-sandbox` / 指定 ANGLE 后端; 或把彩蛋素材降到 720p 以下/降低窗口内缩放成本)。
  · **另需一条对照**: 浏览器**无痕窗口**再放一次 —— 排除"HTTP 缓存让浏览器看起来流畅"这一假象(此前浏览器测试可能命中了缓存)。
- **第四轮 = 根因找到(2026-09-27 深夜) —— 与 GPU/遮挡/网络盘**都无关** ✗✗✗**: `plugins/ocrregion.js`(OCR 区域字幕源, 用户 config 里 `enabled: true` / `intervalMs: 3000`)**每一个 tick 都 `execFile('powershell.exe', [... screen_capture.ps1 ...])`**。
  · **实测成本(E1)**: 直接跑同一条 PowerShell 截图命令 → **901ms / 919ms 一次**; 也就是说这台机器上**每 3 秒有 ~0.9 秒的 CPU/进程尖峰** —— 正在播放的启动彩蛋(桌面壳里主进程还要同时喂 HTTP 视频流)必然"每 3 秒卡一下、声音一起停、恢复后跳帧"。而浏览器里直放之所以不卡: 那段视频早已缓冲完, 尖峰伤不到它。
  · **修复**: ① 改用**常驻截图助手**(`src/capturehost.js`, 与截图翻译同一条链路) —— 正常情况不再每次起 PowerShell; ② **连续失败退避**(3 次 NO-WINDOW 后实际间隔 ×10, 成功即恢复)。
  · **修复后实测**: 模拟 6 个 tick —— 前 3 次 910/538/483ms(常驻助手启动 + 判窗), **第 4 次起 0ms**(退避生效) ✓; 对比旧行为"每次都 900ms" ✓。
  · **回归护栏**: GPLUG 新增 3 条断言 —— 该源**不得**自行 spawn PowerShell 截图 / 必须走 capturehost / 必须有退避(`BACKOFF_AFTER`|`nextAllowedAt`)。
  · **撤销无证据的改动(诚实)**: 前三轮我基于被否证的假设加过四个 Electron 开关(backgroundThrottling:false / disable-background-timer-throttling / disable-backgrounding-occluded-windows / disable-renderer-backgrounding / CalculateNativeWinOcclusion), **已全部回退**, 并在代码里留一行注释说明来龙去脉。
  · 状态: **FIXED(待用户实机确认)** —— 证据链完整(成本实测 + 修复后实测), 但"卡顿消失"仍需用户重启后确认; 若用户想独立复核, 可把 OCR 区域源**停用**再放一遍(同样应不卡)。

- **第五轮(2026-09-27 深夜, 用户"要不加个检测工具一起看看吧")—— 停止猜测, 先把证据做出来**:
  · 新增**播放期性能取证工具**(src/diagperf.js + GET/POST /api/diag/perf): 启动即 arm 300 秒, 到点自动落盘 logs/perf-*.json; 五路证据同一条时轴 —— ① 主进程事件循环延迟(每秒 p50/p90/p99/max + >=80ms 尖峰, 带各进程 CPU) ② 各进程 CPU(Electron getAppMetrics) ③ 视频响应投递曲线(响应期间每 200ms 记 socket.bytesWritten, 算吞吐与"断供段") ④ 页面端 <video> 事件(带 currentTime)+ rAF 长帧 + 解码/丢帧/缓冲区 ⑤ 源 tick 计时与主进程重活打点(mark())。报告自动给归因 verdict。
  · 首轮读数直接钉死一个真问题: **事件循环 110 采样里 25 个 130~144ms 尖峰, 节拍 5.03 秒** —— 逐项拆开是 si.networkStats()(单次 1446/794ms, 阻塞 ~140ms) + si.cpuTemperature()(240ms 且本机恒为 --), 每 5 秒跑一次。
  · 修复: 硬件采集**分档**(轻量 5 秒 / 慢档 30 秒 + 4 秒共用窗口) + vrcstatus 读盘缓存。修后实测 **>=80ms 的秒数 13/65 -> 3/65**。
  · 但用户复查"**仍然卡**" -> 说明 5 秒节拍**不是**这次卡顿的主因(该修的是它自己的问题)。
- **第六轮(2026-09-27 深夜, 用户让彩蛋完整播完)—— 用一整段播放把三大类假设全部砍掉**:
  · 17 次 waiting(每次 850~1570ms), 间隔**锁死在"视频时间"约 3.4 秒**(Δct 3.32~3.53s, Δ墙钟 4.26~4.90s) -> 是内容节奏, 不是任何墙钟定时器。
  · **决定性证据**: 每次停顿 buffered.end 都远在播放头之前(23.8 / 39.6 / 55.5s), 且**第 48.5 秒起整段 59.477 秒已全部缓冲, 停顿照旧每 4.6 秒一次直到播完** -> 与网络/NAS/磁盘/主进程投递**全部无关**; 投递曲线整段只有 1 段 307ms 断供。
  · **第二条决定性证据**: dec 与 ct×30 几乎相等(没有任何解码提前量), 停顿期间 dec 仍推进(+39 帧)而 drop 跳 +35 帧 -> **帧解出来了但没被呈现**; CPU/GPU 全程 0~4%(不是算力)。
  · 同时洗清: 主进程仅 6 次尖峰(30 秒慢档), 17 次停顿只有 **1 次**与之同轴; ocrregion 6 次 ~500ms、间隔 27 秒, **与停顿完全不对轴**; 素材体检干净(720p / PTS 只有 33 与 34ms / 12 关键帧 / 1Mbps / B 帧与 edts 正常, 不需要重编码)。
  · 收敛方向: **渲染端媒体管线本身**(显卡解码/呈现链路, 或音频时钟)。本机是 **RTX 5070 Ti + AMD 核显双卡** -> 跨 GPU 解码呈现首选。
- **【结案】(2026-09-27 深夜, 用户"搞定了")**:
  · **真因(E1)**: 桌面壳里 Chromium 走**硬件视频解码**路径时, 在这台双显卡机器上"解码器出帧正常、但帧呈现跟不上" —— 表现为每隔约 3.4 秒视频时间丢约 1 秒的帧(实测 1784 帧里丢 **684 帧 / 38%**), 声音同时停顿(同一媒体时钟), 恢复后跳帧对齐。数据、主进程、磁盘/网络、素材、算力**均无关**。
  · **验证(E2, 开关前后对照, 同一实例同一文件)**:
    - 关前: 停顿 **17 次**, 丢帧 **684/1784**, 播放 59.47 秒素材耗时 **~80 秒**(1.35 倍), 视频响应 30.5 秒才读完(258KB/s);
    - 关后: env.videoSwitches.softwareVideoDecode=true、gpuStatus.video_decode=disabled_software 自证生效, 停顿 **0 次**, 丢帧 **10/1784**, 播放 **59.6 秒**(实时), 视频响应 **4.39 秒**(1791KB/s)。
  · **修复(产品化)**: desktop.softwareVideoDecode = true -> 桌面壳在 ready 之前 appendSwitch('disable-accelerated-video-decode')(720p 素材软解开销极小)。默认仍为 false(有硬解能力的机器不必牺牲), 双显卡/NAS 机器可按需打开, 已写入《使用说明》FAQ。另加 efx.videoMute(彩蛋静音播放)作为可选开关, 也是本轮二分判定的产物。
  · **教训(写给下一次的我)**: ① **前四轮都在改"主进程/窗口节流/网络盘"这些外围**, 直到把"整段播放的缓冲曲线 + 丢帧数"摆上桌才看清真因 —— 以后遇到"周期性卡顿", 第一步就该量**播放端**而不是宿主; ② 我自己那台机器的 Electron 探针给的是"软件解码", 与用户实机相反, **探针环境必须先自证**; ③ 工具要自带 env 快照(版本/开关/GPU 状态), 否则"修好了"这句话无法复核。
- **新增技术债(本轮发现, 未处理)**:
  · **M-20260927-08 【S4】** 硬件采集"慢档"(网络计数/CPU 温度)每 30 秒仍会阻塞主进程约 130ms(单次 PowerShell 0.8~1.4 秒) —— 已从"每 5 秒"降到"每 30 秒", 用户侧已无感; 彻底解决需要把它挪出主进程(常驻助手进程)。
  · **M-20260927-09 【S4】已关闭(2026-12-18 本地 OCR 退役)** ocrregion 单次 tick 仍需 ~500ms(常驻截图助手链路), 退避后约 27 秒一次; 该源与本地 OCR 已按用户决定整体移除(见 M-20261218-01 / DEV-NOTES 467), 不再需要独立 worker。

## M-20260927-10 【S3】**设置里新增"硬件加速"三档开关**(用户要求: 界面以前也遇到过同样的卡)
- 状态: **FIXED**(2026-09-27 深夜, 当场实现并实机验证)
- 来源: 用户在 M-20260927-07 结案后提出 —— "要不要在设置里加个禁用硬件加速之类的开关, 以前用户界面用起来也有这个问题"。即: 这个绕过手段不该只藏在 config.json 里; 而且"界面本身卡"将来也需要同一类逃生门。
- 设计(一条配置 / 三档 / 一个界面控件): `desktop.hardwareAcceleration` = `auto`(默认) / `decode`(仅关闭视频硬件解码) / `off`(关闭全部硬件加速 = 软件渲染); 旧键 `desktop.softwareVideoDecode` 仍认作 `decode`(老配置不失效)。控制台「高级设置 → 硬件加速」下拉框读写它, 改完提示"已保存, 重启程序后生效"(壳在 ready 之前读配置, 只能重启生效)。
- 实现: ① `electron/main.js` 在 ready 前解析档位 —— `decode` 走 `appendSwitch('disable-accelerated-video-decode')`, `off` 走 `app.disableHardwareAcceleration()`, 并把档位写进 `process.env.VRCB_HW_MODE`(让核心/诊断/取证报告都能自证); ② 新路由 `POST /api/desktop/hw-accel`(白名单校验 `auto|decode|off`, 非法回 400; 写入即 persist, 并删除旧键避免两个开关打架); ③ `GET /api/config` 的 `desktop` 段回传当前档位; ④ `/api/diagnose` 增加 `hwAccel{mode, active}`; ⑤ 控制台新增下拉 + 三语文案 6 键; ⑥ 取证报告 `env` 增加 `hwMode`。
- 验证(E1, 隔离壳实测): 用 `electron electron/main.js` + 独立 `VRCB_USER_DATA` 起一个隔离实例(端口自动回退到 19191, **不碰用户实例 19190**) —— 日志打印 `[VRCLiveBoard] 硬件加速档位: decode(仅关闭视频硬件解码)` ✓; `/api/diagnose` 回 `hwAccel={"mode":"decode","active":"decode"}` ✓ 且 `gpu.featureStatus.video_decode=disabled_software` ✓ —— **档位确实落到了 Chromium 开关上, 不是只写了个字段**。
- 验证(E2, 门禁): `backend-flow` 新增 3 条断言(`/api/config` 回传档位 / 保存 off 后回读一致 / 非法档位被拒绝)→ **145 PASS / 0 FAIL**; 隔离冒烟 15/15; 常规门禁 15 PASS; 路由清单登记新路由。
- 诚实标注: `off` 档(软件渲染)本轮**只做了代码路径, 未实机验证**(要实测需把实例切到 off 再跑一遍); `auto` / `decode` 两档已实测。
- 教训: "藏"在配置文件里的开关等于没做 —— 用户提的这条要求当场做掉比事后教人手改 config.json 强(PROCESS-02 §5 的"用户可见面"口径)。

## V-20260927-01 【1.5 版本主题】月光(Moonlight) —— 直播 / 交流 / 增强
- 状态: **PLANNED**(代号与主题已拍板; **发布时才落地**, 现在不动 version.json)
- 来源: 用户 2026-09-27 拍板 —— "业余无线电里有一门技术叫 EME(Earth-Moon-Earth), 俗称 Moonbounce, 我想把 1.5 版本更新的代号定为月光, 这个版本的主题就是围绕着直播、交流、增强的功能。先记一下, 等我们完善这些功能后发布时再改好。"
- 名字的由来(用户给的意象, 记下来免得以后只剩一个词): EME / Moonbounce 是业余无线电里把信号打到月球再反射回地球的技术 —— **路径极长、信号极弱**, 靠天线阵列、耐心与工程把它变成可用的通信链路。放到 1.5 上很贴: 把"直播间里观众的声音"和"VRChat 里的人"接起来, 距离远、信号弱, 但要做成"真的能用"。
- 主题三支柱与当前能对上的候选(发布前逐条决定取舍):
  · **直播**: B站直播互动插件(弹幕 / SC / 礼物 / 上舰 / 人气 / 房间号 —— 1.4.4 已打底)、直播场景下的资源占用与稳定(彩蛋播放、窗口被遮挡、双显卡硬解, 见 M-20260927-07 / M-20260927-10)、高价值消息的保持展示与排队策略。
  · **交流**: LiveTranslate 语音输入(research 里的 P0-A)、VR 打字页(P0-B)、截图翻译与 OCR 区域字幕源(已有)、聊天框优先级与轮播。
  · **增强**: 性能与自证(硬件加速三档 / `/api/diagnose` / `/api/diag/perf` 取证)、插件市场与权限体验、界面细节。
- **发布时必改清单**(免得漏一处; GVER 会拦一部分但不会全拦): ① `version.json`(version / codename / published / history) ② `package.json` 的 version ③ `版本说明.txt` ④ 启动横幅(读 `version.json`, 自动生效 —— 但打包后要实机看一眼) ⑤ `README.md` 与 `使用说明.txt` 里带版本号的表述 ⑥ `docs/RELEASE-ASSETS.json` 追记两条 zip 的 sha256 ⑦ 本卡状态改 FIXED 并注明实际发布日期。
- 历史代号: 1.3.1「星光 · 修补版」→ 1.4.0「集市」→ 1.4.5「拾遗」→ **1.5.0「月光」(待发布)**。
- 备注: 用户明确"等完善这些功能后发布时再改好" —— 在 1.5 功能完善前, **本卡是唯一权威记录**; 中间版本(1.4.6 等)不要顺手把代号改掉。

## M-20260928-01 【S3】翻译系统的 OCR 精度不达标(花体字 / 方块字), 用户倾向砍掉
- 状态: **FIXED(2026-12-18 用户拍板选项 a: 只砍本地 OCR, 保留视觉模型)**
- 严重度: S3(功能可用性: OCR 路线识别率差 → 用户认为早就该砍)
- 来源: 用户 2026-09-28 在否决「笔迹 OCR」候选时一并提出: 「翻译系统的 OCR 我早就想砍掉了, 精度太差, 根本识别不了花体字和方块字」。
- 现状(两条 OCR 路线, 处置要分开): ① **本地 tesseract**(截图翻译 / 区域字幕源用的那条; 精度差, 对花体/方块字尤其差); ② **视觉模型**(走 API 的那条, 精度好得多, 但也有调用成本与隐私差异)。
- 拍板结果: 2026-12-18 用户决定 **(a) 只砍本地路线, 保留视觉模型**: 主流/本地模型已有视觉能力, 方块字识别精度明显更好, 不再需要本地 OCR 当后备。落地见 M-20261218-01 / DEV-NOTES 467。
- 历史备注(2026-09-28): 当时只登记不动作(PROCESS-02: 用户没拍板前不改程序)。
