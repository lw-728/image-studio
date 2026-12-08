# image-studio

面向创作者与开发者的 AI 多智能体 + 图像生成 + 视频生成工作台。

本项目基于 [Klong Studio](https://github.com/yukkcat/klong-studio)（MIT）二次开发，保留原项目署名，行为与部署方式已按自有环境改造。

- 线上地址：<https://studio.aikun.chat>
- 默认网关：`https://api.aikun.chat`（可在「设置 → 连接」中改为任意 OpenAI 兼容地址）

---

## 能力

| 模块 | 说明 |
| :-- | :-- |
| 多智能体工作台 | 内置联网 Agent；本机模式可桥接 Codex / Claude Code / Antigravity，同步模型与思考档位 |
| 图像生成 | GPT Image 系列（含 GIF 多帧、SVG、Mask 蒙版）、Seedream、Grok Imagine、Nano Banana、Gemini |
| 视频生成 | Seedance 全系、Grok Video、Wan、MAGI-2、MiniMax H3、Muse Video，统一异步任务流 |
| 提示词画廊 | 本地内置提示词卡片，支持检索、分类筛选、参考图预览与一键带入 |


## 运行时开关（环境变量）

前端在容器启动时读取 `/runtime-config.js`，改开关只要重启容器，**不用重新构建镜像**。

| 变量 | 取值 | 作用 |
| :-- | :-- | :-- |
| `STUDIO_HIDE_VIDEO` | `true` / `false` | 隐藏「视频」页面，并从作品归档里剔除视频条目（功能本身保留，改回 `false` 即恢复） |
| `STUDIO_HIDE_PROMPT_UNLOCK` | `true` / `false` | 隐藏「解锁完整提示词」入口（原服务端的加密词库已移除，网关没提供 `klong-prompt-pro` 时建议开启） |
| `STUDIO_HIDE_PROMPTS` | `true` / `false` | 隐藏「提示词集」页面（当前库内容已清空） |
| `STUDIO_HIDE_LOCAL_CLI` | `true` / `false` | 隐藏本地 CLI 联动（Codex / Claude Code / Antigravity）及各入口 |
| `STUDIO_LOCK_BASE_URL` | `true` / `false` | 锁定接口地址，客户不能在设置里修改 |
| `STUDIO_BASE_URL` | URL | 锁定后强制使用的网关地址，默认 `https://api.aikun.chat` |
| `STUDIO_PRESET_MODELS` | 逗号分隔 | 客户未配置密钥时，下拉框里预置展示的平台模型清单 |
| `STUDIO_IMAGE_TIMEOUT_SECONDS` | `30`–`1800`，默认 `180` | 生图单张最长等待秒数，超时自动中断 |
| `STUDIO_DEFAULT_IMAGE_MODEL` | 模型 ID | 平台默认生图模型，用户未手动选择时无条件生效 |

在 `docker-compose.yml` 同目录放一个 `.env`：

```ini
STUDIO_HIDE_VIDEO=true
STUDIO_HIDE_PROMPT_UNLOCK=true
STUDIO_HIDE_PROMPTS=true
STUDIO_HIDE_LOCAL_CLI=true
STUDIO_LOCK_BASE_URL=true
STUDIO_BASE_URL=https://api.aikun.chat
STUDIO_PRESET_MODELS=gpt-image-2,gpt-image-2.5,gpt-image-2.6,gpt-6,gpt-6-sol
STUDIO_IMAGE_TIMEOUT_SECONDS=180
STUDIO_DEFAULT_IMAGE_MODEL=gpt-image-2.6-sunburst
```

改完 `docker compose up -d` 生效。

## 画作舞台与作品归档

生成的作品先进「画作舞台（待归档）」，手动归档后进入「作品归档」。两者是同一份数据的两种视图，靠 `archived_at` 区分；删除是真删，两边同步消失。历史作品首次读取时会被视为已归档。

## 更多

架构细节、改动记录与已知坑见 [AGENTS.md](./AGENTS.md)。

## 部署

服务器（Docker）：

```bash
git clone https://github.com/lw-728/image-studio.git
cd image-studio
docker compose up -d --build
```

默认监听 `127.0.0.1:8765`，前置 nginx 反代到域名即可；部署与回滚细节见 [docs/deploy.md](docs/deploy.md)。

本机（Python，无需 Node）：

```bash
python3 skills/image-studio/scripts/prompt_studio.py --port 8765
```

仅监听回环地址时可用，切勿直接暴露到公网。

## 前端开发

前端是 Vue 3 + Vite，**构建产物 `skills/image-studio/assets/prompt-studio` 已入库**。改动 `web/src` 后必须重新构建：

```bash
cd skills/image-studio/web
npm ci
npm run build
```

## 与上游的差异

- 移除上游自动更新器与「可更新」徽标，杜绝从上游拉取覆盖本地代码
- Docker 镜像改为本地 `build`，不再引用上游 `ghcr.io` 镜像
- 移除 `space.klong.lat` 无限画布联动、`docs.klong.lat` 外链、加密提示词库服务与上游部署脚本
- 品牌、默认网关、技能目录（`skills/image-studio`）按本仓库命名

上游补丁请按需挑选，不要整体合并：

```bash
git remote add upstream https://github.com/yukkcat/klong-studio.git
git fetch upstream --tags
git log --oneline main..upstream/main
git cherry-pick -x <commit>
```

## 协议

MIT，见 [LICENSE](LICENSE)。原始版权归 Klong Skills contributors 所有；本项目改造部分版权归 lw-728 所有。
