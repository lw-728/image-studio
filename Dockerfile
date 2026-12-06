# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder
WORKDIR /build
COPY skills/klong-image skills/klong-image
RUN cd skills/klong-image/web && npm ci && npm run build

FROM nginx:1.27-alpine
COPY --from=builder /build/skills/klong-image/assets/prompt-studio /usr/share/nginx/html
COPY deploy/docker-entrypoint-presets.sh /docker-entrypoint.d/40-klong-presets.sh
RUN chmod +x /docker-entrypoint.d/40-klong-presets.sh
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
