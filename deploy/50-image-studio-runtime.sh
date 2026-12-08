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

as_int() {
  raw="$(printf '%s' "${1:-}" | tr -d '[:space:]')"
  def="$2"
  lo="$3"
  hi="$4"
  case "$raw" in
    ''|*[!0-9]*) echo "$def" ;;
    *) if [ "$raw" -ge "$lo" ] && [ "$raw" -le "$hi" ]; then echo "$raw"; else echo "$def"; fi ;;
  esac
}

# 逗号分隔的模型清单 -> JSON 数组字符串
as_json_array() {
  printf '%s' "${1:-}" \
    | sed 's/,/\n/g; s/，/\n/g' \
    | sed 's/^[[:space:]]*//; s/[[:space:]]*$//' \
    | grep -v '^$' \
    | awk '{ gsub(/"/, ""); printf "%s\"%s\"", sep, $0; sep = ", " }'
}

HIDE_VIDEO="$(as_bool "${STUDIO_HIDE_VIDEO:-}")"
HIDE_UNLOCK="$(as_bool "${STUDIO_HIDE_PROMPT_UNLOCK:-}")"
HIDE_PROMPTS="$(as_bool "${STUDIO_HIDE_PROMPTS:-}")"
HIDE_LOCAL_CLI="$(as_bool "${STUDIO_HIDE_LOCAL_CLI:-}")"
LOCK_BASE="$(as_bool "${STUDIO_LOCK_BASE_URL:-}")"
BASE_URL="${STUDIO_BASE_URL:-https://api.aikun.chat}"
PRESET_MODELS="$(as_json_array "${STUDIO_PRESET_MODELS:-}")"
IMAGE_TIMEOUT="$(as_int "${STUDIO_IMAGE_TIMEOUT_SECONDS:-180}" 180 30 1800)"
DEFAULT_IMAGE_MODEL="$(printf '%s' "${STUDIO_DEFAULT_IMAGE_MODEL:-}" | tr -d '[:space:]')"

cat > "$OUT_FILE" <<EOF
/* 由容器启动脚本生成，请勿手改（改动会在容器重启时被覆盖） */
window.__IMAGE_STUDIO_CONFIG__ = {
  hideVideo: ${HIDE_VIDEO},
  hidePromptUnlock: ${HIDE_UNLOCK},
  hidePrompts: ${HIDE_PROMPTS},
  hideLocalCli: ${HIDE_LOCAL_CLI},
  lockBaseUrl: ${LOCK_BASE},
  baseUrl: "${BASE_URL}",
  presetModels: [${PRESET_MODELS}],
  imageTimeoutSeconds: ${IMAGE_TIMEOUT},
  defaultImageModel: "${DEFAULT_IMAGE_MODEL}"
}
EOF

echo "[image-studio] runtime-config: hideVideo=${HIDE_VIDEO} hidePromptUnlock=${HIDE_UNLOCK} hidePrompts=${HIDE_PROMPTS} hideLocalCli=${HIDE_LOCAL_CLI} lockBaseUrl=${LOCK_BASE} baseUrl=${BASE_URL} presetModels=[${PRESET_MODELS}] imageTimeout=${IMAGE_TIMEOUT}s defaultImageModel=${DEFAULT_IMAGE_MODEL}"
