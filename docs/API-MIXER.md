# 主混音台 API（VRCLiveBoard 1.4.x，最后核对 2026-12-17）

> 主程序内置混音台 API。旧 `plugins/virtual-mixer` 已归档，不再作为调用入口。
> 所有接口仅由本机控制台/自动化调用，路径参数在 manager 侧校验。

## 状态与设备

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/mixer/status` | 引擎运行/配置/Cue 状态；配置含 `customs` 数组 |
| GET | `/api/mixer/devices` | WASAPI 播放/录音设备列表 |
| GET | `/api/mixer/meter` | 实时电平；`levels.customs` 为自定义通道数组 |
| GET | `/api/mixer/latency` | CABLE 往返延迟测量；会短暂打开设备 |

## 引擎控制

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/mixer/config` | 保存配置，body `{cfg:{...}}`（也接受直接传入配置对象） |
| POST | `/api/mixer/start` | 启动；必须已选 master/mic |
| POST | `/api/mixer/stop` | 停止 |
| POST | `/api/mixer/channel` | 实时通道/M/S/送线/监听/增益；也接受 `customs` 数组 |
| POST | `/api/mixer/monitor` | 切换监听输出设备（运行中会重启引擎） |
| POST | `/api/mixer/preset` | `music` / `radio` / `sing` |

## 通道模型

固定：`system`、`mic`。

自定义通道：`custom1..custom6`，最多 6 路（总通道 8）。配置形态：

```json
{
  "customs": [
    {
      "captureDevice": "麦克风 (USB Audio CODEC )",
      "gain": 0.72,
      "muted": false,
      "solo": false,
      "monitor": false,
      "send": true
    }
  ]
}
```

兼容旧字段：`customCaptureDevice / musicGain / customMuted / customSolo / monitorCustom / customSend` 映射到 `customs[0]`。

## 麦克风处理

- `micDenoiseMode`: `off | light | standard | strong`；
  - light: 80Hz 高通 + 软门限
  - standard: 100Hz 高通 + 较强门限（managed）
  - strong: 120Hz 高通 + 强门限（managed）
  - 压缩**不会**随挡位自动开启，由独立的 `micCompEnabled` 控制。
  - 当前为 managed 实现，不依赖 RNNoise 原生 DLL；后续可替换算法而不改 API。
- `micPreGainDb`: 麦克风**降噪前**预增益（-12~+24dB，默认 +6）；用于把普通麦克风/安静人声推进门限。
- `micCompEnabled`: 麦克风压缩独立开关；接在门限后（阈值 -20dBFS、2.5:1、+2dB makeup）。

## Cue

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/mixer/cue` | 起播；支持 `files` 或 `actions`、`at`、`leadMs`、`loop` |
| POST | `/api/mixer/cue/play-slot` | **单路播放**：`{index:0|1, files:[{slot,path,gainDb,loop}...], leadMs, gain, monitor, duck}`；详见下文 |
| POST | `/api/mixer/cue/stop-slot` | **单路停止**：`{index:0|1}`；只停这一路，另一路继续 |
| POST | `/api/mixer/cue/stop` | 停止 |
| POST | `/api/mixer/cue/clear` | 停止并清空 |
| GET | `/api/mixer/cue/status` | 进度/运行/电平/信号 |
| POST | `/api/mixer/cue/gain` | 全局 Cue 音量（实时） |
| POST | `/api/mixer/cue/flags` | 监听/麦克风回避（实时；Live 与独立 CueEngine 都支持） |
| POST | `/api/mixer/cue/track-gain` | 单行增益（实时；-60dB=静音） |
| POST | `/api/mixer/pick-file` | Electron 原生文件选择器；取消返回 `canceled`；纯 Node 返回 501 `PICKER_UNAVAILABLE` |

### Cue 请求

```json
{
  "actions": [
    {"slot": 0, "path": "D:/Music/A.wav", "gainDb": -6, "loop": true},
    {"slot": 1, "path": "D:/Music/B.wav", "gainDb": 0, "loop": false}
  ],
  "at": 1760000000000,
  "leadMs": 500,
  "monitor": false,
  "duck": false,
  "cameraSync": true
}
```

- `at`：epoch 毫秒；与 `leadMs` 二选一，`at` 优先，过去时间返回 `CUE_AT_PAST`。
- `leadMs`：0..5000ms（越界会夹取）；`gain` 可在起播时传 0..2，0 是有效值。
- 返回：`{ok, startedAt, files, loops, slots, leadMs, cameraSync, live?}`（`loops` 为逐文件循环标记；`slots` 是 `tracks[]` 对应的逻辑槽 0/1）。
- `files` 与 `actions` 等价；`actions` 便于二次开发脚本。
- `tracks[]`：每行含 `path/durationMs/loop/done/playing/started/progress`；循环行进度回绕，非循环行播完 `progress=1`。
- 2026-12-26 单路控制：`slot` 可选（UI 固定发 0=A、1=B）。`POST /api/mixer/cue/play-slot` 若当前 CUE 会话仍活着且该 slot 已装载（同路径/同 loop）→ 只递增该路 `trackRev`，引擎重新打开并从头播放这一路，另一路进度不受影响；若没有活会话或槽文件变了 → 新建一组（只把目标 slot 设为 `trackOn=true`，其余已给文件预装但 stopped）。
- `POST /api/mixer/cue/stop-slot` 只把该路 `trackOn` 设 0：该路 `playing=false`，进度停在当前 `frames`；另一路继续。再次 `play-slot` 该路会 `started=false`、从 0 重放。全部路停止后 CueEngine 排空缓冲退出，LiveEngine 保留当前 cue 对象供再次单路/同步起播（`cue.Done=true`）。
- `GET /api/mixer/cue/status` 的 `data` 只在状态文件属于当前 `cueInfo` 时返回（`data.startedAt` 须为数值且 `>= cueInfo.startedAt`，live/fallback 同）；新会话尚未写出首轮状态时先返回 `data:null`，不会短暂显示上一轮旧进度。
- 批量 `POST /api/mixer/cue` 仍是「同步起播/整体替换」：传了 `slot` 的文件一起从同一 48kHz 时钟的同一帧起播，目标偏差 ≤20ms；不传 `slot` 时保持旧行为（按数组序当作 0,1…）。`startSlot` 只在 manager 内部/单路新会话使用；普通调用不要传。
- `/api/env` 的 `cable` 字段：`{ok, ready, render, capture, checkedAt}`（`ready` 要求找到 CABLE Input 类输出与 CABLE Output 类输入）；`GET /api/env/cable` 强制重新枚举设备并返回同形对象。

## 错误码（节选）

`NO_OUTPUT_DEVICE`、`NO_MIC_DEVICE`、`NO_MONITOR_DEVICE`、`NO_CUE_FILES`、`FILE_NOT_FOUND`、`UNSUPPORTED_FILE`、`CUE_AT_PAST`、`BAD_AT`、`BAD_CUE_SLOT`、`NO_CUE_FILE_FOR_SLOT`；文件选择器在纯 Node 返回 501 `PICKER_UNAVAILABLE`。

## 实时性

- 通道 M/S/送线/监听/增益：control 文件由 LiveEngine 后台 Timer 每 **100ms** 重载（音频循环每 10ms 读取已更新的内存字段）。
- Cue 行增益/音量/监听/回避：LiveEngine 100ms 轮询 control。
- CueEngine 独立回退：同样 100ms 轮询 control，支持监听/回避/单行增益。
- 2026-12-26 性能：CueEngine 复用每块输出 byte[]、循环换曲时 Dispose 旧 ISampleProvider、全路 stopped 后不再空转；LiveEngine CueHost 仅在 command/control 文件 mtime 变化时读文件（原来每 100ms 读 command 一次 + control 两次）；前端 `pollCue` 改为 single-flight + clearTimeout 旧链，轮询数据未变时不写 DOM。
- 运镜同步：混音台只发 `cameraSync/startedAt/leadMs` 信号；camera-path 0.5.0 插件独立消费（近似同步）。
