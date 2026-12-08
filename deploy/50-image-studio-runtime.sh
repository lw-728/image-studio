#!/bin/sh
# 生成前端运行时配置：/runtime-config.js
# 由 docker compose 的 environment 传入，容器重启即生效，无需重新构建镜像。
set -eu

OUT_FILE="/usr/share/nginx/html/runtime-config.js"

as_bool() {
  case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes|on) echo true ;;
    *) echo false ;;
  esac
}

HIDE_VIDEO="$(as_bool "${STUDIO_HIDE_VIDEO:-}")"
HIDE_UNLOCK="$(as_bool "${STUDIO_HIDE_PROMPT_UNLOCK:-}")"
LOCK_BASE="$(as_bool "${STUDIO_LOCK_BASE_URL:-}")"
BASE_URL="${STUDIO_BASE_URL:-https://api.aikun.chat}"

cat > "$OUT_FILE" <<EOF
/* 由容器启动脚本生成，请勿手改（改动会在容器重启时被覆盖） */
window.__IMAGE_STUDIO_CONFIG__ = {
  hideVideo: ${HIDE_VIDEO},
  hidePromptUnlock: ${HIDE_UNLOCK},
  lockBaseUrl: ${LOCK_BASE},
  baseUrl: "${BASE_URL}"
}
EOF

echo "[image-studio] runtime-config: hideVideo=${HIDE_VIDEO} hidePromptUnlock=${HIDE_UNLOCK} lockBaseUrl=${LOCK_BASE} baseUrl=${BASE_URL}"
