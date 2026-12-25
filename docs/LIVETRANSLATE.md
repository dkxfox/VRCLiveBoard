# LiveTranslate 接入（v1.0.2 适配，2026-12-22）

> 状态：已下载并核对 LiveTranslate **v1.0.2**（2026-12-14 发布），完成新旧版本兼容适配与回归测试；并完成语音字幕显示增强（可选原文、开头原文语种、排队/分条节奏，见 §3）。
> **本机安装（2026-12-25）**：官方 `LiveTranslate-stable-Setup.exe` 已安装到 `%LocalAppData%\LiveTranslate`（release-id `1.0.2`，桌面与开始菜单快捷方式已创建）。旧版 `LiveTranslate-portable-v2026.06.06` 与原设置/字幕历史已保留，设置和旧字幕已迁移到新 `data`；服务端首启自动迁移为 `sherpa / sensevoice-int8`（CPU）、DeepSeek `deepseek-flash`，并已下载校验 SenseVoice int8 / Silero VAD 模型。VRCLiveBoard 的 `ocrtl.liveTranslateDir` 与 `sources.livetranslate.transcriptsDir` 已指向新安装；验证见 DEV-NOTES 478。
> 上一台设备下载记录：`C:\Users\董可昕\Downloads\LiveTranslate-stable-Portable\`（解压后，release-id = `1.0.2`）与 `LiveTranslate-1.0.2-portable.zip`（101.41 MB）。
> 校验：Portable.zip SHA-256 `d64b99e1bb055b5d282abdd1ba6112d9428526933b85f743e2e55cd6a11bb348`，与 GitHub Release API 的 asset digest 完全一致。
> 上游：<https://github.com/TheDeathDragon/LiveTranslate/releases/tag/v1.0.2> · 本文涉及的格式/路径均对照上游 tag `v1.0.2` 源码（`paths.py`、`transcript_writer.py`、`main.py`）与用其 `TranscriptWriter` 实际生成的样例。

## 1. v1.0.2 里影响接入的变化

v1.0.0（2026-12-13）是大改版，v1.0.2 是在其上的小修（悬浮窗高 DPI 位置 + 翻译请求 UA/请求头）。对 VRCLiveBoard 有影响的变化：

| 项 | 旧版（≤ v2026.08.17.1） | 新版（v1.0.0–v1.0.2） |
|---|---|---|
| 分发/程序结构 | 便携目录：`LiveTranslate\main.py` 等 | Velopack：便携包根目录 `LiveTranslate.exe` + `Update.exe` + `current/`（PyInstaller 打包，无需 Python/uv）；安装版装到 `%LocalAppData%\LiveTranslate` |
| 设置文件 | `<程序根>\user_settings.json` | `<安装根>\data\user_settings.json`（安装版即 `%LocalAppData%\LiveTranslate\data\user_settings.json`） |
| 字幕记录目录 | `<程序根>\transcripts\` | `<安装根>\data\transcripts\` |
| 字幕 TXT 文件名 | 每次启动一组：`livetrans_YYYYMMDD_HHMMSS_{original,translation,all}.txt` | **默认按天一个** `livetrans_YYYY-MM-DD.txt`，或按会话 `livetrans_YYYY-MM-DD_HHMMSS.txt`（由「字幕记录 → 分割方式」决定） |
| 字幕 TXT 内容 | `_original` 只有原文；`_translation` 只有译文；`_all` 原文+`  -> 译文` | 默认 `transcript_content=both`：同一文件里 `[HH:MM:SS] 原文` 下一行 `  -> 译文`；可选 `translation`（只有译文）或 `original`（只有原文）；每天/每会话文件开头有 `--- YYYY-MM-DD HH:MM:SS ---` 头 |
| 默认识别引擎 | FunASR SenseVoice（需 PyTorch） | sherpa-onnx SenseVoice（仅 CPU，体积小、启动快）；旧配置自动迁移 |
| 其他 | — | 字幕记录还写入 `data/transcripts/transcripts.db`（SQLite，供站内记录窗口搜索/导出），默认 TXT 记录仍开启；支持 SRT/CSV 导出；窗口/悬浮窗改 Fluent 风格；单实例；DeepSeek 旧模型名迁移 |

> v1.0.2 中文 Release Notes 的两条：① 在缩放比例不同的显示器间拖动悬浮窗不再变大，启动时修正过大/屏幕外位置；② 翻译请求改用 LiveTranslate 自己的 User-Agent 并去掉 OpenAI SDK 特征头（修复部分中转站 412）。

旧版本接入依赖的是 `_original.txt` / `_translation.txt` / `_all.txt`；新版默认一个都不产出 → **不做适配会直接读不到字幕/听写**。另外旧版把 `ocrtl.liveTranslateDir` 指到 `...\LiveTranslate` 读根下 `user_settings.json`、把 `transcriptsDir` 指到 `...\transcripts`，新版数据都在 `data` 下 → **状态检测也会显示未检测到**。

## 2. 适配实现

1. **统一兼容层 `src/livetranslate-compat.js`**
   - 路径：支持 `<根>/data/user_settings.json`（新版）、`<根>/user_settings.json`（旧版）、`<根>/data/transcripts`、`<根>/transcripts`，也接受直接把 `transcriptsDir` 指到 `transcripts` 或 `data` 目录。
   - 状态检测 `loadSettings` / `releaseVersion`：读新版 `data/user_settings.json` 的 `models` / `active_model` / `target_language` / `system_prompt`（字段名与旧版一致，无需改写）；能读到 `current/release-id.txt` 时返回版本号（如 `1.0.2`）与 `layout:'v1'`。
   - 文件名：识别新版 `livetrans_YYYY-MM-DD.txt`、`livetrans_YYYY-MM-DD_HHMMSS.txt`，仍识别旧版 `_original`/`_translation`/`_all`；SRT/CSV 不作为 TXT 字幕源（会留下诊断信息，不误当 TXT 解析）。
   - 解析 `parseTranscript`：支持旧版逐行、旧版 `_all` 块、新版按天/会话块；忽略日期头 `--- ... ---` / `# Session...`、空行；`  -> 译文` 归到上一条原文；译文内部换行也能拼接。
   - 语义：**语音字幕源**默认只取译文（新版 `both` 下只取 `->` 行，未翻译的原文不混进字幕；与旧版只读 `_translation` 一致）；开启「显示原文」后可同时显示原文，未翻译的原文也作为一条显示。`translation` 模式取 `[时间]` 行；`original` 模式不提供译文。**听写**只取原文 `[时间]` 行，忽略 `->` 译文与日期头；`translation` 模式的新版文件不会把译文当原文（报告不可用并提示改设置）。
   - 读取：状态/解析仍用尾部快照（最多 256KB）；**语音字幕源**在运行时只读文件新增字节（offset + `StringDecoder`，both 模式等空行确认整块完成），避免按天累积大文件被反复整读。
   - 自动发现：配置路径失效/为空时，依次尝试 `%LOCALAPPDATA%\LiveTranslate`、`%LOCALAPPDATA%\Programs\LiveTranslate`、用户 `Downloads` 下名称含 `LiveTranslate` 的目录（及其一层子目录），兼容便携解压根目录；配置路径有近期（24h）在用的文件时**优先显式目录**（也避免测试互相干扰）。
2. **状态检测**：`src/ocrtranslate.js` 的 `loadLiveTranslateSettings` 改走兼容层；`getLtStatus` 返回 `found/model/apiBaseHost/targetLang`，并新增 `layout`、`version`（不暴露 API key/路径）。
3. **语音字幕源**：`plugins/livetranslate.js`（版本 0.3.0）改走兼容层；不再只认 `_translation.txt`；从新版按天/会话 TXT 正确取译文；旧版 `_translation.txt`/`_all.txt` 仍兼容；显示层改为按队列/分条节奏（§3）。
4. **听写**：`src/dictation.js` 的 `ltNewest`/`readLtLines` 改走兼容层；新版默认按天 both 文件只取原文；跨天/新会话自动切到最新文件；补全读取偏移与 fd 关闭；找不到原文 TXT 时提示检查 TXT 记录和内容选项。
5. **配置传递**：`main.js` 加载 livetranslate 源时把 `ocrtl.liveTranslateDir`、`chatbox.maxChars`、界面语言 `web.lang` 一并传入（浅拷贝，不污染 config）；`dictation` 继续读 `sources.livetranslate.transcriptsDir`/`ocrtl.liveTranslateDir` 并支持自动发现。`transcriptsDir` 明确存在时文件发现只认它，读 content 设置时也优先其所在根。
6. **下载入口**：控制台「下载 LiveTranslate」从旧 bilibili 合集改为 GitHub Releases；`使用说明.txt`/`README`/本文档同步新版安装与数据目录说明。

## 3. 语音字幕显示选项与节奏（2026-12-22）

在控制台「翻译系统 → 语音字幕」下新增三个勾选项（前两个默认关、保持旧观感；快节奏开关默认开）：

- **显示原文**：原文在上、译文在下（译文前用 `→ ` 标记）；没有译文的原文也单独显示，不再丢。关闭时仍只显示译文，无译文条目跳过。
- **开头显示原文语种**：每条开头加 `[英语] `（随界面语言显示 `英语/英語/English`、`粤语/粵語/Cantonese` 等）。可与「显示原文」独立开启：只开语种时显示 `[英语] 译文`。
- **快节奏自动切译文**：对话快/队列积压时自动暂时只发译文，并把连续多条合并进一个聊天框；慢下来恢复「原文+语种」完整格式。详见下方 §3.2。

显示格式：

```text
[英语] I saw it my Lord.
→ 我看到了，大人。
```

语种来源：优先只读 LiveTranslate 的 `data/transcripts/transcripts.db` 每条 `lang`（按本地时间 + 原文/译文匹配；实测 `en/yue/zh`，粤语不会被误判成中文）；读不到（旧版无库、锁库、Node 无 `node:sqlite`）时按文字脚本 + `asr_language` 兜底。界面语言切换会即时更新前缀语言名。

节奏与长短（`src/livetranslate-compat.js` + `plugins/livetranslate.js` + `src/composer.js` 的 `onSent` 回执）：

- **不再滑窗重复**：每条只显示一次，新条目进队列依次展示；一次突发多条全部排队，不再只留最后两行。
- **按字数停留**：约 `1000 + 50×字数` ms（短条最低 1.5s、长条封顶 6.5s）；积压时自动加速（待发 >1 条 ×0.8，>4 条 ×0.65），说完后继续把队列播完。
- **发送确认**：`Composer` 只在 OSC 真正发出且文本变化后回调 `src.onSent()`；回调前插件不推进下一条——被好友欢迎等高优先级提示抢占也不会跳条；发送失败下一拍重试。
- **长内容自动分条**：整条 ≤144 字且 ≤9 行不拆；超长时按约 80 字软目标在句末/逗号/顿号/空格处拆（无标点长词才硬拆），再按 80 字/9 行装片，每片 ≤144 字/≤9 行（取 `chatbox.maxChars` 与 VRChat 9 行限制），不硬截断；非空白字符 100% 保留，`→`/语种前缀只出现在首片。
- **边界**：连续两条文本完全相同时 Composer 不会重发/回调，插件按已展示处理，队列不卡死；`/api/sources` 的 `showOriginal/showLang` 即时生效并持久化，切换后当前条按新格式重排；`/api/config` 回读勾选状态；`/api/lang` 同步标签语言。`lines` 仅控制启动/启用时回看的条数（默认 2），高级节奏可选 `minHoldMs/maxHoldMs/softChars`。

### 3.1 为什么快节奏时会"上下文缺失"（2026-12-22 晚实测）

用《黑爵士》第三季快节奏对白实测：TXT 与 `transcripts.db` 条数完全一致，我们的日志最终也把全部条目都发出——**不是丢条**；但打开原文+语种时一条要 2–4s，实际对白约 0.5 条/秒，补发约 0.3 条/秒，队列越积越多：改前同段 31 条滞后中位 **14s**、p90 **22s**、最大 **26s**。聊天框只能显示当前一条、新条替换旧条，于是屏上像"中间被顶掉/上下文丢了"。

没有改去读 LiveTranslate 的输出窗口：窗口只显示当前这一句（不含历史/积压，和 TXT 同源）；UIA 旧版为空树、OCR 已退役，抓窗口既多一层耦合也拿不到历史。完整历史来自 TXT / `transcripts.db`。

### 3.2 自适应快节奏模式（自动只译文 + 合并多条）

- **触发/退出**：待显示队列 ≥3 条，或最近 6s 内新到 ≥4 条 → 进入；持续快会续期，队列清空且慢下来约 6s 后自动退出。高级 config：`fastMode`(默认 true)、`fastQueueThreshold`(3)、`fastWindowEntries`(4)、`fastWindowMs`(6000)、`fastCooldownMs`(6000)、`fastBatchMax`(5)。
- **进入后**：只发译文（不显示原文、`[语种]`、`→`）；连续多条合并进同一聊天框（最多 5 条、仍 ≤144 字/≤9 行，放不下开下一框；单条超长仍按 80 字软目标分条）。开启「显示原文」时，没有译文的原文用原文兜底进入批次（不丢）；关闭「显示原文」时，未翻译原文按普通模式跳过，不会因快节奏突然混入原文（476 修正）。
- **切换细节**：已经发出去的完整格式单条不会补发纯译文副本（避免屏上重复同一句），等它停留完、下一条起进快节奏；还没发出去的当前条立即改排纯译文。`fastMode` 可在界面关闭（取消勾选即始终保留原文+语种逐条发）。
- **实测收益**（同一部剧、重启后开启 showOriginal+showLang+fastMode，18:39:53–18:40:42 共 18 条已结算）：18/18 全部送达，7 个合并纯译文框（2–4 行/框），**滞后中位 2s / p75 3s / p90 5s / 最大 7s**（改前中位 14s / p90 22s / 最大 26s）。

### 3.3 最近字幕回看缓冲（聊天框被顶掉也能回看）

- 控制台翻译系统内新增可展开面板「最近字幕回看（缓冲）」；展开时调用 `GET /api/ocrtl-lt?recent=20`，展示最近 20 条的 **时间 · 原文语种 / 译文 / 原文**（未翻译原文也显示），打开期间随 5s 轮询刷新。
- 后端新增 `recentTranscriptEntries`（兼容层）：只读最新 TXT 尾部 + 只读 DB `lang`，不做窗口抓取；`/api/ocrtl-lt` 仅在有 `?recent=` 时附加 `recent[]`/`recentFile`，**未新增路由**。
- 回看缓冲含还在队列里尚未播出的最新字幕；它是"当前最新字幕文件最后 N 条"的临时回看，不是永久归档（跨天/清空记录后旧内容不保留）。聊天框自身没有历史/滚动，回看只能在控制台做。

### 3.4 性能与缺陷复查（2026-12-22 晚，DEV-NOTES 476）

- **缺陷修正**：快节奏只发译文时，只有开启「显示原文」才会用"原文"兜底无译文条目；关闭「显示原文」时未翻译原文按普通模式跳过，不再因快节奏突然混进译文批次。
- **语言映射增量**：`readLanguageMap` 不再每次 WAL 变更都重查 600 行/重建 1200 键；按 `id > lastId` 只并入新行（实测单行追加 5.67ms→1.23ms，同 sig 命中 0.03ms；首次/DB 变小/`max(id)<lastId` 才全量，锁库保留上次映射，增量 vs 全量重叠键 0 失配）。依赖 v1.0.2 上游 `entries` 只 INSERT 不 UPDATE；清空历史后 id 无 AUTOINCREMENT 会回退，已用 `max(id)` 检测并重载。
- **回看缓存/小尾读**：`recentTranscriptEntries` 缓存最多 8 个 key（TXT size/mtime + DB/WAL sig + limit + 界面语言），未变化命中从 5.83ms→**0.91ms**；TXT 先读 64KB 尾部，不够 N 条再读 256KB；仅缺语言映射时才读 `asr_language`。回看接口热 7–10ms→约 **3ms**。
- `displayOpts` 只在开启语种时才读 `asr_language`；`plugin.getText` 空闲轮询中位 0.76ms 无回归；无新增轮询/定时器（回看面板默认收起，打开时才随既有 5s 状态轮询刷新）。
- 160 组随机突发/长文/多行/未翻译/选项/上限组合全部符合预期；`plugin-behavior` 164/0。

## 4. 使用建议（v1.0.2）

- 安装：优先 `LiveTranslate-stable-Setup.exe`（无需 Python，装到 `%LocalAppData%\LiveTranslate`）；或解压 `LiveTranslate-stable-Portable.zip` 后直接运行根目录 `LiveTranslate.exe`（不要在 zip 里运行）。**不需要**安装 Python/uv。
- 首次运行按向导配好在线 API 或本地模型；字幕记录保持默认「TXT」开启即可（默认按天、原文+译文 → 同时满足字幕源与听写）。若只关成 SRT/CSV，VRCLiveBoard 读不到 TXT，会提示。
- 旧 `config.json` 里的 `ocrtl.liveTranslateDir`/`sources.livetranslate.transcriptsDir` 若仍指向旧版/旧账号路径：配置路径失效时**会自动发现**新安装目录或 Downloads 里的新版便携目录；若装在自定义位置，把 `ocrtl.liveTranslateDir` 指到新版 LiveTranslate 根目录（包含 `current`/`data` 的那层）即可。
- 听写需要原文：LiveTranslate →「设置 > 字幕记录」的内容选「原文+译文」（默认）或「仅原文」；仅译文模式听写会不可用（日志/提示会说明）。
- 字幕记录里 `transcripts.db` 由 LiveTranslate 自己维护。我们文字读取只用 TXT；仅当开启「开头显示原文语种」时以**只读**方式查询该库的 `entries.lang`（失败自动退回脚本兜底，不写、不建表、不改库）；WAL 模式下可读。
- 想要原文/语种：在控制台勾选「显示原文」「开头显示原文语种」；用 `使用说明.txt` 的语音字幕小节也有说明。
- 看剧/快节奏对话：保持「快节奏自动切译文」勾选；发现聊天框漏看/被顶掉，展开「最近字幕回看（缓冲）」查看最近 20 条原文+译文。

## 5. 验证（2026-12-22）

- 下载包：SHA-256 与 release asset digest 一致；解压后 `current/release-id.txt=1.0.2`、`sq.version` 1.0.2；`current/_internal/config.yaml` 默认为 sherpa + 按天 TXT。
- 用上游 v1.0.2 `transcript_writer.py`（项目 `.pydist` Python 3.12）实际生成 5 组样例（daily-both / daily-translation / daily-original / session-both / srt+csv），验证我们的解析与上游输出一致。
- `scripts/checks/plugin-behavior.js` 新增 13 条 LiveTranslate v1.0.2 断言（`pass=115 fail=0`）：data 设置+版本、状态检测、按天 TXT、both 只取译文且跳过未翻译、原文 3 条、字幕源新/旧格式、听写新版只取原文、仅译文模式听写不可用、仅译文 TXT 字幕可用、%LOCALAPPDATA% 自动发现。
- 显示增强（2026-12-22，DEV-NOTES 474）：`plugin-behavior` **140/0**（原文/语种格式、三语标签、无 DB 脚本兜底、DB yue→[粤语]、超长分条逐片 ≤144 字/≤9 行且拼接无缺字、按字数停留、onSent 前不推进、真实 Composer 突发 4 条→7 片按序全发、切换即时生效、相同文本不卡）；`backend-flow` **205/0/1**（+2 显示选项 API 持久化）；真实 app 隔离目录端到端 21.2s 内 7 条全发无截断/重复；Electron 运行时读真实 DB 成功；恢复默认配置后真实语音持续输入时逐条约 2s 上屏。
- 快节奏自适应 + 回看缓冲（2026-12-22 晚，DEV-NOTES 475）：`plugin-behavior` **158/0**（+18：回看缓冲语种/未翻译原文；5 条突发自动合成 1 个纯译文框；冷却后恢复完整格式；8 条→5+3 全发；快节奏下超长条仍分条且不丢字；已展示完整条不重复补发；`fastMode=false` 保持逐条）；`backend-flow` **206/0/1**（`fastMode` API 回读 + `/api/ocrtl-lt?recent=5` 结构断言）；`smoke` **15/0**、`gates` **15/0**；真实直播快节奏段 18/18 送达、滞后中位 2s/p75 3s/p90 5s/max 7s（改前 14s/20s/22s/26s）；`/api/ocrtl-lt?recent=5` 实测返回最新条目。
- 性能/缺陷复查（2026-12-22 晚，DEV-NOTES 476）：`plugin-behavior` **164/0**（+6：缓存命中/失效+fr 增量/增量映射/清空历史 id 回退重载/showOriginal=false 兜底跳过/队列清空）；回看缓存命中 0.91ms（改前 5.83ms）、WAL 单行追加语言映射 1.23ms（全量 5.67ms）、回看接口热 3.0–3.6ms（改前 7–10ms）、plugin 空闲 getText 0.76ms 无回归；160 组随机模糊全部符合预期；真实 app 重启后 `/api/ocrtl-lt?recent=20` 正常。
- `frontend-boot` 增加静态约束（兼容层/听写/状态/下载链接/三个显示勾选/快节奏开关/回看面板/保存接线/onSent/分条）；`gates`、`smoke` 见 DEV-NOTES 473–475。

## 6. 历史记录（旧版调研，仍有效的结论）

- 首选接入点是 LiveTranslate 的转写文件（不是 OCR/UIA）：读取 `_translation` 推聊天框、读取 `_original` 做听写；**零 OCR、零窗口抓取**。
- LiveTranslate 悬浮窗是 PyQt 自绘，UIA 树只有空 Group，抓不到文字；截图 OCR 兜底路线已于 2026-12-18 按用户拍板退役（`plugins/ocrregion.js`、tesseract 已移除，截图翻译只走多模态视觉模型）。
- 旧版本地 OCR/悬浮窗类名 `SubtitleWindow` / `SubtitleOverlay` 的调研仅作历史参考；v1.0.0 起界面改版，窗口类名/标题也不能作为稳定接口。
- 历史上 `user_settings.json` 含明文 API key；分享目录/截图前注意脱敏（新版日志隐藏 API key，但设置文件仍需自己保管）。
