# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder
WORKDIR /build
COPY skills/image-studio skills/image-studio
RUN cd skills/image-studio/web && npm ci && npm run build

FROM nginx:1.27-alpine
COPY --from=builder /build/skills/image-studio/assets/prompt-studio /usr/share/nginx/html
COPY deploy/40-image-studio-presets.sh /docker-entrypoint.d/40-image-studio-presets.sh
COPY deploy/50-image-studio-runtime.sh /docker-entrypoint.d/50-image-studio-runtime.sh
RUN chmod +x /docker-entrypoint.d/40-image-studio-presets.sh /docker-entrypoint.d/50-image-studio-runtime.sh
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
