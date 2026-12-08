# 部署说明

## 服务器现状（69.165.75.6）

| 项 | 值 |
| :-- | :-- |
| 域名 | `studio.aikun.chat`（nginx + Let's Encrypt） |
| 反代 | `/etc/nginx/sites-available/studio.aikun.chat` → `127.0.0.1:8765` |
| 容器 | `image-studio`（原 `klong-studio` 镜像已停用） |
| 编排 | `/opt/image-studio/docker-compose.yml` |

nginx 侧已配置 `proxy_read_timeout 600s`、`proxy_buffering off`，适配长耗时生图与流式输出。

## 首次部署

```bash
cd /opt
git clone https://github.com/lw-728/image-studio.git
cd image-studio
sudo docker compose up -d --build
```

构建在容器内完成（`node:22-alpine` 编译前端 → `nginx:1.27-alpine` 托管静态产物），宿主机不需要 Node。

## 更新

```bash
cd /opt/image-studio
git pull
sudo docker compose up -d --build
```

## 回滚

原版容器保留在 `/opt/klong-studio`，可随时切回：

```bash
cd /opt/klong-studio && sudo docker compose up -d
cd /opt/image-studio && sudo docker compose stop
```

两者都占用 `127.0.0.1:8765`，不能同时运行。

## 环境变量

`/opt/image-studio/.env` 控制前端显示与网关锁定（改完 `docker compose up -d` 生效，无需重建镜像）：

```ini
STUDIO_HIDE_VIDEO=true
STUDIO_HIDE_PROMPT_UNLOCK=true
STUDIO_HIDE_PROMPTS=true
STUDIO_HIDE_LOCAL_CLI=true
STUDIO_LOCK_BASE_URL=true
STUDIO_BASE_URL=https://api.aikun.chat
STUDIO_PRESET_MODELS=auto,gpt-5.6-sol,gpt-6,gpt-6-astra,gpt-6-sol,gpt-6.1-sol,gpt-6.2-astra,gpt-6.2-sol,gpt-image-2,gpt-image-2.5,gpt-image-2.6,gpt-image-2.6-flare,gpt-image-2.6-sunburst
```

## 校验

```bash
curl -sI https://studio.aikun.chat | head -3
docker logs --tail 50 image-studio
```

## 注意

- 本仓库已关闭自动更新，升级只走 `git pull` + 重新构建
- 只改 `.env` 不需要重建镜像，`docker compose up -d` 会重新生成 `/runtime-config.js`
- 前端产物已入库；只改 `web/src` 而不重新构建，线上不会有变化
- 网关地址在页面「设置 → 连接」里配置，默认 `https://api.aikun.chat`
