---
name: klong-image
description: Launch Klong Studio (小恐龙工作台), deploy it via Docker/1Panel, browse curated prompt libraries, or generate and edit images (GPT Image 2/2.5/2.6 with GIF/SVG/Mask, Seedream 5.5, Grok Imagine 2.0, Nano Banana, Gemini) and videos (all 11 models including Seedance 2.5/2.0, Grok Imagine Video 1.5, Wan 3.0, MAGI-2, MiniMax H3, Muse Video) through the Klong API.
---

# 小恐龙工作台 & 多模态创作 Skill (Klong Studio)

仓库地址：<https://github.com/yukkcat/klong-studio>  
在线工作台：<https://studio.klong.lat>  
接口文档：<https://docs.klong.lat>  
模型参数速查：[references/models.md](references/models.md)

> **安全准则**：严禁将真实 API Key 写入提示词正文、源码或 Git 提交记录。命令行脚本（`generate.py`、`generate_video.py`）与本地工作台（`prompt_studio.py`）自动共享 `~/.klong-image/settings.json` 中的已配置密钥与默认输出目录，也支持通过环境变量 `KLONG_API_KEY` 与 `KLONG_BASE_URL` 注入。

---

## 1. 启动本地工作台或服务器一键部署

- **当用户要求打开本地小恐龙工作台时**：
  先检查 `http://127.0.0.1:8765` 是否已在运行；若未运行，直接后台拉起：
  ```bash
  python3 <skill-dir>/scripts/prompt_studio.py
  ```
  支持 `--port <端口>` 自定义端口、`--output-dir <目录>` 指定共享作品目录、`--no-browser` 无头启动。本地模式原生支持自动发现并连接本机 **Codex**、**Claude Code / Claude Desktop** 与 **Google Antigravity (`agy`)**。

- **当用户要求在 Linux 服务器 / 1Panel 上部署或更新 Klong Studio 时**：
  优先使用仓库内置的一键脚本（详见仓库根目录 `docs/deploy.md`）：
  ```bash
  curl -fsSL https://raw.githubusercontent.com/yukkcat/klong-studio/main/deploy/install.sh \
    | bash -s -- install --mode docker --install-dir /opt/klong-studio --port 8765 --bind 127.0.0.1 --non-interactive
  ```
  配置 OpenResty / Nginx 反向代理时，务必设置 `proxy_read_timeout 600s;` 与 `proxy_send_timeout 600s;`。

---

## 2. 图像生成与编辑 (`scripts/generate.py`)

支持全系模型与协议自动路由（OpenAI Images `/v1/images/generations`、`/v1/images/edits` 与香蕉分组 Gemini `/v1beta/models/{model}:generateContent`）：
- **GPT Image 2 / 2.5 / 2.6**（`gpt-image-2.6` 支持 `--output-format gif` + `--frame-count` + `--frame-duration-ms` + `--gif-only`、`--output-format svg`，以及 `--mask` 蒙版局部重绘；`-exact` 后缀支持严格像素缩放）
- **Seedream 系列**（`seedream-5.5`、`seedream-5.5-b`、`seedream-5.0-pro`，支持 1K/2K/4K 与中英文排版）
- **Grok Imagine 2.0**（`grok-imagine-image-2.0`，支持最多 14 张参考图融合）
- **Nano Banana / Gemini 系列**（`nano-banana-pro`、`nano-banana2`、`gemini-3.1-flash-image-preview`、`gemini-3-pro-image-preview`）

```bash
# 查看当前密钥可用模型（自动区分图像 / 视频 / 对话分组）
python3 <skill-dir>/scripts/generate.py --list-models

# 文生图 / 多张出图
python3 <skill-dir>/scripts/generate.py \
  --model gpt-image-2.6 \
  --prompt "极简立体小恐龙图标，柔和棚拍布光" \
  --size 1024x1024 \
  --count 2 \
  --concurrency 1

# 参考图编辑与局部蒙版重绘
python3 <skill-dir>/scripts/generate.py \
  --model gpt-image-2.6 \
  --input-image source.png \
  --mask mask.png \
  --prompt "将画面背景替换为清晨雪山"
```

---

## 3. 视频生成、多模态参考、编辑与延长 (`scripts/generate_video.py`)

通过统一异步接口（`POST /v1/videos` -> 轮询 `/v1/videos/{id}` -> 下载 `/v1/videos/{id}/content`）完整对齐 `docs.klong.lat` 全站 **11 款视频模型**：
- **Seedance 全系 6 款**（`seedance2.5`、`seedance2.5-flash`、`seedance2.5-flash-fixed` 支持 `4-30s`；`seedance2.0`、`seedance2.0-fast`、`seedance2.0-mini` 支持 `4-15s`）：
  - 支持多模态参考：`--reference-image`（`2.5`/`2.5-flash` 最多 30 张，`2.5-flash-fixed` 10 张，`2.0*` 9 张）、`--reference-video`（`2.5`/`2.5-flash` 最多 10 段，`2.5-flash-fixed` 5 段，`2.0*` 3 段）、`--reference-audio`（同上），提示词可用 `@图1`、`@视频1`、`@音频1` 引用；
  - 支持 `--task-mode generate|edit|extend`（`edit` 视频编辑与 `extend` 续拍延长必须且只能传 1 段 `--reference-video`，自动适配 `720p`/`480p`）；
  - `seedance2.0` 与 `seedance2.5-flash-fixed` 支持 `--first-frame` + `--last-frame` 首尾帧精准控制；`seedance2.0` 与 `seedance2.5` 常规文/图/音频生成最高支持 `1080p` 与 `4k`。
- **Grok Imagine Video 1.5**（`grok-imagine-video-1.5`，`1-15s`）：支持首帧 + `--last-frame` 尾帧、最多 14 张 `--reference-image`（仅传单张首帧时提示词可省略且支持 `1080p`；传尾帧或多参考图最高 `720p`）。
- **Wan 3.0**（`wan-3.0`，`2-30s`，`480p/720p/1080p`）：支持最多 10 张 `--reference-image`、5 段 `--reference-video`、5 段 `--reference-audio`。
- **MAGI-2**（`magi2`，`4-30s`，固定 `1080p` 按次一口价）：支持最多 10 张 `--reference-image`、5 段 `--reference-video`、5 段 `--reference-audio`。
- **MiniMax H3**（`minimax-h3`，`3-15s`，`480p/768p/1088p/1440p`）：支持最多 9 张 `--reference-image` + 3 段 `--reference-audio`（提示词可用 `<Picture 1>`、`<Audio 1>` 引用）、`--style 1|2|3|4` 文戏/武戏风格与 `--seed` 随机种子。
- **Muse Video**（`muse-video`，`720p/1080p` 按次计费）：支持最多 10 张 `--reference-image`，自动检测 `muse_status` 防盲目重提。

所有媒体参数（`--reference-image`、`--reference-video`、`--reference-audio`、`--first-frame`、`--last-frame`）均直接支持 **本地文件路径**、**公网 HTTPS URL** 或 **Data URL**。

```bash
# 多模态参考（图 + 参考视频 + 参考音频）
python3 <skill-dir>/scripts/generate_video.py \
  --model seedance2.5 \
  --prompt "让 @图1 中的主角按照 @视频1 的运镜节奏行走，卡点贴合 @音频1" \
  --reference-image ./character.png \
  --reference-video ./camera_motion.mp4 \
  --reference-audio ./beat.mp3 \
  --seconds 8 \
  --resolution 720p \
  --aspect-ratio 16:9

# Seedance 视频续拍延长 (extend)
python3 <skill-dir>/scripts/generate_video.py \
  --model seedance2.5 \
  --task-mode extend \
  --reference-video ./source.mp4 \
  --prompt "沿用 @视频1 的画面风格与镜头运动，从结尾自然续拍 5 秒" \
  --seconds 5 \
  --resolution 720p
```

脚本会在 `stderr` 实时汇报排队与渲染进度，完成后在 `stdout` 输出结构化任务 JSON 并将 `.mp4` 归档至共享作品目录。

---

## 4. 云端加密提示词库检索与同款改写 (`scripts/prompt_skill.py`)

全量高分提示词库已通过 AES-256-GCM 加密托管于云端服务端，通过标准对话计费模型 `klong-prompt-pro`（`POST /v1/chat/completions`）按当前配置的 `KLONG_API_KEY` 鉴权并扣减额度：

```bash
# 按创作主题检索并合成专业生图提示词
python3 <skill-dir>/scripts/prompt_skill.py \
  --query "3D 毛绒盲盒小恐龙，柔和摄影棚布光，多角度表情包" \
  --media image

# 生成专业视频镜头运动与光影提示词
python3 <skill-dir>/scripts/prompt_skill.py \
  --query "赛博朋克雨夜霓虹街头滑板少年一镜到底跟拍" \
  --media video

# 解锁指定灵感橱窗卡片并在原风格基础上定制改写主体
python3 <skill-dir>/scripts/prompt_skill.py \
  --unlock "banana-prompt-quicker:c52427c7a1ca20a8" \
  --twist "将海报主角替换为透明机械质感的小恐龙"
```
