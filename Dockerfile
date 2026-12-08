# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder
WORKDIR /build

# 依赖层单独缓存：只改前端源码时不会重新 npm ci
COPY skills/image-studio/web/package.json skills/image-studio/web/package-lock.json ./skills/image-studio/web/
RUN cd skills/image-studio/web \
 && npm config set fetch-retries 5 fetch-retry-maxtimeout 120000 \
 && npm ci --no-audit --no-fund

COPY skills/image-studio skills/image-studio
RUN cd skills/image-studio/web && npm run build

FROM nginx:1.27-alpine
COPY --from=builder /build/skills/image-studio/assets/prompt-studio /usr/share/nginx/html
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
RUN mkdir -p /var/cache/nginx/media && chown -R nginx:nginx /var/cache/nginx
# 说明：deploy/40-image-studio-presets.sh（服务端预置通道）会在启动时重写 default.conf，
# 与内置的同源媒体代理冲突，本项目未使用该功能，故不安装。需要时再单独接入。
COPY deploy/50-image-studio-runtime.sh /docker-entrypoint.d/50-image-studio-runtime.sh
RUN chmod +x /docker-entrypoint.d/50-image-studio-runtime.sh \
 && nginx -t
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
