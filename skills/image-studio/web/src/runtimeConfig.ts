/**
 * 运行时配置：由容器启动脚本按环境变量生成 /runtime-config.js 注入。
 * 静态构建产物里只保留默认值，改配置不需要重新构建前端。
 */
export type StudioRuntimeConfig = {
  /** 隐藏视频生成页面，以及作品归档里的视频条目 */
  hideVideo?: boolean
  /** 隐藏「解锁完整提示词」入口（需要网关提供 klong-prompt-pro 才能用） */
  hidePromptUnlock?: boolean
  /** 锁定网关地址，用户不能在设置里修改 */
  lockBaseUrl?: boolean
  /** 锁定时强制使用的网关地址 */
  baseUrl?: string
  /** 隐藏「提示词集」页面 */
  hidePrompts?: boolean
  /** 隐藏本地 CLI 联动（Codex / Claude Code / Antigravity） */
  hideLocalCli?: boolean
  /** 未配置密钥时用于展示的平台预置模型清单 */
  presetModels?: string[]
  /** 生图单张请求的最长等待秒数，超时自动中断（默认 180） */
  imageTimeoutSeconds?: number
  /** 平台指定的默认生图模型（用户未手动选择时生效） */
  defaultImageModel?: string
}

const truthy = (value: unknown): boolean =>
  value === true || value === 1 || /^(1|true|yes|on)$/i.test(String(value ?? '').trim())

const injected = (window as unknown as { __IMAGE_STUDIO_CONFIG__?: StudioRuntimeConfig })
  .__IMAGE_STUDIO_CONFIG__ || {}

export const studioConfig = {
  hideVideo: truthy(injected.hideVideo),
  hidePromptUnlock: truthy(injected.hidePromptUnlock),
  lockBaseUrl: truthy(injected.lockBaseUrl),
  baseUrl: String(injected.baseUrl || '').trim().replace(/\/+$/, ''),
  hidePrompts: truthy(injected.hidePrompts),
  hideLocalCli: truthy(injected.hideLocalCli),
  presetModels: Array.isArray(injected.presetModels)
    ? injected.presetModels.map((m) => String(m || '').trim()).filter(Boolean)
    : [],
  defaultImageModel: String(injected.defaultImageModel || '').trim(),
  imageTimeoutSeconds: (() => {
    const raw = Number(injected.imageTimeoutSeconds)
    return Number.isFinite(raw) && raw >= 30 && raw <= 1800 ? Math.round(raw) : 180
  })(),
}

/** 视频功能是否启用 */
export const videoEnabled = !studioConfig.hideVideo
/** 提示词解锁入口是否启用 */
export const promptUnlockEnabled = !studioConfig.hidePromptUnlock
/** 提示词集页面是否显示 */
export const promptGalleryEnabled = !studioConfig.hidePrompts
/** 本地 CLI 联动是否显示 */
export const localCliEnabled = !studioConfig.hideLocalCli
/** 平台预置模型（未配置密钥时展示） */
export const presetModels = studioConfig.presetModels
/** 生图单张最长等待秒数 */
export const imageTimeoutSeconds = studioConfig.imageTimeoutSeconds
/** 平台指定默认生图模型 */
export const defaultImageModel = studioConfig.defaultImageModel
