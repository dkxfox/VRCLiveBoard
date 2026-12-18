# 本地视觉模型指引（LM Studio + Qwen3-VL-4B）

> 2026-12-18 实机验证于本机笔记本（RTX 3060 Laptop 6GB / 63.4GB RAM / LM Studio 0.4.31+1）。
> 本地 OCR 已于 2026-12-18 退役，截图翻译只走多模态视觉模型；本页是给“不想用云 API、想在本地跑小视觉模型”的用户的**可选**指引。
> 程序不会自动安装 LM Studio、不会自动下载模型、也不会自动把配置切到本地；云 API 仍是默认的零配置路线。

## 1. 推荐组合

| 项目 | 推荐值 |
| --- | --- |
| 部署工具 | **LM Studio 0.4.31+1**（Windows 官方安装包，图形界面） |
| 模型 | **Qwen3-VL-4B-Instruct**（LM Studio 内模型名 `Qwen3 VL 4B`，API 模型 ID `qwen/qwen3-vl-4b`，文件 `Qwen3-VL-4B-Instruct-Q4_K_M.gguf`） |
| 量化/体积 | GGUF **Q4_K_M**，下载约 **3.33GB**，实测约 **3.5GB 显存** |
| 硬件建议 | **6GB 以上显存**、16GB 以上内存；本机 6GB 显存可跑，但加载后显存余量很小，建议先关闭占显存的其它程序 |
| 接口地址 | `http://127.0.0.1:1234/v1`（LM Studio 默认端口；API Key 留空） |
| 模型许可 | Qwen3-VL-4B-Instruct：Apache-2.0（[模型卡](https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct)）；LM Studio 本身是用户自行安装的第三方软件，不随本程序分发 |

**为什么是 Instruct 而不是 Thinking 版**：Qwen3-VL 的带思考版本会先生成大量推理内容，慢很多；Ollama 社区还报告过默认 `qwen3-vl` tag 走 thinking 时单次 50 秒以上（[ollama/ollama#13353](https://github.com/ollama/ollama/issues/13353)）。LM Studio 里这个 `qwen/qwen3-vl-4b` 对应的是 Instruct 文件（本机实测模型信息页显示 `Qwen3-VL-4B-Instruct-Q4_K_M.gguf`、Capabilities: Vision、Tool use）。**不要选纯文本模型**（模型卡没有 Vision 标记）。

> 只用 LM Studio。若以后要走 Ollama，请用 `qwen3-vl:4b-instruct`，不要直接 `qwen3-vl:4b`；本页不展开 Ollama 步骤。

## 2. LM Studio 设置步骤（图形界面）

1. 到 <https://lmstudio.ai/> 下载 Windows 安装包并安装（本机用 winget `ElementLabs.LMStudio` 0.4.31+1 验证）。
2. **首次打开欢迎页**：点 `Get Started` → `Skip for now`。在 `Advanced settings` 里打开 **Developer Mode（开发者模式）**，也可以顺手关闭 `Start local LLM service on login`（不想开机自启时）→ `Continue to LM Studio`。
   - 如果已经跳过欢迎页：点左下角设置齿轮，打开 Developer Mode。
   - `Start local LLM service on login` 默认是开的；服务只是监听端口，不加载模型。
3. 左侧 **Model Search** → 搜索 **`Qwen3 VL 4B`** → 认准 `lmstudio-community` 的 **Qwen3-VL-4B-Instruct**（模型 ID 会在下载/加载后显示为 `qwen/qwen3-vl-4b`）→ 下载。
   - 等下载完成；下载约 3.3GB。若网速慢可先跳过，之后在 Downloads 里继续。
4. 下载完成后点弹窗的 **Load Model**；也可以点顶部 `Select a model to load (Ctrl+L)` 或左侧 `Model Server` 右侧的 `Load`。加载成功会显示模型大小为 3.33GB、Context 4096、Quantization Q4_K_M。
5. 左侧 **Model Server** → 确认顶部 **Status 为 Running**（不是 Running 就点一下开关）；页面下方应显示：
   `The local server is reachable at http://127.0.0.1:1234`。
   - 页面右侧能看到 `API Model Identifier: qwen/qwen3-vl-4b`，这就是要在本程序里填的模型名。
6. 回到 VRCLiveBoard 控制台 → **翻译系统 → 截图翻译** → 点「**填入 LM Studio 地址**」→「**读取本机模型**」→ 点 `qwen/qwen3-vl-4b` →「**测试视觉连接**」→ 看到“视觉连接正常”后点「**保存**」。

## 3. 本程序新增的本地辅助按钮

| 控件 | 行为 |
| --- | --- |
| **LM Studio 部署指引** | 展开/收起本页对应的内置六步指引（三语）。不含自动下载或安装。 |
| **填入 LM Studio 地址** | 接口地址填 `http://127.0.0.1:1234/v1`，模型填 `qwen/qwen3-vl-4b`，清空 API Key 输入框（**不保存**；需再点「保存」）。 |
| **读取本机模型** | `POST /api/ocrtl-vision/models`，只允许回环地址（`127.0.0.1` / `localhost`），读取 `/v1/models` 并过滤 embedding/rerank；返回的模型显示为可点击按钮，点一下填入模型输入框。不落盘。 |
| **测试视觉连接** | `POST /api/ocrtl-vision/test`，向当前表单填写的接口发送一张 640×200 的合成测试图（`assets/local-vision-test.png`，文字 “HELLO 世界”），强制全量翻译，验证模型确实支持图片输入、JSON 输出与安全过滤；不截屏、不落盘、不写配置。会消耗一次本地推理（云端配置则消耗一次极小请求）。 |

**本地图片自动限尺寸**：回环地址（LM Studio/Ollama）走截图翻译时，截图助手自动用 **长边 1024、1x（不放大）**；云端视觉保持原来的 2x 与较大图。原因：本机实测 1920×1080 全图单张超过 100 秒、1280×720 约 35 秒，而 960～1024 长边只要几秒到十几秒。该逻辑在 `src/ocrtranslate.js` 的 `captureWindow()`，无需用户配置。

## 4. 本机实测（2026-12-18，RTX 3060 Laptop 6GB）

环境：RTX 3060 Laptop GPU（6144 MiB）、63.4GB 内存、LM Studio 0.4.31+1、`Qwen3-VL-4B-Instruct-Q4_K_M.gguf`；用 `lms load qwen/qwen3-vl-4b --gpu max -c 4096 --parallel 1 --ttl 600` 加载。

| 项目 | 结果 |
| --- | --- |
| 下载 | 约 3.33GB；本机约 73MB/s 完成 |
| 模型加载 | `lms load` 约 5.4 秒；`lms ps` 显示 3.33GB、context 4096、parallel 1、TTL 10 分钟 |
| 显存 | 加载前 GPU 已用约 2.3GB；加载后 5.9GB（剩约 0.1GB），Thermal/其它程序占用较多时很紧；`lms unload --all` 后回落到 2.3GB |
| 模型列表 | `/v1/models` 返回 `qwen/qwen3-vl-4b` 与 `text-embedding-nomic-embed-text-v1.5`；UI 会过滤 embedding |
| 连接测试图 640×200 | 直接模块测试首张约 2.4 秒；经 app `/api/ocrtl-vision/test` 的空闲后首张 **48.6 秒**、紧接着重测 **6.6 秒**（首次/空闲后首张波动大）；返回结构化结果，说明接口、图片输入与 JSON 解析链路可用 |
| 真实截图 1920×1080 全图 | **>100 秒 / 120 秒超时**，不可接受 → 已加本地 1024 长边限制 |
| 1280×720 全图 | 约 35.5 秒（预热后），仍偏慢 |
| 960×540 全图（预热后） | 约 9.3 秒（首张约 19.5 秒） |
| 中心 60%×40% 裁剪 → 1024×384 | 约 6.6–7.6 秒（预热后）；文字识别与翻译质量可用 |
| 中心裁剪 960×360 | 冷启动约 21 秒，预热后约 4.2 秒；同样内容质量略低于 1024 |
| 智能档「空结果」用例 | 全英文 UI 面板，约 7.6 秒，正确返回“未识别到可翻译文字” |
| 日文作者自述 | 960 全图时模型输出未翻译的日文（质量不合格）；中心裁剪 1024×384 时输出中文译文，但仍有少量误译/人名保留；说明小模型不是云端级别的完美替代 |
| 本地截图限制 | `captureWindow()` 本地回环模式实测输出 1024×576（原屏幕宽 1920），约 2.5 秒；证明本地自动长边 1024 生效 |
| 卸载后自动重载 | `lms unload --all` 后直接调用 `/api/ocrtl-vision/test`：LM Studio JIT 自动按默认参数(8192 ctx / parallel 4 / TTL 1h)重载并返回 OK，约 **34.5 秒**；说明智能卸载后无需手动 Load，下一次测试/截图会自动拉起（但首张会慢） |

质量说明：Qwen3-VL-4B-Instruct 对中文/日文正文和规则板的语义翻译整体明显好于旧的本地 tesseract；但它仍是 4B 本地量化模型，小字、复杂排版、人名和部分日文会有误译。**它是“可选、免费、离线”路线，不替代云端大模型**。测试图没有上传到任何云端服务；以上真实截图测试全部发往 `127.0.0.1:1234`。

## 5. 常见问题

- **「读取本机模型」报错 / connection refused**：先确认 LM Studio 左侧 `Model Server` 的 Status 是 Running，浏览器打开 `http://127.0.0.1:1234/v1/models` 能看到 JSON；接口地址必须是 `http://127.0.0.1:1234/v1`（带 `/v1`）。
- **读取不到模型**：确认模型下载完成且已 Load；LM Studio 里模型 ID 是 `qwen/qwen3-vl-4b`。第一次加载可能慢；加载后再点读取。
- **「没读到模型」**：模型可能还在加载/已卸载（Idle TTL 约 10 分钟自动卸载）；在 LM Studio 里重新 Load，或用 `lms ps` 确认。
- **测试视觉连接失败：视觉模型接口未配置**：检查接口地址和模型名都填了；模型名用“读取本机模型”点选。
- **很慢 / 超时**：看是否误用了 1280+ 全图或 8B/Thinking 模型；本程序对本地回环已自动限制长边 1024。首次/空闲后的第一张可能需要 20–50 秒（本机首次测试 48.6 秒），预热后约 5–15 秒；先点一次「测试视觉连接」预热，再截图。关闭其它占显存的程序；把视图对准文字多的区域（减少无关信息）。
- **显存不足 / 加载失败**：6GB 卡加载后仅剩约 0.1GB 余量（本机还有其它 GPU 程序）；先关掉占显存的程序（视频/浏览器/游戏），或改用 2B 模型，或不用本地模型。LM Studio 里点 **Eject** 或 `lms unload --all` 可释放显存。
- **Windows 上模型自动卸载**：LM Studio 的 Idle TTL 到期会卸载；实测卸载后下一次「测试视觉连接」/截图会由 JIT 自动重新加载（约 30–50 秒），也可在 LM Studio 里手动 Load 预热。不想开机自启服务：欢迎页/设置里关闭 `Start local LLM service on login`。
- **中文/日文翻不出来**：先用“翻译范围 = 全部内容”排除智能档把说明当装饰；仍不行换更清晰的图或云端模型。不要把本地 4B 当作和云端相同精度。
- **隐私**：填本机地址时，截图只会发往本机 LM Studio；本程序的 `aiPolicy` 只在回环地址允许无 Key 且不发送已保存的云端 Key。LM Studio 是第三方软件，其自身数据/遥测策略请自行确认。

## 6. 相关实现

- `src/ocrtranslate.js`：`listVisionModels()`、`testVisionConnection()`、`captureWindow()` 本地长边 1024 限制。
- `src/web/server.js`：`POST /api/ocrtl-vision/models`、`POST /api/ocrtl-vision/test`（均零级、只读/不落盘；模型列表只允许回环）。
- `src/web/public/index.html` + `app.js` + `lang.js`：本地视觉模型指引盒、三语文案与按钮接线。
- 门禁更新：`ROUTES-BASELINE`（2 条新路由）、`frontend-boot`（指引按钮/读取模型/测试连接）、`backend-flow`（拒绝云端模型列表、缺模型测试报错、不改已存配置）。
- 旧本地 OCR 退役记录见 `docs/DEV-NOTES.md` 467；本轮记录见 468。
