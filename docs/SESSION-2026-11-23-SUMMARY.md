# SESSION 进度总结（最后更新 2026-12-25；文件名沿用 2026-11-23）

> 下次接手先看本文件，再读 `docs/DEV-NOTES.md` 的 **449–477** 与 `docs/FEATURES/F-20261123-01-虚拟混音台.md`、`docs/FEATURES/F-20261219-01-好友欢迎多人连进.md`。
> 当前代码基线：`14ecb7e`（464 混音台收口、465 桌面版启动修复、466 卡顿修复、467 本地 OCR 退役、468 LM Studio 本地视觉模型指引、469 OSCQuery 检测与好友欢迎日志级别修复、470 好友欢迎 1.4.0 多人连进、471 混音台/公告板界面优化、472 全量性能体检、473 LiveTranslate v1.0.2 适配、474 语音字幕显示增强、475 快节奏自适应纯译文/合并+最近字幕回看、476 性能与缺陷复查；**477 v1.4.9 发布准备/打包审计；478 LiveTranslate 本机升级安装；479 1.5 AGC 登月源码背景；480 月光月面反射背景重构；481 取消悬停/代码对比度增强/环境检测去重；482 混音台同步 CUE 单路播放/停止+CABLE 环境检查；483 真实曲库实测+旧 cue-status 归属过滤**；之后提交以 `git log` / `git status` 为准）。
> **v1.4.9「同频」已发布（2026-12-25 15:42 +08，GitHub Release id `497069739`，latest/非预发布）**：三个资产的 GitHub digest 与本地一致，发布地址 https://github.com/dkxfox/VRCLiveBoard/releases/tag/v1.4.9 ；混音台与 11-23 起的开发内容进入正式发行包；本地产物位于 `dist\公开版\`，校验值追记在 `docs/RELEASE-ASSETS.json`。1.5.0「月光」仍是后续 PLANNED 主题卡。
> 本机（2026-12-25 主力机 ROG_STRIX）：系统 Node v24.19.0 + npm 11.17.0 可用；VB-CABLE 已安装，`mixer-core-smoke` 26 PASS / 0 FAIL。2026-12-17 笔记本无 Node/VB-CABLE 的记录仅作历史。

## 0. 当前状态

- 主控制台已有 **“混音台”Tab**，页面 `src/web/public/mixer-page.js`。
- 主程序持有引擎：`src/audio/mixer/engine/` + `src/audio/mixer-manager.js`；引擎版本 0.8.0。
- 主 API：`/api/mixer/*` **18 条**（与 ROUTES-BASELINE 一致；`docs/API-MIXER.md` 2026-12-17 已补齐 pick-file）。
- Cue 与 Live 已同回调（Live 运行时）；旧 `plugins/virtual-mixer` 已退役归档，主页面/API 不再依赖。旧配置残留由启动迁移自动清理。
- 运镜已从混音台拆出（2026-11-30）：混音台 Cue 只发 `startedAt/leadMs/cameraSync` 信号；独立 camera-path 0.5.0 消费，仍是近似同步。
- 本地 OCR 已退役（2026-12-18）：`plugins/ocrregion.js`、`tesseract.js`/模型依赖、`ocrtranslate` 的本地 OCR 回退已删除；截图翻译只走多模态视觉模型（未配置视觉接口直接报错）；旧 `sources.ocrregion`/`ocrtl.mode`/ocrregion 插件记录由启动迁移清理；三语 UI/使用说明/依赖清单同步（见 DEV-NOTES 467）。
- 本地视觉模型指引（2026-12-18，可选）：翻译系统页新增「本地视觉模型（可选）」指引盒 + LM Studio 一键地址/读本机模型/测试视觉连接；本机实验装好 LM Studio 0.4.31 + Qwen3-VL-4B-Instruct（`qwen/qwen3-vl-4b`，3.33GB），实测可用但 6GB 显存很紧、首张慢、4B 偶有误译；本地回环截图自动限长边 1024；当前用户 `config.json` 已切换到 `http://127.0.0.1:1234/v1` / `qwen/qwen3-vl-4b` 供体验（原 DeepSeek 地址随时可改回），详见 DEV-NOTES 468 / docs/LOCAL-VISION.md。
- VRChat OSC 状态/好友欢迎（2026-12-19）：VRChat 的 Logging=Errors Only 使 output_log 只有 Error 行；旧实现读日志里的 OSC 行与 OnPlayerJoined 全部失效。已把 `vrcstatus.js` 改为用 VRChat PID→TCP 端口→OSCQuery `/HOST_INFO` 异步探测（本机 13609/OSC 9000），`/api/status` 现为 `vrcOn=true, oscEnabled=true`；并加日志级别警告（`logFull:false` 时提示把 VRChat Settings→Debug→Logging 改 Full）。注册表 LOGGING_ENABLED 0→1 后 VRChat 于 **21:04:45 热切 Full**、21:07 `logFull:true`，21:08:54/21:09:23 初阳大大/伊雪凌纱Mkw 进房已实机触发两轮欢迎。**更正**：名单/设置 UI 是 `app.js` `__plgset_friend_welcome` 自定义表格，可用（旧式 panel 不用）；此前“名单编辑不可用”是误判。详见 DEV-NOTES 469 / ISSUES M-20261219-01/02。
- 好友欢迎 v1.4.0（2026-12-19 晚）：多人连进升级——匹配好友全部排队（不再 busy 丢弃），相邻进房间隔≤窗口即进入连进加速（每片秒数/轮播次数/好友间停顿可调，自适应切换）；`burstMode` 可选 `queue`（全部排队）或 `cutoff`（同批≥2 人从本批第一位进房起截止、到点不发新句并清队）；单人保持原节奏。插件卡「设置」自定义表格新增「多人连进设置」（`getBurstConfig/saveBurstConfig`）；`manifest.json` 升 1.4.0，`plugin-behavior` 假时钟扩到 99/0。23:15 重启：1.4.0 因目录哈希变化授权失效(预期) → 已 `/api/plugins/approve` + `/enable`，approved/enabled=true；默认连进配置已保存；`getRows` 11 人、`getWelcomeStatus` 空闲。**更正**：名单/设置 UI 实际是 `app.js` 的 `__plgset_friend_welcome` 自定义表格，可用；旧式 panel 不支持不影响（此前 469 说“名单编辑不可用”有误，已改文档）。详见 DEV-NOTES 470 / ISSUES M-20261219-03。
- 界面小优化（2026-12-19 晚）：混音台工具栏按「布局/预设/操作」分组、「监听输出」独立一行加宽（不截断）、Cue 增加分区标题+说明、更多设置移到底部、按钮 title/关键文案修正（虚拟跳线输出动态、定时/提前量、-∞）；公告板 `#bdText` 输入即时同步 `#bdPrev`/列表摘要/摘要页/宽度上限（`width:auto + maxWidth:n ch`），不自动保存；去掉未实现的“拖动”提示。三语 937→948；GBOOT 加断言；真实浏览器 926/1256 截图复核；门禁 15/0、冒烟 15/0。详见 DEV-NOTES 471。
- 全量性能体检（2026-12-20，详见 DEV-NOTES 472 / ISSUES M-20261220-01）：真机空转（VRChat 关、4 源全关、camera-path+friend-welcome 启用、动效开）**主 10.9%+GPU 20.9%+渲染 22.9%≈55% 单核 → 主 0.5%+渲染 0.9%+GPU 1.7%+utility 0.2%=3.3%**；主因软件渲染下星空 300 粒子 rAF + `.breathe` CSS 动画，另修 camera-path 1Hz 全读日志+探测、ports/check 多重 tasklist/netstat、vrcstatus 整读 2.78MB 日志、media 禁用仍常驻 Python、同步 Python 探测、启动拼音 9–13s 同步 parse、插件双扫+三口径 hash、diagperf 常驻采样、特殊视频 interval 泄漏、mixer/status/mocap/video/startup-test 等。启动「启动中→就绪」10–14s→1–2s；ports fresh 630–940ms→76–178ms；media 0/1/0 无残留；拼音改首次使用才 warmup（1.8s/本次热，使用前不占 68MB）；GBOOT/plugin-behavior/backend-flow 增性能回归断言。
- LiveTranslate v1.0.2 适配（2026-12-22，详见 DEV-NOTES 473 / ISSUES M-20261222-01 / `docs/LIVETRANSLATE.md`）：新版（v1.0.0+）数据搬到 `<根>/data`，字幕记录默认改按天 `livetrans_YYYY-MM-DD.txt`（默认 both 块）→ 旧代码状态/字幕源/听写三处同时失效。已下载并校验 Portable.zip（SHA-256 与 GitHub digest 一致，解压到 `Downloads\LiveTranslate-stable-Portable`，release-id 1.0.2，离屏启动确认 data 布局）；新增 `src/livetranslate-compat.js` 统一兼容新旧目录/设置/文件/解析；状态、字幕源、听写接入；配置路径失效自动发现 `%LocalAppData%\LiveTranslate` 与 Downloads 便携包；下载按钮改 GitHub Releases；文档/使用说明同步。
- 语音字幕显示增强（2026-12-22，详见 DEV-NOTES 474 / ISSUES M-20261222-02 / `docs/LIVETRANSLATE.md` §3）：翻译系统 → 语音字幕新增「显示原文」「开头显示原文语种」开关（默认关，`/api/sources` 即时生效+持久化）；格式 `[英语] 原文\n→ 译文`（仅语种 `[英语] 译文`；无译文原文保留），语种优先只读 LiveTranslate `transcripts.db` 的每条 `lang`（en/yue/zh→英语/粤语…），否则脚本+`asr_language` 兜底；字幕源重写为增量读取+队列：每条只显示一次、按字数停留 1.5–6.5s、积压加速、长内容按句读/空白分条（≤144 字/9 行，不丢字不截断）；Composer 增 `onSent` 回执，高优先级抢占不跳条；连续相同文本不卡队列；切换选项当前条立即重排。
- 快节奏对话上下文丢失修复（2026-12-22 晚，DEV-NOTES 475 / ISSUES M-20261222-03 / `docs/LIVETRANSLATE.md` §3.1–3.3）：诊断出 TXT/DB 条数一致、队列最终全发，非丢条而是开原文+语种时吞吐不够（改前快段滞后中位 14s/p90 22s/max 26s）。新增「快节奏自动切译文」(`fastMode` 默认开)：队列≥3 或 6s 内≥4 条新到 → 暂时只发译文、连续多条(≤5)合并进一个 ≤144 字/9 行聊天框、长条仍分条、无译文原文兜底、已展示完整条不补发副本，慢下来约 6s 后恢复原文+语种；新增「最近字幕回看（缓冲）」面板 + `/api/ocrtl-lt?recent=20`（只读 TXT 尾部+DB 语种，显示最近 20 条时间/语种/译文/原文，不抓 LT 窗口、未加路由）。
- 474/475 性能与缺陷复查（2026-12-22 晚，DEV-NOTES 476 / ISSUES M-20261222-04）：修快节奏在 `showOriginal=false` 时误把未翻译原文兜底进译文批次（现在仅开启原文时兜底）；`readLanguageMap` 由每次 WAL 变化重查 600 行/重建 1200 键(5.7–10ms)改为按 `id>lastId` 增量并入(1.23ms/新行)，首载/DB 变小/`max(id)<lastId`(清空历史 id 回退)才全量、锁库保留旧映射；`recentTranscriptEntries` 加 8-key 缓存(文件 size/mtime+DB/WAL sig+limit+lang)+64KB→256KB 尾读回落→未变化命中 5.83→0.91ms、回看接口热 7–10→3.0–3.6ms；`displayOpts` 仅 showLang 时读 asr hint；无新增轮询。160 组随机模糊+增量/全量映射对比(1771 键 0 失配)通过。
- v1.4.9「同频」封版（2026-12-25，DEV-NOTES 477 / ISSUES M-20261225-01、02）：当前主力机 VB-CABLE 完整 core smoke **26 PASS / 0 FAIL**；`ws` overrides 8.23.4 / `semver` 7.8.6，npm audit 0 漏洞；修复 `make-market.js` 用 tar 写中文文件名丢 UTF-8 标志、`make-dist` 插件备份未排 camera-path/文档白名单写死、`listTranscriptFiles` 显式目录为空回落自动发现污染听写；重建官方市场 5 包（含 friend-welcome 1.4.0）与插件更新包；刷新安全基线；版本号/说明/历史/README/使用说明同步。**release-audit 最终 AUDIT PASS**（`审计报告-AUDIT-20261225-152304.txt`）：自测 12/12、常规门禁 15/0、隔离冒烟 12/0、Lite/Desktop 解包验收各 15/0（backend 208/0 与 206/0/2；plugin-behavior 165/0；capture-host 26/0/1）、市场 5 包与插件 3 包审计 PASS。产物 Desktop 225.44MB / Lite 9.13MB，SHA256 已在 `docs/RELEASE-ASSETS.json` 与 `dist\公开版\SHA256SUMS-v1.4.9.txt` 追记。
- **1.5 背景动效（2026-12-25 晚，main 未发布，DEV-NOTES 479→480 / `F-20261225-01-AGC源码背景.md`）**：先按用户“把登月计算机程序下载下来，1.5 动效就用这个做背景”归档 Apollo 11 `Luminary099`/`Comanche055`（Virtual AGC + MIT Museum 转写，commit `d2474c7`，Public Domain Mark 1.0；`docs/AGC-APOLLO-11/`，175 `.agc` 不随包），生成 17 段/302 行真实源码到约 22.5KB `agc-bg-data.js`。用户再发手绘图：主题“月光”来自**无线电月面反射(EME)**——源码滚动成超级月亮，下方两根天线对着月亮，虚拟反射路径较高亮，鼠标悬停路径显示平时隐藏的那一小段源码；用户给出 `FullMoon2010.jpg`。**480 已把 `fx.js` 改为**：月照亮度 alpha 遮罩（`agc-moon-mask.png` 512×512/196KB，源自 CC BY-SA 3.0 Gregory H. Revera 月照，画布右下署名、原图只存 docs）裁出的代码月亮（R=min25%W,36%H，1920 时 CSS 直径~778px）+ 源码填充碟形天线/塔架（左右 `EME 01 LUMINARY 099`/`EME 02 COMANCHE 055`）+ 金色 V 路径/流动虚线/信号点/反射点 + 鼠标悬停左/右腿显示 LM/CM 的 `S-BAND ANTENNA R05` 隐藏原文。Edge CDP 实测 11/11（悬停/离开/toggle/blur/focus/reduced-motion）+ 主题切换成功；1920×1080 --disable-gpu 20s：开4.16% vs 关1.00%单核（Edge 进程组，含优化到2.33ms/tick）。**待用户视觉确认；未改 1.4.9 release/未上传。**

- **1.5 背景第三轮（2026-12-26，DEV-NOTES 481 / `F-20261225-01-AGC源码背景.md`）**：按用户反馈「不需要鼠标悬停显示源码，增强代码月亮文字对比度，更能看出来是由代码显示的明暗组成的月亮而不是简单遮罩，并处理环境检测重复」：
  - 背景：删除 `fx.js` 全部 hover 逻辑/`?fx=` 指针模拟/15fps 加速，删除 `index.html` 的 `#emeCode` CSS+tooltip；`build-agc-bg.js` 去掉 hidden，`agc-bg-data.js` 回到 21,458 bytes（17段302行不变）。月面去掉 15% 照片 wash，`agc-moon-mask.png` 改强对比亮度曲线（0.05+0.95×t^1.15，213,934 bytes），源码 600/9.4px、月面主色 mix(ink,mono,.14)，月面只由源代码字的亮暗组成；字体/路径/天线/月缘/署名保留。新截图 `agc-bg-blue-1920.png`、`agc-bg-blue-1440.png`、`agc-bg-amber-1920.png`、`agc-bg-scene-1920.png`；旧 hover 截图已删。
  - 环境检测：`renderEnv` 在 await 前清表导致启动时 app.js 与 app-security 两次调用各插3行→6行；`app.js` 加 `_envRenderSeq` 仅最新响应 await 后清表回填，旧响应丢弃；`frontend-boot` 加静态断言；`ISSUES.md` M-20261226-01 FIXED，截图 `env-diagnostics-1920.png`。
  - 验证：Edge CDP 13/13 true（无 `#emeCode`、无 hover 字段、鼠标无 tooltip；toggle/blur/focus/reduced-motion/主题正常；env 初始及并发后均3行/3唯一）；最终性能 1920 --disable-gpu 20s：开4.32% vs 关0.93%单核，drawMs 1.93ms/tick。**仍为 BUILD，待用户看效果确认；1.4.9 未改/未上传。**

- **混音台同步 CUE 单路播放/停止 + 性能 + CABLE 环境检查（2026-12-26，DEV-NOTES 482 / `F-20261226-01-混音台CUE单路与CABLE检测.md`）**：用户要求「把混音台的两个同步 CUE 增加单独的播放和停止，并优化一下性能，减少播放时的卡顿。这片区域的视觉风格和上面区域统一。CABLE 检查功能添加到环境检测里。」
  - UI：每张 Cue 卡新增「播放 A/停止 A」「播放 B/停止 B」(`data-cue-play/stop`) + 右上“待播放/播放中/已停止/已结束”状态徽标；沿用上区 `.mxpBtn` 样式；底部仍是同步起播/停止/清空。
  - API/引擎：`/api/mixer/cue/{play-slot,stop-slot}`、files `slot`、status `slots`+`tracks[].playing/started`；活会话只对目标路 `trackOn/trackRev` 单路重载重播而不停另一路；停一路进度冻结/另一路继续；无会话/改路径则新组只启目标 slot。C# CueEngine/LiveEngine 双路径改造并重编；CueEngine 复用 byte[]、Dispose 旧 provider、全停后退出；LiveEngine CueHost mtime 缓存去重复文件读取。
  - 卡顿根因：前端 `pollCue` 没有 single-flight/clearTimeout 旧链，button `.then(pollCue)` 叠加长期 timer；旧版 idle 2.2s 3次 → 连点3次后2.4s **11次** status 请求；修后2.2s 3次（baseline 2，仅单次刷新）。DOM 进度/状态加缓存只在变化时写。
  - CABLE：`MixerManager.cableStatus`、`GET /api/env/cable`、`/api/env.cable`；环境表新增 `VB-CABLE 虚拟跳线` 行+「检查 CABLE」按钮，实测本机 ready=true（CABLE Input/CABLE Output 两个端点名）。
  - 验证：真浏览器 UI **10/10**；`mixer-cue-slots-smoke` **17/0**；`mixer-core-smoke` **26/0**；加 GBOOT/smoke 断言。**仍 BUILD，待用户实机听感确认；未升版本/未打包/未上传。**

- **真实曲库实测（2026-12-26，DEV-NOTES 483 / ISSUES M-20261226-03）**：用户提供 `Z:\曲库`（1061 文件/71.86 GiB，813 FLAC +180 MP3 +57 WAV 等，只读）用于自测。用真实 `下村陽子 - Fantastica!.flac`(23.45s/192k/24bit)、MP3 `Anthesteria - Metro 2033 Main Theme.mp3`(59.22s)、WAV《其实雨也没多大》(130.22s) 在 fallback CueEngine 与 live CueHost 双路径走单路/同步控制：**15 PASS/0 FAIL**；真实电平>0.0005；hi-res FLAC 单播约1.02x实时（status截断23s）；FLAC 子进程 CPU 0.094s/4.7s≈2.0%单核；B MP3 加入 A 不停→停A冻结B前进→重播A归零B不重置→WAV 可播。首次发现新会话首轮 `cueStatus()` 还会读到上一轮 `cue-status.json`：`MixerManager.cueStatus()` 加 `startedAt>=cueInfo.startedAt` 归属过滤，`LiveEngine.WriteStatus` 增 startedAt；修复后 15/15。人耳主观确认仍待用户。


## 1. 已完成功能

### 主混音台
- 系统 / 麦克风 / 自定义 1..6 / 主输出；动态卡片，支持“添加通道”和“删除通道”（至少保留 1 个，最多 6 个自定义）。A 横向通道条 + B-VU 两布局。
- B-VU 按 TEAC 实机参考：`-20/-10/-7/-5/-3/0/+3`、0~+3 红区、PEAK、约 4:3。
- 设备选择、增益、M/S、通道“跳线”开关、通道监听、主输出增益/M 静音。
- 独立监听输出选择；监听不受送线影响；主输出监听包含 Cue。
- 麦克风降噪 off/light/standard/strong（managed 高通/门限）+ 降噪前预增益 + 独立压缩开关。
- 预设 music / radio / sing（`src/audio/mixer/presets.json`，覆盖闪避、降噪、预增益、压缩默认值）。
- CABLE 检测提示与安装引导；A/B 布局默认 B 并持久化；页面隐藏时轮询降频；A/B 电平表统一 -20~+3dB，>0dB 过载提示与预削波峰值。
- **0 值修复（2026-12-17）**：系统/音乐/麦克风/Cue 音量与 Cue lead 的 0 不再被 `|| 默认值` 改写；界面保存与回填保持 0。

### Cue
- 双文件同步、`lead/at`、`loop/actions`、麦克风回避、FLAC、峰值电平、每行进度。
- Cue 监听（复用页面监听输出）、播放中实时音量（`cue-control.json` / `live-cue-control.txt`）。
- 每行独立 `-60~+12dB` 增益（-60=静音）+ 循环 + 原生文件选择器（Electron；纯 Node 回 501）。
- CueEngine 已修复 Windows Sleep 粒度导致的变速：缓冲反馈供样 220ms。
- 非循环 Cue 每行进度不再回绕：仅 loop 取模，非 loop 夹到 0..1，播完 Done 时归 1；CueEngine 回退的 loop 跨圈 extra 帧计数也已修正（2026-12-17 修复，见 DEV-NOTES 464）。
- 运镜同步仅发 cameraSync 信号；camera-path 独立消费并播放（需在插件页启用并选择同步预设）。

### 主程序 / 后端 / 收口
- 主引擎由主进程启动/停止/释放；control 文件热更新 M/S/监听/降噪/送线/主输出/增益。
- 主页面走主 API，不要求 virtual-mixer 插件启用/授权。
- 实时监听第二路 WasapiOut；Cue 可同时走 CABLE + 监听。
- 2026-12-17 收口：旧 virtual-mixer 配置迁移、`config.default.json` 补齐 mixer 默认段、上述 0 值/进度修复（详见 DEV-NOTES 464）。听写为实验功能，按用户指示本轮绕过；G4 不在收口条件内。

## 2. 验证与证据（2026-12-17 本机实跑）

- 2026-12-17 笔记本（无 VB-CABLE，DSH 自带 Node v24.22.3）：`node scripts/tests/mixer-core-smoke.js` → 19 PASS / 0 FAIL / 2 SKIP（历史记录）。
  - 2 SKIP = `live multi-custom` 与 `cue fallback`：本机没有 VB-CABLE 的 `CABLE Input`，两段设备相关用例未执行；**真实多通道/Cue 监听/duck 链路仍需在带 CABLE 的机器补跑**。原 12-01 的 **23 PASS** 属旧脚本+原设备记录，不是本轮本机结果；本轮新增 3 条 0 值回归断言。
  - 已通过的部分包括引擎版本 0.8.0、离线麦克风处理、customs/control、Cue at 拒绝、旧插件归档、0 增益/lead 保持。
- `run-gates.ps1 -AllowDirty`（按用户指示绕过实验听写 G4，不跑 `-Smoke`）→ **15 PASS / 0 FAIL**；GCONF **0 FAIL / 0 WARN**。G4 听写不属于本轮收口；听写状态串扰的附带修复仅作记录，不再投入。
- 非循环 Cue 进度修复另用本机可用设备（VoiceMeeter Input + Steam Streaming Microphone）做了临时实跑：live 与 fallback 的 1 秒非循环 WAV 结束时 `done=true, progress=1`（不写入仓库）。
- 桌面版启动（20:27）：修复 Electron 本地缓存残缺后已成功启动——窗口 `VRCLiveBoard 控制台`、19190/19191 监听、`/api/health` 200；启动日志有退役插件配置迁移 1 条 INFO。缓存/启动器修复见 DEV-NOTES 465（提交 `ca69623`）。
- 卡顿排查（20:41–22:28，详见 DEV-NOTES 466）：修复前 perf 报告事件循环 p90 2.18s / p99 7.0s / 67 次尖峰；根因是①`refreshVars` 不看开关每 5s 采硬件（`si.networkStats` 19.5s、阻塞 8.7s，且无 in-flight 合并）；②OCR 区域源在无目标窗口时被反复重试/叠加（截图助手冷启动 19.5s vs 8s 超时）；③诊断发现 `resolvePython` 同步 21s、Z: 冷加载极慢。已修：硬件懒加载+os 内存+异步`netstat -e`+in-flight、按需刷新、composer 源级 `_busy`、diagperf 可重新 arm、`resolvePython` 结果缓存、electron 慢启动后反复重载控制台直到成功；本机关闭 OCR 区域源。最终重启（22:22–22:28）：控制台自动加载成功，`/api/status` 30s 探针 60/60 正常（p50 1ms / p99 45ms / max 45ms），完整 300s perf p50 19ms / p90 22ms / p99 145ms / max 503ms（3 次尖峰：启动 503ms + 两次约 146ms），`slowOps={}`、无 hardware/OCR tick，`/api/env` 147ms，media 助手正常拉起；重启仍受 Z: 依赖冷加载慢影响。
- 本地 OCR 退役（2026-12-18，详见 DEV-NOTES 467）：删除 `plugins/ocrregion.js` 与 tesseract 依赖/回退，截图翻译只走视觉模型；`ocrtranslate.js` 未配视觉接口直接报错；`configio` 启动迁移清理旧 `sources.ocrregion`/`ocrtl.mode`/插件记录；UI 移除"识别方式"下拉与 OCR 相关文案，三语 909→901 键；`THIRD-PARTY`/`SECURITY-BASELINE`/`make-dist` 同步。验证：常规门禁 15 PASS/0 FAIL；隔离冒烟 SMOKE 15/0、backend-flow 197/0/1、plugin-behavior 67/0、capture-host 26/0/1；17:35 真实重启迁移 INFO 写回 config，窗口正常、sources 无 ocrregion、ocrtl 无 mode；依赖清单与基线一致。
- 本地视觉模型指引（2026-12-18，详见 DEV-NOTES 468 / `docs/LOCAL-VISION.md`）：本机 LM Studio 0.4.31+1 + `qwen/qwen3-vl-4b`（Instruct Q4_K_M，3.33GB）实跑；新增 `/api/ocrtl-vision/models`、`/api/ocrtl-vision/test` 与三语指引/按钮；本地回环截图自动 `maxdim=1024, scale=1`（实测 1024×576，2.5s）；640×200 合成图连接测试空闲后首张 48.6s、重测 6.6s；真实截图 1920 全图会 >100s 超时、960 全图预热后 ~9s、中心裁剪 1024×384 ~6.6–7.6s；智能档空结果正确；4B 精度可用但非云端等价。
- VRChat OSC 误判/好友欢迎（2026-12-19，详见 DEV-NOTES 469 / ISSUES M-20261219-01/02）：实测现场 `LOGGING_ENABLED=0`、log 无 `[Behaviour]`/`OSC`/`OnPlayerJoined`；OSCQuery `/HOST_INFO` 在 TCP 13609 返回 OSC_PORT 9000；改 `vrcstatus` 异步探测后首次 400ms、缓存 0ms，21:00 重启新版 `/api/status` 为 `vrcOn=true, oscEnabled=true, oscPort=9000, oscqueryPort=13609, source=oscquery, logFull=false`；门禁 15/0、冒烟 15/0、`backend-flow` 200/0/1、`plugin-behavior` 77/0（+10）、`capture-host` 27/0、`frontend-boot` 通过；模拟 Full 日志可产 Alice 快照 + Bob 真实进房事件。**21:04:45 VRChat 已热切 Full**（`Logging Enabled set to: Full`、`OSC enabled: True`），21:07 `logFull:true`；21:08:53 初阳大大进房 → 21:08:54 实机触发两轮欢迎；21:09:22 伊雪凌纱Mkw 进房 → 21:09:23 实机触发两轮欢迎并恢复轮播。21:09:47 重启新版，`/api/status` 仍 `vrcOn=true, oscEnabled=true, logFull:true`。
- 好友欢迎 v1.4.0（2026-12-19，详见 DEV-NOTES 470 / 功能卡 F-20261219-01 / ISSUES M-20261219-03）：`plugin-behavior` 99/0（+22 假时钟断言：单人旧节奏、三人连进 queue 6 句 @0/6/10/13/17/20s、窗口外不加速仍排队、cutoff 12s 只发 3 句、异常复位、设置夹取）；`i18n-check` 937、`frontend-boot`/`html-inline-check`/`plugin-check` 通过；`smoke` 15/0（plugin-behavior 99/0、backend-flow 200/0/1、capture-host 26/0/1，VRChat 未运行窗口用例 SKIP）；23:15 重启后重新授权+启用 friend-welcome 1.4.0 成功、默认配置（queue/8s/3s/1 轮/1s/20s）已落盘、getRows 仍 11 人；Edge headless 真实 UI 验证：11 行名单+连进表单正常、默认读回 8/queue/3/1/1/20、改 7/cutoff/4/2/0/15 保存成功（API 7000/4000/2/0/cutoff/15000）并恢复默认。VRChat 23:03 已退出，待下次开游戏观察真实多人进房。
- 界面小优化（2026-12-19，详见 DEV-NOTES 471）：混音台分组/监听行/ Cue 分区/高级设置移到底/文案与 title；公告板预览随编辑同步（不自动保存）。`i18n-check` 948、`frontend-boot`（含公告板同步+混音台结构断言）、`html-inline-check`/`ui-wiring` 通过；Edge headless 926/1256px 截图复核无横向溢出；`gates` 15/0；`smoke` 15/0（backend 200/0/1、plugin-behavior 99/0、capture-host 26/0/1）。
- 全量性能体检（2026-12-20，详见 DEV-NOTES 472）：最终重启后 60s 空转 3.3% 单核（基线 54.8%），第二 60s 句柄稳定（主 1186→1184、渲染 364→364）；启动 1–2s；ports fresh 76–178ms/cached 1ms；mocap 85→3ms；media 启用→1 个 smtc/禁用→0 个、快速 on/off 无残留；拼音首次 782ms 返回、后台 1.8s 就绪后 25ms、启动不再预热；`gates` 15/0；`smoke` 15/0（backend-flow 203/0/1、plugin-behavior 102/0、capture-host 26/0/1，VRChat 窗口 SKIP）。
- LiveTranslate v1.0.2（2026-12-22，详见 DEV-NOTES 473）：上游 `transcript_writer.py` 实产 5 组样例验证解析；`plugin-behavior` 115/0（+13）；真实 app 临时合成新版 data+TXT：启动日志自动识别 `...\data\transcripts\livetrans_2026-12-22.txt`，`/api/ocrtl-lt`→`layout:v1, version:1.0.2, model:deepseek-flash`，字幕源 `lastText=第二条译文\n最新一条译文`；测试后已删合成 data、源恢复关闭，`found:false`。门禁/冒烟结果见本次收尾。
- 语音字幕显示增强（2026-12-22，详见 DEV-NOTES 474）：`plugin-behavior` 140/0（原文/语种/DB yue/分条无缺字/停留/onSent/Composer 突发 7 片/切换/相同文本）；`backend-flow` 205/0/1（+2 显示选项 API）；真实 app 隔离目录 4 条 356 字 → 21.2s 内 7 条全发（英文短句→未翻译中文→长原文 3 片+译文→尾句），每片 ≤144 字/≤9 行、无截断/无重复；恢复 config 后真实语音逐条约 2s 上屏。门禁/冒烟见收尾。
- 快节奏自适应 + 回看（2026-12-22 晚，详见 DEV-NOTES 475）：`plugin-behavior` 158/0（+18）、`backend-flow` 206/0/1（+fastMode/历史接口断言）、`smoke` 15/0、`gates` 15/0；真实直播快节奏段 18/18 条送达、滞后中位 2s / p75 3s / p90 5s / max 7s（改前中位 14 / p90 22 / max 26），7 个合并纯译文框（2–4 行）；`/api/ocrtl-lt?recent=5` 实测返回最新条目。
- 性能/缺陷复查（2026-12-22 晚，详见 DEV-NOTES 476）：`plugin-behavior` 164/0（+6：缓存命中/失效+fr 增量/增量映射/清空历史 id 回退重载/showOriginal=false 兜底跳过/队列清空）；实测回看缓存命中 0.91ms(改前 5.83ms)、WAL 单行追加映射 1.23ms(全量 5.67ms)、回看接口热 3.0–3.6ms(改前 7–10ms)、plugin 空闲 getText 0.76ms 无回归；160 组随机模糊全部符合预期；真实 app 重启后端点正常。gates/smoke 见收尾。
- 前一轮（原主力机，2026-11-28/12-01）实测：CABLE 往返约 100–126ms；192kHz/24bit、598MB FLAC 单/双 Cue 1.00–1.01x；并发/单核 BelowNormal 模拟 0.98–1.01x；Cue 运行中音量 1→0.2 时 status level 0.29999→0.05999、PID 不变（DEV-NOTES 430/431/449/460）。
- 详细记录：DEV-NOTES **449–464**。

## 3. 已知限制 / 风险

- v1.4.9「同频」已完成本地打包 / release-audit / 市场包重建（详见 DEV-NOTES 477 与根目录本次审计报告）；GitHub Release v1.4.9（id `497069739`，latest/非预发布）已发布，3 资产均 uploaded 且 digest 与本地一致。旧 `dist/公开版` 的 1.4.8 包已在 make-dist 开跑时清理，仅保留本版产物。
- 端到端 <100ms 未正式达标；CABLE 往返约 100–126ms，VRChat 内端到端未重新验收。
- 2026-12-25 主力机已用 VB-CABLE 跑完 `mixer-core-smoke`：**26 PASS / 0 FAIL**（含 live multi-custom 与 cue fallback）；VRChat 内端到端 <100ms 与预设/duck/Cue 听感仍待用户实机确认。
- 本机 `config.json` 迁移后的 mixer 设备仍是主力机名称（`CABLE Input`、`Front Mic (Realtek USB Audio)`、`Realtek USB Audio`），本机设备列表里没有这些；实机混音前需在混音台界面重选本机设备（可用 VoiceMeeter VAIO，或先安装 VB-CABLE）。
- 性能：`resolvePython` 已缓存，但首次探测仍同步（热后数秒/冷时约 21s；`.pydist` 在 Z:，import winsdk 18.8s）；`/api/health` 的 portCheck 偏重，存活探针用 `/api/status`。本地 OCR/OCR 区域源已整体移除，不再有"保持关闭"的开关；从 Z: 冷加载 Node 模块极慢（systeminformation 28–68s、osc 91s、输入法 104s），长期实机建议把工作副本或 `node_modules`/`.pydist` 复制到本地盘。既有前端 `applyLang` bdVar 静默报错不影响界面。
- 本地视觉模型：LM Studio 0.4.31 + Qwen3-VL-4B-Instruct 加载后实测占约 3.5GB 显存（6GB 卡只余 ~0.1GB，本机还有 MuMu/QQ 等占显存；要先关其它占显存程序），TTL 10 分钟自动卸载；首次/空闲后首张可能 20–50 秒（本机首次连接测试 48.6 秒），预热后约 5–15 秒；4B 输出偶有误译，不能当云端等级替代；当前为可选指引与实验配置，不随包分发模型/安装器，不自动安装。
- VRChat 日志级别：好友欢迎强依赖 `Settings → Debug → Logging = Full`；仅错误日志下 OSC 检测已由 OSCQuery 解决，但玩家进房事件没有替代来源。本机注册表 LOGGING_ENABLED 0→1 已于 21:04:45 被 VRChat 热应用，当前日志含 Debug/Info 与 `OnPlayerJoined`；若后续游戏更新把设置重置，需在游戏内改回 Full。**更正**：好友欢迎的名单编辑走 `app.js` 自定义 `__plgset_friend_welcome` 设置表格（插件卡「设置」），可用；旧式 panel 不支持不影响设置（此前误称"名单编辑不可用"有误）。
- 麦克风降噪是 managed 高通+门限+独立可选压缩，不是谱降噪；RNNoise 原生 DLL 未引入。
- 预设增益/降噪与 Cue 麦克风回避仍待用户听感/实机确认（功能卡仍为 BUILD）。
- 听写（G4）为实验功能，按用户 2026-12-17 指示不作为现阶段开发/验收重点；混音台验收不包含 G4。
- 运镜与 Cue 仍是近似同步，不是采样级锁定；独立 camera-path 0.5.0 是实验插件，不在当前发布包。
- 文件选择器只在桌面 Electron 可用；Lite/Node 环境仍可手输路径。
- 性能体检残余（2026-12-20）：VRChat 未运行，OSCQuery 在线联动与日志持续增长只做了 mock/临时日志单测；拼音首次使用仍会同步 parse 整句引擎（本次热 1.8s，冷盘历史 9–13s，+~78MB）；未启用的 weather/bilibili/netease 与 scheduled-board showSequence 取消、`/api/special/upload` 整包内存缓冲仅审计未改；混音台引擎 30Hz 写串口/文件与 UI 20Hz 未实机听感验证。
- LiveTranslate v1.0.2 残余（2026-12-22）：未替用户走新版首次向导/下载模型/真实语音端到端；只读 TXT（默认开启；仅 SRT/CSV 不支持）；仅译文模式听写不可用；自定义安装根需把 `ocrtl.liveTranslateDir` 指到含 data 的根；已下载便携包未安装、未写假配置（本机 config 路径已指向它）。
- 语音字幕显示增强残余（2026-12-22）：语种优先依赖 `transcripts.db` 每条 `lang`（旧版/锁库退回脚本+`asr_language`，拉丁语系外建议固定识别语言）；长条按句读切可能断在引号前；停用 >30s 不补播；自动节奏无 UI 秒数项（高级 config `minHoldMs/maxHoldMs/softChars`）；`lines` 仅作启动回看条数。
- 快节奏/回看残余（2026-12-22 晚）：快节奏会主动隐藏原文（可取消勾选）；极端语速仍可能短暂滞后但不丢条；回看是当前最新字幕文件最后 20 条临时缓冲，非永久归档（跨天/清空旧记录不保留）；阈值/合并/冷却为经验值（高级 config 可调）；未改版本号。
- 性能/缺陷复查残余（2026-12-22 晚）：增量语言映射依赖上游 entries 只 INSERT 不 UPDATE（v1.0.2 如此；若未来改原地更新需重审），旧键保留覆盖更广；极同毫秒同尺寸改写命中旧缓存的概率极低；直播中回看仍随新内容重算约 5–8ms/5s；旧版拆分 `_original/_translation` 文件时回看可能只取其中一半。

## 4. 下次优先做

1. 收集 v1.4.9 发布后的用户反馈；Release/资产已上传且 digest 与 `docs/RELEASE-ASSETS.json` 一致，发布后不要移动 tag 或替换资产（事故才走新补丁版）。
2. 在 VRChat 内做混音台端到端 <100ms 验收与人工听感验收：预设增益/duck、Cue 麦克风回避；确认无误再把功能卡从 BUILD 收口。
3. 1.5.0「月光」按主题卡继续规划/开发（本版是 1.4.x 功能版，未占用 1.5.0）。
4. **上传授权门禁（用户 2026-12-25 明确要求）**：以后只有用户明确说要上传/发布到 GitHub 才可创建 Release 或上传资产；“准备发布”“审计通过”不是授权。用户已确认 v1.4.9 不撤回；详见 PROCESS-03 §2 与 DEV-NOTES 477 第 9 条。
5. **1.5 月面反射背景已落 main（未发布）**：第三轮（481）已按反馈取消悬停源码、提高纯代码月亮的文字对比度、修好环境检测重复行；请用户看新截图（实页/无UI纯场景/环境检测）并确认。之后再决定是否继续改启动动画/其它 1.5 动效，并按 1.5 版本收口流程走。
6. **混音台同步 CUE 单路播放/停止 + CABLE 环境检查已落 main（未发布，482；真实曲库实测 483）**：已用 `Z:\曲库` 的 192k/24bit FLAC、MP3、WAV 走 fallback/live 双路径 15/15 通过；请用户仍用扬声器/耳机确认主观听感，并在环境检测查看 CABLE 行（本机已就绪，可点「检查 CABLE」重查）。

## 5. 关键入口

- 功能卡：`docs/FEATURES/F-20261123-01-虚拟混音台.md`
- 主页面：`src/web/public/mixer-page.js`
- 主管理器：`src/audio/mixer-manager.js`
- 引擎：`src/audio/mixer/engine/`（`LiveEngine.cs` / `CueEngine.cs` / `MicProcessor.cs` / `NoiseGate.cs`）
- API：`src/web/server.js` / `docs/ROUTES-BASELINE.json` / `docs/API-MIXER.md`
- 视觉参考：`docs/FEATURES/assets/virtual-mixer-mockup-a.png` / `...-b-vu.png`
- 测试：`npm run gates`；`npm run test:mixer:core`（本机无 npm 时：`node scripts/tests/mixer-core-smoke.js`）；引擎构建 `src/audio/mixer/engine/build.bat`
