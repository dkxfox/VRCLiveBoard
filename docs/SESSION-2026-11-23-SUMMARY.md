# SESSION 2026-11-28 进度总结（当前）

> 下次接手先看本文件，再读 `docs/DEV-NOTES.md` 的 424–436 与功能卡。
> 当前程序：VRCLiveBoard 1.4.8「补漏」EA；混音台主功能已迁入主程序。
> 工作区：main 与 origin 同步；最近提交见 `git log`；Cue/Live 同回调 2026-11-30 已完成。

## 0. 当前状态

- 主控制台已有 **“混音台”Tab**，页面 `src/web/public/mixer-page.js`。
- 主程序持有引擎：`src/audio/mixer/engine/` + `src/audio/mixer-manager.js`。
- 主 API：`/api/mixer/status|devices|config|channel|monitor|start|stop|meter|cue|cue/stop|cue/clear|cue/status|cue/gain|preset|pick-file|latency`。
- Cue 与 Live 已同回调（Live 运行时）; 旧 `plugins/virtual-mixer` 已退役归档，主页面/API 不再依赖。
- 运镜已从混音台拆出(2026-11-30): 混音台 Cue 只发 `startedAt/leadMs`/DOM 事件; 运镜由独立 camera-path 功能负责。

## 1. 已完成功能

### 主混音台
- 系统 / 麦克风 / 自定义 1..6 / 主输出；动态卡片，支持“添加通道”；A 横向通道条 + B-VU 两布局。
- B-VU 按 TEAC 实机参考：`-20/-10/-7/-5/-3/0/+3`、0~+3 红区、PEAK、约 4:3。
- 设备选择、增益、M/S、通道“跳线”开关、通道监听、主输出增益/M 静音。
- 独立监听输出选择；监听不受送线影响。
- 麦克风降噪 off/light/standard/strong（managed 高通/门限）+ 压缩开关。
- 预设：音乐 / 电台 / 弹唱（当前只覆盖闪避/降噪）。
- CABLE 检测提示；A/B 布局默认 B 并持久化；页面隐藏时轮询降频。

### Cue
- 双文件同步、lead、麦克风回避、FLAC、峰值电平、进度。
- Cue 监听（复用页面监听输出）、播放中实时音量（`cue-control.json`）。
- 每行独立 `-60~+12dB` 增益（-60=静音）+ 循环 + 原生文件选择器（Electron；纯 Node 回 501）。
- 运镜同步仅发 cameraSync 信号；camera-path 独立消费，仍是近似同步。
- CueEngine 已修复 Windows Sleep 粒度导致的变速：缓冲反馈供样 220ms。

### 主程序/后端
- 主引擎由主进程启动/停止/释放；control 文件 100ms 热更新 M/S/监听/降噪/送线/主输出。
- 主页面走主 API，不要求 virtual-mixer 插件启用/授权。
- 实时监听第二路 WasapiOut；Cue 可同时走 CABLE + 监听。

## 2. 验证与证据

- `npm run gates`：**16 PASS / 0 FAIL**；`npm run test:mixer:core`：**21 PASS / 0 FAIL**。
- 高码率压力（Z:\\曲库，192kHz/24bit FLAC、598MB FLAC）：单/双 Cue 均 **1.00~1.01x** 实时。
- 并发（Live + 双 192k Cue + 监听 + 麦克风/闪避/降噪）：Cue/Live 均 0.98~1.01x。
- 低配置模拟（两进程固定 1 逻辑核 + BelowNormal）：仍 0.98~1.00x。
- Cue 运行中音量：1→0.2 时 status level 0.29999→0.05999，PID 不变。
- 主输出增益/M、送线、Cue 每行增益、预设均实测/代码检查通过。
- 详细记录：DEV-NOTES **430–459**。

## 3. 已知限制 / 风险

- Cue 在 LiveEngine 运行时由 **CueHost 同一输出回调**混音；Cue duck 已生效；预设参数由 `src/audio/mixer/presets.json` 提供。
- 运镜已不走插件 API；Cue 与运镜仍是近似同步，不是采样级锁定。
- 麦克风降噪已有 off/light/standard/strong(managed 高通/门限) + 预增益 + 压缩；RNNoise 原生 DLL 未引入，预设增益待用户听感联调。
- 自定义通道已扩到 6(custom1..6，总 8)，支持添加/删除通道(至少保留 1 个)；旧插件已退役归档。
- Cue 已有 `at/loop/actions`、每行进度；CueEngine 回退模式监听/回避已实时。
- 文件选择器只在桌面 Electron 可用；Lite/Node 环境仍可手输路径。
- 端到端 <100ms 未正式达标；CABLE 往返约 100–126ms，VRChat 内端到端未重新验收。
- 旧 virtual-mixer 插件已退役并归档；正式打包、插件市场包、安全审计仍未做。
- 主页面 API 文档已写 `docs/API-MIXER.md`；旧插件 API 已归档。

## 4. 下次优先做

1. ~~Cue 与 LiveEngine 同一输出回调~~ ✅；Cue 监听/duck/讲话闪避已实时，Cue 区卡片已重做; 各通道增益与 Cue 每行增益已实时(-60dB=静音); 运镜同步由 camera-path 插件独立消费 Cue 信号; 修复聊天框误发 SMTC app URL; 主输出监听包含 Cue; 电平表统一 -20~+3dB 并增加 >0dB 过载提示; 补 CABLE 安装引导; 开始/停止高亮与无跳线提示(固定占位); 预设改为 `src/audio/mixer/presets.json`。
2. ~~运镜内部化~~（纠正: 不属于混音台; 混音台只发联动信号; 独立运镜功能仍待做）。
3. ~~降噪完整挡位 + 高通 + mic 压缩 + 预设完善~~（managed 实现完成；RNNoise 原生可选后续）。
4. ~~自定义 2 / 多通道与添加通道~~（custom1..6 完成）。
5. ~~Cue at/loop/actions；主 API 文档~~（完成）。
6. ~~virtual-mixer 插件退役~~（完成）；正式打包、安全审计、端到端 <100ms 验收待做。

## 5. 关键入口

- 功能卡：`docs/FEATURES/F-20261123-01-虚拟混音台.md`
- 主页面：`src/web/public/mixer-page.js`
- 主管理器：`src/audio/mixer-manager.js`
- 引擎：`src/audio/mixer/engine/`（`LiveEngine.cs` / `CueEngine.cs` / `NoiseGate.cs`）
- API：`src/web/server.js` / `docs/ROUTES-BASELINE.json`
- 视觉参考：`docs/FEATURES/assets/virtual-mixer-mockup-a.png` / `...-b-vu.png`
- 测试命令：`npm run gates`；引擎构建 `src/audio/mixer/engine/build.bat`
