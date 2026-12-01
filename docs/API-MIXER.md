# 主混音台 API（VRCLiveBoard 1.4.x）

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
| POST | `/api/mixer/config` | 保存配置，body `{cfg:{...}}` |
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
  - standard: 100Hz 高通 + 较强门限 + 压缩
  - strong: 120Hz 高通 + 强门限 + 压缩
  - 当前为 managed 实现，不依赖 RNNoise 原生 DLL；后续可替换算法而不改 API。
- `micPreGainDb`: 麦克风**降噪前**预增益（-12~+24dB，默认 +6）；用于把普通麦克风/安静人声推进门限。
- `micCompEnabled`: 麦克风压缩开关；接在降噪后。

## Cue

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/mixer/cue` | 起播；支持 `files` 或 `actions`、`at`、`leadMs`、`loop` |
| POST | `/api/mixer/cue/stop` | 停止 |
| POST | `/api/mixer/cue/clear` | 停止并清空 |
| GET | `/api/mixer/cue/status` | 进度/运行/电平/信号 |
| POST | `/api/mixer/cue/gain` | 全局 Cue 音量（实时） |
| POST | `/api/mixer/cue/flags` | 监听/麦克风回避（实时；Live 与独立 CueEngine 都支持） |
| POST | `/api/mixer/cue/track-gain` | 单行增益（实时；-60dB=静音） |

### Cue 请求

```json
{
  "actions": [
    {"path": "D:/Music/A.wav", "gainDb": -6, "loop": true},
    {"path": "D:/Music/B.wav", "gainDb": 0, "loop": false}
  ],
  "at": 1760000000000,
  "leadMs": 500,
  "monitor": false,
  "duck": false,
  "cameraSync": true
}
```

- `at`：epoch 毫秒；与 `leadMs` 二选一，`at` 优先，过去时间返回 `CUE_AT_PAST`。
- 返回：`{ok, startedAt, files, leadMs, cameraSync, live?}`
- `files` 与 `actions` 等价；`actions` 便于二次开发脚本。

## 错误码（节选）

`NO_OUTPUT_DEVICE`、`NO_MIC_DEVICE`、`NO_MONITOR_DEVICE`、`NO_CUE_FILES`、`FILE_NOT_FOUND`、`UNSUPPORTED_FILE`、`CUE_AT_PAST`、`BAD_AT`。

## 实时性

- 通道 M/S/送线/监听/增益：LiveEngine 每 10ms 读 control 文件。
- Cue 行增益/音量/监听/回避：LiveEngine 100ms 轮询 control。
- CueEngine 独立回退：同样 100ms 轮询 control，支持监听/回避/单行增益。
- 运镜同步：混音台只发 `cameraSync/startedAt/leadMs` 信号；camera-path 插件独立消费。
