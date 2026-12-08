# AGENTS.md

给后续接手本项目的人 / AI Agent 看的说明。记录架构、改动、开关和踩过的坑。

---

## 1. 项目概览

`image-studio` 的客户化发行版：纯静态前端 + Nginx 容器，由平台自建网关（sub2api / `api.aikun.chat`）提供模型能力。

| 项 | 说明 |
| :-- | :-- |
| 前端 | Vue 3 + TypeScript + Vite，源码在 `skills/image-studio/web/` |
| 镜像 | 两阶段构建：`node:22-alpine` 打包 → `nginx:1.27-alpine` 托管 |
| 数据 | **全部存在客户浏览器 IndexedDB**，服务器不保存作品 |
| 网关 | 由 `STUDIO_BASE_URL` 锁定，客户只填自己的 API Key |
| 运行形态 | 单容器，`127.0.0.1:8765` → 容器 80，前置反向代理对外 |

设计原则：**能放在前端的不放服务端**。服务端只做静态托管和一次性的图片字节转发。

---

## 2. 运行时开关

前端启动时读取 `/runtime-config.js`（由容器启动脚本按环境变量生成），**改配置只需重启容器，不必重建镜像**。

| 变量 | 默认 | 作用 |
| :-- | :-- | :-- |
| `STUDIO_HIDE_VIDEO` | `false` | 隐藏视频页、归档视频条目、所有「转视频 / 首帧」入口 |
| `STUDIO_HIDE_PROMPT_UNLOCK` | `false` | 隐藏「解锁完整提示词」（原加密词库服务已移除） |
| `STUDIO_HIDE_PROMPTS` | `false` | 隐藏「提示词集」页面（数据已清空） |
| `STUDIO_HIDE_LOCAL_CLI` | `false` | 隐藏 Codex / Claude Code / Antigravity 本地联动 |
| `STUDIO_LOCK_BASE_URL` | `false` | 锁定网关地址，客户不可修改 |
| `STUDIO_BASE_URL` | `https://api.aikun.chat` | 锁定后强制使用的网关 |
| `STUDIO_PRESET_MODELS` | 空 | 未配置密钥时下拉展示的预置模型，逗号分隔，自动按图像/对话分类 |
| `STUDIO_IMAGE_TIMEOUT_SECONDS` | `180` | 生图单张最长等待秒数，超时自动中断（30–1800） |
| `STUDIO_DEFAULT_IMAGE_MODEL` | 空 | 平台默认生图模型；用户没手动选过时无条件生效 |

当前生产配置（`/opt/image-studio/.env`）：视频、提示词集、本地联动、解锁入口全部关闭，网关锁定，默认模型 `gpt-image-2.6-sunburst`。

生成逻辑在 `deploy/50-image-studio-runtime.sh`，输出 `window.__IMAGE_STUDIO_CONFIG__`；前端在 `src/runtimeConfig.ts` 读取并导出 `videoEnabled` / `presetModels` 等常量。

---

## 3. 数据模型

浏览器端 IndexedDB（`klong-prompt-studio`）：

- `images`：作品记录。关键字段 `archived_at`
- `jobs`：生成任务
- `connections`：密钥连接（`base_url` + `api_key`）
- `agent_sessions`：Agent 会话

### 画作舞台 vs 作品归档（方案 A）

两者是同一份数据的两个视图，靠 `archived_at` 区分：

```
生成 → archived_at = ''      → 画作舞台（待归档）
归档 → archived_at = 时间戳  → 作品归档（已归档）
```

- 舞台只显示未归档作品，提供单张「归档」与「全部归档」
- 归档页有 全部 / 待归档 / 已归档 三个筛选，已归档可「退回舞台」
- 删除仍是真删，两边同时消失
- **迁移**：没有 `archived_at` 字段的历史记录在 `galleryRecords()` 首次读取时写入 `archived_at = created_at`，视为已归档

接口：`/api/gallery?archive=all|pending|done`，`/api/gallery/action` 支持 `archive` / `unarchive`。

---

## 4. 关键实现

### 4.1 同源媒体代理（必需）

图片 CDN（`image.ai728.cloud`，Cloudflare）**不返回 `Access-Control-Allow-Origin`**，导致浏览器 `fetch` 读字节报 `Failed to fetch`、图片画进 canvas 后 `toBlob` 失败（画布空白）。

容器内 `deploy/nginx.conf` 提供 `/media-proxy?h=<host>&p=<path>[&q=<query>]`：

- 白名单只放行 `*.ai728.cloud` 与 `api.aikun.chat`，其余 403，避免变成开放代理
- `proxy_cache` 14 天 / 3G 上限，同一张图只回源一次
- 响应带 `Access-Control-Allow-Origin: *`，浏览器可安全读取

前端 `src/mediaProxy.ts`：展示用 `<img>` 直连 CDN（快），需要读字节时（参考图上传、下载、canvas 载图）才走代理。

**坑（已修）**：路径必须保留前导 `/`，用 `encodeURI` 而不是 `encodeURIComponent`，否则 `/` 变 `%2F`，代理返回 400。

### 4.2 交付方式

固定「跟随上游返回」，不发送 `response_format`：

- 上游返回 `url` → 浏览器经同源代理拉一次，转 blob 存本地（约等于本地 base64，但不膨胀）
- 上游返回 `b64_json` → 直接保存
- 服务器只转发，不落盘

### 4.3 生图中断

- 自动：单张请求超时 `min(客户端设置, STUDIO_IMAGE_TIMEOUT_SECONDS)`，默认 180 秒，超时中断并写明原因
- 手动：`POST /api/jobs/:id/cancel` → 中断该任务全部在途 `AbortController`，任务置 `cancelled`；已完成图片保留
- UI：停止按钮在「画作舞台」头部（**不要放表单底部，会被滚动区裁掉**）

### 4.4 模型选择

优先级：

```
用户手动选择（localStorage: image-studio:preferred-image-model:v2）
  > STUDIO_DEFAULT_IMAGE_MODEL
  > 内置顺序 gpt-image-2.6-sunburst → 2.6 → 2.5 → 2 → seedream-5.5 → nano-banana-pro
```

**坑（已修）**：原实现里 `syncSelectedModels()` 的 `exactHit` 分支会先命中旧值直接返回，导致只改优先顺序无效。

### 4.5 品牌与对外信息

- 标题与顶栏：`aikunAI生图工作台`；Agent 显示名：`aikunAI Agent`
- 图标（均为白底圆形，避免方块硬角）：
  - `public/logo.png` 整只吉祥物，透明底 512，用于触屏图标
  - `public/logo-mark.png` 整只吉祥物圆形版 256，用于 Agent 头像与消息头像
  - `public/logo-badge.png` 仅头部圆形版 128，用于顶栏 30px 小徽标与 favicon
- 已移除版本号、GitHub 图标、设置里的「关于」页
- 连接备注名不再从网关分组名自动填充（旧逻辑会把 `CodeX Pro` 之类内部代号暴露给客户）

---

## 5. 构建与部署

```bash
# 本地构建镜像
docker compose build

# 服务器升级
cd /opt/image-studio
sudo git pull --ff-only
sudo docker compose up -d --build

# 只改环境变量：不必重建
sudo docker compose up -d
```

Dockerfile 已拆分依赖层（先 `COPY package*.json` 再 `npm ci`），只改源码时构建约 10 秒。`nginx -t` 在构建期校验配置。

### 已知坑

1. **`deploy/40-image-studio-presets.sh` 会在启动时重写 `default.conf`**，把媒体代理冲掉。本项目未使用该功能，已从 Dockerfile 移除，文件保留备查。
2. HTML 已设 `Cache-Control: no-cache`，`/assets/` 强缓存 7 天（带哈希）。换版后普通刷新即可。
3. `npm ci` 偶发 `ECONNRESET`，已加 `fetch-retries 5`，失败重试构建即可。

---

## 6. 验证方式

- 配置注入：`curl -s https://<域名>/runtime-config.js`
- 媒体代理：`curl -sI "https://<域名>/media-proxy?h=image.ai728.cloud&p=/xxx.jpg"` → 200 + `X-Media-Cache: MISS/HIT`
- 产物校验：抓 `/assets/index-*.js`，grep 关键文案确认版本
- 无头渲染：本机 Edge `--headless=new --dump-dom`；**Edge 常驻时偶发空输出，改用 curl 抓 bundle 更稳**

---

## 7. 资源占用（实测）

`image-studio` 容器：CPU 0.00%、内存约 4.6 MiB、静态文件 1.1 MB、代理缓存近空。真正吃资源的是同机的 `sub2api-postgres`（约 378 MB）与 `sub2api`（约 86 MB）。

客户增长主要消耗**带宽**（首次拉图经代理转发），不消耗 CPU / 内存 / 磁盘。
