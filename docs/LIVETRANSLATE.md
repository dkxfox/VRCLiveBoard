# LiveTranslate 接入（v1.0.2 适配，2026-12-22）

> 状态：已下载并核对 LiveTranslate **v1.0.2**（2026-12-14 发布），完成新旧版本兼容适配与回归测试。
> 本地下载：`C:\Users\董可昕\Downloads\LiveTranslate-stable-Portable\`（解压后，release-id = `1.0.2`）与 `LiveTranslate-1.0.2-portable.zip`（101.41 MB）。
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
   - 语义：**语音字幕源**只取译文（新版 `both` 下只取 `->` 行，未翻译的原文不混进字幕；与旧版只读 `_translation` 一致）；`translation` 模式取 `[时间]` 行；`original` 模式不提供译文。**听写**只取原文 `[时间]` 行，忽略 `->` 译文与日期头；`translation` 模式的新版文件不会把译文当原文（报告不可用并提示改设置）。
   - 只读文件尾部（默认最多 256KB）取最近消息，避免按天累积的大文件被反复整读；字幕源每 1.5 秒轮询的成本保持常数级。
   - 自动发现：配置路径失效/为空时，依次尝试 `%LOCALAPPDATA%\LiveTranslate`、`%LOCALAPPDATA%\Programs\LiveTranslate`、用户 `Downloads` 下名称含 `LiveTranslate` 的目录（及其一层子目录），兼容便携解压根目录；配置路径有近期（24h）在用的文件时**优先显式目录**（也避免测试互相干扰）。
2. **状态检测**：`src/ocrtranslate.js` 的 `loadLiveTranslateSettings` 改走兼容层；`getLtStatus` 返回 `found/model/apiBaseHost/targetLang`，并新增 `layout`、`version`（不暴露 API key/路径）。
3. **语音字幕源**：`plugins/livetranslate.js`（版本 0.2.0）改走兼容层；不再只认 `_translation.txt`；从新版按天/会话 TXT 正确取译文；旧版 `_translation.txt`/`_all.txt` 仍兼容。
4. **听写**：`src/dictation.js` 的 `ltNewest`/`readLtLines` 改走兼容层；新版默认按天 both 文件只取原文；跨天/新会话自动切到最新文件；补全读取偏移与 fd 关闭；找不到原文 TXT 时提示检查 TXT 记录和内容选项。
5. **配置传递**：`main.js` 加载 livetranslate 源时把 `ocrtl.liveTranslateDir` 一并传入（浅拷贝，不污染 config）；`dictation` 继续读 `sources.livetranslate.transcriptsDir`/`ocrtl.liveTranslateDir` 并支持自动发现。
6. **下载入口**：控制台「下载 LiveTranslate」从旧 bilibili 合集改为 GitHub Releases；`使用说明.txt`/`README`/本文档同步新版安装与数据目录说明。

## 3. 使用建议（v1.0.2）

- 安装：优先 `LiveTranslate-stable-Setup.exe`（无需 Python，装到 `%LocalAppData%\LiveTranslate`）；或解压 `LiveTranslate-stable-Portable.zip` 后直接运行根目录 `LiveTranslate.exe`（不要在 zip 里运行）。**不需要**安装 Python/uv。
- 首次运行按向导配好在线 API 或本地模型；字幕记录保持默认「TXT」开启即可（默认按天、原文+译文 → 同时满足字幕源与听写）。若只关成 SRT/CSV，VRCLiveBoard 读不到 TXT，会提示。
- 旧 `config.json` 里的 `ocrtl.liveTranslateDir`/`sources.livetranslate.transcriptsDir` 若仍指向旧版/旧账号路径：配置路径失效时**会自动发现**新安装目录或 Downloads 里的新版便携目录；若装在自定义位置，把 `ocrtl.liveTranslateDir` 指到新版 LiveTranslate 根目录（包含 `current`/`data` 的那层）即可。
- 听写需要原文：LiveTranslate →「设置 > 字幕记录」的内容选「原文+译文」（默认）或「仅原文」；仅译文模式听写会不可用（日志/提示会说明）。
- 字幕记录里 `transcripts.db` 由 LiveTranslate 自己维护；我们只读 TXT，不打开数据库（避免 WAL 锁/版本耦合）。

## 4. 验证（2026-12-22）

- 下载包：SHA-256 与 release asset digest 一致；解压后 `current/release-id.txt=1.0.2`、`sq.version` 1.0.2；`current/_internal/config.yaml` 默认为 sherpa + 按天 TXT。
- 用上游 v1.0.2 `transcript_writer.py`（项目 `.pydist` Python 3.12）实际生成 5 组样例（daily-both / daily-translation / daily-original / session-both / srt+csv），验证我们的解析与上游输出一致。
- `scripts/checks/plugin-behavior.js` 新增 13 条 LiveTranslate v1.0.2 断言（`pass=115 fail=0`）：data 设置+版本、状态检测、按天 TXT、both 只取译文且跳过未翻译、原文 3 条、字幕源新/旧格式、听写新版只取原文、仅译文模式听写不可用、仅译文 TXT 字幕可用、%LOCALAPPDATA% 自动发现。
- `frontend-boot` 增加静态约束（兼容层/听写/状态/下载链接）；`gates`、`smoke` 见 DEV-NOTES 473。

## 5. 历史记录（旧版调研，仍有效的结论）

- 首选接入点是 LiveTranslate 的转写文件（不是 OCR/UIA）：读取 `_translation` 推聊天框、读取 `_original` 做听写；**零 OCR、零窗口抓取**。
- LiveTranslate 悬浮窗是 PyQt 自绘，UIA 树只有空 Group，抓不到文字；截图 OCR 兜底路线已于 2026-12-18 按用户拍板退役（`plugins/ocrregion.js`、tesseract 已移除，截图翻译只走多模态视觉模型）。
- 旧版本地 OCR/悬浮窗类名 `SubtitleWindow` / `SubtitleOverlay` 的调研仅作历史参考；v1.0.0 起界面改版，窗口类名/标题也不能作为稳定接口。
- 历史上 `user_settings.json` 含明文 API key；分享目录/截图前注意脱敏（新版日志隐藏 API key，但设置文件仍需自己保管）。
