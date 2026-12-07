# 小恐龙多模态模型参考手册（图像 + 视频）

信息基准：小恐龙官方文档 <https://docs.klong.lat>（同步日期：2026-12-06）。实际可用模型以当前 API Key 的 `GET /v1/models` 返回列表及控制台分组授权为准。

---

## 一、图像生成与编辑模型 (`scripts/generate.py`)

| 模型 ID | 协议通道 | 核心能力与参数说明 |
| --- | --- | --- |
| `gpt-image-2.6` | OpenAI Images | 旗舰图像模型；支持文生图、多图参考编辑、`--mask` 局部蒙版重绘、`--output-format gif`（支持 `--frame-count`、`--frame-duration-ms`、`--gif-only` 多帧动图）与 `--output-format svg` 矢量输出 |
| `gpt-image-2` | OpenAI Images | GPT-Image 标准模型，兼顾构图与光影稳定性 |
| `gpt-image-2.5` | OpenAI Images | 与 `gpt-image-2` 同协议能力，适合日常插画与产品图 |
| `gpt-image-2.5-flare` | OpenAI Images | 官方渠道速度优先；支持 `quality=low/medium/high/xhigh/max` |
| `gpt-image-2.5-sunburst` | OpenAI Images | 官方渠道精度优先；支持 `quality=low/medium/high/xhigh/max` |
| `gpt-image-2-exact` / `gpt-image-2.5-exact` / `gpt-image-2.6-exact` | OpenAI Images | 精确像素尺寸后缀；边长 `64-4096`，总像素不超过 `4096×4096`，严格校正最终宽高 |
| `gpt-image-2-high` | OpenAI Images | 原生最高 4K；`quality=medium/high` |
| `gpt-image-2-vip` | OpenAI Images | 原生最高 4K；质量固定为 `medium` |
| `seedream-5.5` / `seedream-5.5-b` | OpenAI Images | 即梦 5.5 旗舰中文美学与中英文字体海报模型，支持 `1K / 2K / 4K` 与 12 种画幅比例 |
| `seedream-5.0-pro` | OpenAI Images | 即梦 5.0 Pro 高清商业视觉与电商排版模型 |
| `grok-imagine-image-2.0` | OpenAI Images | xAI 创意视觉模型，支持最多 **14 张**参考图融合（`--input-image` 可重复传入） |
| `nano-banana-pro` / `nano-banana2` | OpenAI Images | 香蕉图像通道（NewAPI Images API），`size` 支持像素宽高、画幅比例或 `1K / 2K / 4K` |
| `gemini-3.1-flash-image-preview` | Gemini 原生 | 香蕉分组 `POST /v1beta/models/{model}:generateContent`；快速多轮改图 |
| `gemini-3-pro-image-preview` | Gemini 原生 | 香蕉分组 `POST /v1beta/models/{model}:generateContent`；高精细度多轮改图 |

### 图像调用规则与防断连约定

- **地址归一化**：连接地址支持填写服务根地址 `https://api.klong.lat` 或 `https://api.klong.lat/v1`，脚本会自动归一化，避免 `/v1/v1` 重复拼接。
- **OpenAI Images 通道**：调用 `POST /v1/images/generations`（纯文生图）或 `POST /v1/images/edits`（含参考图或蒙版），鉴权使用 `Authorization: Bearer <API_KEY>`。
- **Gemini 原生通道**：调用 `POST /v1beta/models/{model}:generateContent`，鉴权使用 `x-goog-api-key`；画幅比例与档位只放在 `generationConfig.imageConfig`，不发送 `response_format`。
- **多图并发与代理防断连**：本地 Clash / Nginx 节点常见 60s 空闲首包超时。`generate.py` 已内置底层 Socket TCP Keepalive（15s 心跳）与渐进式 `[partial_json]` 输出；调用 `gpt-image-*` 批量生成多张图时默认 `--concurrency 1` 逐张稳定出图，默认单次请求超时上限为 `600` 秒（支持 `--timeout` 与 `--retries` 自定义）。

---

## 二、视频生成、多模态参考、编辑与延长模型 (`scripts/generate_video.py`)

全系 **11 款视频模型**统一走异步任务链路（基准：`https://docs.klong.lat/docs/video/overview`）：
1. 创建任务：`POST /v1/videos`
2. 轮询状态：`GET /v1/videos/{id}`
3. 下载成片：`GET /v1/videos/{id}/content`（携带 `Authorization: Bearer <API_KEY>` 请求头）

| 模型 ID | 计费方式 | 时长范围 | 分辨率档位 | 多模态参考上限（图 / 视频 / 音频） | 专属参数与注意事项 |
| --- | --- | --- | --- | --- | --- |
| `seedance2.5` | 按秒 | `4-30s` | `480p` / `720p` / `1080p` / `4k` | `30 图 / 10 视频 / 10 音频`（合计 <= 50） | 提示词支持 `@图1`、`@视频1`、`@音频1`；支持 `task_mode=generate\|edit\|extend`；`1080p`/`4k` 不支持参考视频及 `edit`/`extend` |
| `seedance2.5-flash` | 按秒 | `4-30s` | `480p` / `720p` | `30 图 / 10 视频 / 10 音频`（合计 <= 50） | 30s 高速长镜头；支持 `task_mode=generate\|edit\|extend` |
| `seedance2.5-flash-fixed` | 按次一口价 | `4-30s` 同价 | `720p` | `10 图 / 5 视频 / 5 音频` + **`last_frame` 尾帧** | 按次固定计费；支持首尾帧过渡控制与 `edit`/`extend` |
| `seedance2.0` | 按秒 | `4-15s` | `480p` / `720p` / `1080p` / `4k` | `9 图 / 3 视频 / 3 音频`（合计 <= 12）+ **`last_frame` 尾帧** | 支持首尾帧精准过渡与最高 4K；`1080p`/`4k` 不支持参考视频及 `edit`/`extend` |
| `seedance2.0-fast` | 按秒 | `4-15s` | `480p` / `720p` | `9 图 / 3 视频 / 3 音频`（合计 <= 12） | 快速生成版；支持多参考与 `edit`/`extend` |
| `seedance2.0-mini` | 按秒 | `4-15s` | `480p` / `720p` | `9 图 / 3 视频 / 3 音频`（合计 <= 12） | 轻量高性价比版；支持多参考与 `edit`/`extend` |
| `grok-imagine-video-1.5` | 按秒 | `1-15s` | `480p` / `720p` / `1080p` | `14 图` + **`last_frame` 尾帧**（不支持参考视频/音频） | 1) 仅传单张首帧时 `prompt` 可留空且支持 `1080p`；<br>2) 传入尾帧或主体多参考图时分辨率最高自动收敛至 `720p` |
| `wan-3.0` | 按秒 | `2-30s` | `480p` / `720p` / `1080p` | `10 图 / 5 视频 / 5 音频` | 通义万相 3.0 全模态视频（参考视频/音频合计建议 <= 15s） |
| `magi2` | 按次一口价 | `4-30s` 同价 | `1080p` | `10 图 / 5 视频 / 5 音频` | MAGI-2 固定 1080P 长镜头按次一口价，支持图/视频/音频全模态参考 |
| `minimax-h3` | 按秒 | `3-15s` | `480p` / `768p` / `1088p` / `1440p` | `9 图 / 0 视频 / 3 音频` | 提示词支持 `<Picture 1>`、`<Audio 1>`；支持 `--style 1\|2\|3\|4`（`1/2` 文戏，`3/4` 武戏）与 `--seed` 随机种子 |
| `muse-video` | 按次一口价 | `1-30s`（默认 `6s`） | `720p` / `1080p` | `10 图 / 0 视频 / 0 音频` | 严格字段白名单；轮询自动检查 `muse_status`（`unknown`/`needs_review` 不盲目重提） |

### 视频参数强校验规则

- **多模态单字段约束**：当同一次请求同时包含图片、视频或音频多模态素材时，客户端与脚本自动统一组装为标准 `references: [{ "type": "image"|"video"|"audio", "source": "..." }]` 数组，避免 `reference_images` 与 `reference_videos` / `reference_audios` 多字段并存冲突。
- **`edit` / `extend` 编辑与续拍规则**：仅 `seedance*` 系列支持，且**必须且只能传入 1 段参考视频**（不可同时混传图片或音频），分辨率自动限制在 `720p` / `480p`。
- **`last_frame` 尾帧控制**：仅对 `seedance2.0`、`seedance2.5-flash-fixed` 与 `grok-imagine-video-1.5` 开放。
- **本地文件体积上限**：单张参考图 <= `30 MiB`、单段参考视频 <= `100 MiB`、单段参考音频 <= `20 MiB`，单次请求上传总计 <= `100 MiB`。默认轮询超时上限为 `900` 秒（15 分钟）。
