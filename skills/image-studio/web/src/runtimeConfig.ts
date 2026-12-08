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
}

/** 视频功能是否启用 */
export const videoEnabled = !studioConfig.hideVideo
/** 提示词解锁入口是否启用 */
export const promptUnlockEnabled = !studioConfig.hidePromptUnlock
