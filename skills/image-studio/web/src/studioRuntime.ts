import { openDB, type IDBPDatabase } from 'idb'
import JSZip from 'jszip'
import { studioConfig, imageTimeoutSeconds } from './runtimeConfig'
import { mediaFetchUrl } from './mediaProxy'
import {
  BUILTIN_VIDEO_SPECS,
  classifyModelKind,
  imageModelProtocol,
  inferDetectedGroups,
  isExactImageModel,
  isNanoBananaModel,
  modelQualityOptions,
  normalizeNanoBananaSize,
  partitionModels,
  updateDynamicModelCatalog,
  videoModelSpec,
  type CatalogModelEntry,
} from './imageModels'
import {
  IMAGE_RATIOS,
  IMAGE_RESOLUTIONS,
  constrainImageSizeValue,
  imageSizeFor,
  imageSizePreset,
  type ImageRatio,
  type ImageResolution,
} from './imageSizes'

export type RuntimeMode = 'local' | 'browser'

export interface StudioRuntime {
  readonly mode: RuntimeMode
  request(path: string, options?: RequestInit): Promise<any>
  archive(payload: Record<string, unknown>): Promise<Blob>
  promptPreview(item: { id: string; preview?: string }): string
  downloadUrl(url: string): string
  dispose(): void
}

type ServerPresetEntry = {
  id: string
  name: string
  proxy_base: string
  display_url: string
  allowed_models: string[]
  max_concurrency: number
}

type HydratedPreset = ServerPresetEntry & {
  default_model: string
  models: string[]
  video_models: string[]
  chat_models: string[]
  all_models: string[]
  detected_groups: string[]
  models_synced_at: string
}

type StoredConnection = {
  id: string
  name: string
  base_url: string
  default_model: string
  models: string[]
  video_models?: string[]
  chat_models?: string[]
  all_models?: string[]
  detected_groups?: string[]
  m2a_protocol?: boolean
  is_preset?: boolean
  max_concurrency?: number
  models_synced_at: string
  key_hint: string
  key_cipher?: ArrayBuffer
  key_iv?: Uint8Array
  created_at: string
}

type StoredImage = {
  id: string
  /** 归档时间；空字符串表示仍在画作舞台（未归档） */
  archived_at?: string
  media_type?: 'image' | 'video'
  is_reference_only?: boolean
  reference_ids?: string[]
  submitted_aspect_ratio?: string
  submitted_image_size?: string
  name: string
  bytes: number
  created_at: string
  blob: Blob
  prompt: string
  model: string
  protocol: string
  mode: string
  remote_url?: string
  resolution?: string
  aspect_ratio?: string
  seconds?: number
  connection_id?: string
  connection_name?: string
  width?: number
  height?: number
  duration_seconds?: number
  job_id: string
  batch_id?: string
  size?: string
  project_id?: string
  starred?: boolean
}

export type StoredProjectFolder = {
  id: string
  name: string
  created_at: string
  updated_at: string
}

type PromptLibrary = {
  items: Array<Record<string, any>>
  sources: Array<Record<string, any>>
  synced_at: string
  registry?: {
    url?: string
    revision?: string
    generated_at?: string
  }
}

const DB_NAME = 'klong-prompt-studio'
const DB_VERSION = 2
const DEFAULT_BASE_URL = 'https://api.aikun.chat'
const DEFAULT_MODEL = 'gpt-image-2'
const PROMPT_VAULT_MODEL = 'klong-prompt-pro'
const MAX_INPUT_IMAGES = 16
const MAX_INPUT_BYTES = 30 * 1024 * 1024
const INPUT_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
const encoder = new TextEncoder()
const decoder = new TextDecoder()

function nowIso() {
  return new Date().toISOString()
}

function randomId() {
  return crypto.randomUUID().replaceAll('-', '')
}

interface EphemeralMediaEntry {
  blob: Blob
  filename: string
  createdAt: number
}

const EPHEMERAL_MEDIA_TTL_MS = 30 * 60 * 1000
const ephemeralMediaStore = new Map<string, EphemeralMediaEntry>()

export function registerEphemeralMediaBlob(blob: Blob, filename = ''): string {
  const now = Date.now()
  for (const [key, item] of ephemeralMediaStore.entries()) {
    if (now - item.createdAt > EPHEMERAL_MEDIA_TTL_MS) ephemeralMediaStore.delete(key)
  }
  const fallbackName = blob instanceof File && blob.name ? blob.name : 'media.bin'
  const safeName = String(filename || fallbackName).trim().replace(/[^A-Za-z0-9._\-\u4e00-\u9fa5]/g, '_') || 'media.bin'
  const token = `blob-ref:${randomId()}`
  ephemeralMediaStore.set(token, { blob, filename: safeName, createdAt: now })
  return token
}

export function releaseEphemeralMediaRefs(values: Iterable<unknown>) {
  for (const val of values) {
    const token = String(val || '').trim()
    if (token.startsWith('blob-ref:')) ephemeralMediaStore.delete(token)
  }
}

export function deriveSmartJobTitle(prompt: unknown, customFilename: unknown = '', mediaType: 'image' | 'video' = 'image'): string {
  const rawName = String(customFilename || '').trim()
  const generic = new Set(['generated', 'video', 'image', 'output', 'agent-image', 'agent-video', '创作任务', '视频任务', '未命名任务'])
  const isAutoSlug = /^(generated|video|image|output|agent-image|agent-video)(?:[-_][A-Za-z0-9_-]+)+$/i.test(rawName)
  if (rawName && !generic.has(rawName.toLowerCase()) && !isAutoSlug && !/^(创作任务|视频任务|历史任务)\s+[A-Za-z0-9_-]+$/i.test(rawName)) {
    return rawName.slice(0, 48)
  }
  let txt = String(prompt || '').trim()
  txt = txt.replace(/(<Picture\s*\d+>|@图\d+|\*\*|`)/gi, ' ')
  txt = txt.replace(/^(请帮我|帮我|请|麻烦)?(生成|画|制作|创作|渲染|做)(一张|一幅|一个|一段|一组|只|个)?/u, '').trim()
  const firstClause = txt.split(/[\r\n，,。！？!?;；:：—|]+/)[0]?.replace(/\s+/g, ' ').trim() || ''
  if (firstClause) {
    return firstClause.length > 19 ? `${firstClause.slice(0, 18)}…` : firstClause
  }
  return mediaType === 'video' ? '首帧生视频' : '参考图创作'
}

function plainRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeInputImages(payload: Record<string, any>) {
  let values: unknown[]
  if ('input_images' in payload) {
    if (!Array.isArray(payload.input_images)) throw new Error('input_images 必须是数组')
    values = payload.input_images
  } else {
    values = payload.input_image ? [payload.input_image] : []
  }
  if (values.length > MAX_INPUT_IMAGES) throw new Error(`参考图片最多 ${MAX_INPUT_IMAGES} 张`)

  return values.map((value, index) => {
    if (typeof value !== 'string') throw new Error(`第 ${index + 1} 张参考图片不是有效的数据 URL`)
    const comma = value.indexOf(',')
    const header = comma >= 0 ? value.slice(0, comma).toLowerCase() : ''
    const data = comma >= 0 ? value.slice(comma + 1) : ''
    const mimeType = header.match(/^data:(image\/(?:png|jpeg|webp));base64$/)?.[1] || ''
    if (!INPUT_IMAGE_TYPES.has(mimeType) || !data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
      throw new Error(`第 ${index + 1} 张参考图片必须是 PNG、JPEG 或 WebP`)
    }
    const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
    const byteLength = Math.floor(data.length * 3 / 4) - padding
    if (byteLength <= 0 || byteLength > MAX_INPUT_BYTES) {
      throw new Error(`第 ${index + 1} 张参考图片不能超过 ${MAX_INPUT_BYTES / 1024 / 1024} MiB`)
    }
    return value
  })
}

function normalizeGeminiImageConfig(payload: Record<string, any>, size: string) {
  let aspectRatio = String(payload.aspect_ratio || '').trim()
  let imageSize = String(payload.image_size || '').trim().toUpperCase()
  if (aspectRatio.toLowerCase() === 'auto') aspectRatio = ''
  if (imageSize.toLowerCase() === 'auto') imageSize = ''
  if (aspectRatio && !IMAGE_RATIOS.slice(1).includes(aspectRatio as ImageRatio)) {
    throw new Error(`Gemini 不支持 aspect_ratio=${aspectRatio}`)
  }
  if (imageSize && !IMAGE_RESOLUTIONS.slice(1).includes(imageSize as ImageResolution)) {
    throw new Error(`Gemini 不支持 image_size=${imageSize}`)
  }
  const fallback = imageSizePreset(size)
  if (!aspectRatio && fallback.ratio !== 'auto') aspectRatio = fallback.ratio
  if (!imageSize && fallback.resolution !== 'auto') imageSize = fallback.resolution
  return { aspect_ratio: aspectRatio, image_size: imageSize }
}

function parsePromptVaultCompletion(rawContent: string, fallbackTitle = 'AI 定制提示词') {
  const text = String(rawContent || '').trim()
  const blockMatch = text.match(/```(?:klong-prompt|json)\s*([\s\S]*?)```/i)
  if (blockMatch) {
    try {
      const parsed = JSON.parse(blockMatch[1].trim())
      if (plainRecord(parsed) && typeof parsed.prompt === 'string' && parsed.prompt.trim()) {
        return {
          title: String(parsed.title || fallbackTitle).trim(),
          prompt: parsed.prompt.trim(),
          aspect_ratio: String(parsed.aspect_ratio || '').trim(),
          image_model: String(parsed.image_model || '').trim(),
          reference_image_urls: Array.isArray(parsed.reference_image_urls)
            ? parsed.reference_image_urls.map(String).filter((u) => /^https?:\/\//i.test(u))
            : [],
          explanation: text.replace(blockMatch[0], '').trim(),
        }
      }
    } catch {}
  }
  const cleanPrompt = text.replace(/^```[a-z-]*\n?/i, '').replace(/\n?```$/i, '').trim()
  return {
    title: fallbackTitle,
    prompt: cleanPrompt,
    aspect_ratio: '',
    image_model: '',
    reference_image_urls: [] as string[],
    explanation: '',
  }
}

function nonnegativeInteger(value: unknown, fallback = 0) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : fallback
}

function continuationState(job?: Record<string, any>) {
  if (!job) {
    const result = { requested: 0, succeeded: 0, failed: 0, duration_seconds: 0, images: [], failures: [], batches: [] }
    return { result, batches: [] as Array<Record<string, any>> }
  }
  const rawResult = job.result && typeof job.result === 'object' ? structuredClone(job.result) : {}
  const images = Array.isArray(rawResult.images) ? rawResult.images.map((image: any) => ({ ...image })) : []
  const failures = Array.isArray(rawResult.failures) ? rawResult.failures.map((failure: any) => ({ ...failure })) : []
  const requested = nonnegativeInteger(rawResult.requested, nonnegativeInteger(job.count, images.length + failures.length))
  const legacyBatchId = String(job.batch_id || `${job.id || 'legacy'}-initial`)
  images.forEach((image: Record<string, any>, index: number) => {
    image.index ||= index + 1
    image.batch_index ||= index + 1
    image.batch_id ||= legacyBatchId
    image.prompt ??= String(job.prompt || '')
    image.model ??= String(job.model || '')
    image.size ??= String(job.size || '')
    image.mode ??= String(rawResult.mode || job.mode || '')
    image.protocol ??= String(rawResult.protocol || job.protocol || '')
    image.connection_id ??= String(job.connection_id || '')
    image.connection_name ??= String(job.connection_name || '')
    image.created_at ??= String(job.completed_at || job.created_at || '')
  })
  let batches = Array.isArray(rawResult.batches) ? rawResult.batches.map((batch: any) => ({ ...batch })) : []
  if (!batches.length && (requested || images.length || failures.length)) {
    batches = [{
      id: legacyBatchId,
      status: String(job.status || 'completed'),
      created_at: String(job.created_at || ''),
      completed_at: String(job.completed_at || ''),
      prompt: String(job.prompt || ''),
      model: String(job.model || ''),
      size: String(job.size || ''),
      mode: String(rawResult.mode || job.mode || ''),
      protocol: String(rawResult.protocol || job.protocol || ''),
      connection_id: String(job.connection_id || ''),
      connection_name: String(job.connection_name || ''),
      count: requested,
      concurrency: nonnegativeInteger(job.concurrency, 1),
      succeeded: nonnegativeInteger(rawResult.succeeded, images.length),
      failed: nonnegativeInteger(rawResult.failed, failures.length),
      duration_seconds: Number(rawResult.duration_seconds || 0),
    }]
  }
  const result = {
    ...rawResult,
    requested,
    succeeded: nonnegativeInteger(rawResult.succeeded, images.length),
    failed: nonnegativeInteger(rawResult.failed, failures.length),
    duration_seconds: Number(rawResult.duration_seconds || 0),
    images,
    failures,
    batches,
  }
  delete result.current_batch
  return { result, batches }
}

function mergeGenerationBatch(
  previousResult: Record<string, any>,
  previousBatches: Array<Record<string, any>>,
  batch: Record<string, any>,
  batchResult: Record<string, any>,
  status: string,
) {
  const previousImages = Array.isArray(previousResult.images) ? previousResult.images.map((image: any) => ({ ...image })) : []
  const previousFailures = Array.isArray(previousResult.failures) ? previousResult.failures.map((failure: any) => ({ ...failure })) : []
  const offset = previousImages.reduce((maximum: number, image: any) => Math.max(maximum, nonnegativeInteger(image.index)), 0)
  const currentImages = (Array.isArray(batchResult.images) ? batchResult.images : []).map((rawImage: any, index: number) => ({
    ...rawImage,
    index: offset + index + 1,
    batch_index: nonnegativeInteger(rawImage.index, index + 1) || index + 1,
    batch_id: batch.id,
    prompt: batch.prompt,
    model: batch.model,
    size: batch.size,
    mode: batchResult.mode || batch.mode || '',
    protocol: batchResult.protocol || batch.protocol || '',
    connection_id: batch.connection_id || '',
    connection_name: batch.connection_name || '',
    created_at: rawImage.created_at || batch.completed_at || batch.created_at || '',
  }))
  const currentFailures = (Array.isArray(batchResult.failures) ? batchResult.failures : []).map((rawFailure: any, index: number) => ({
    ...rawFailure,
    index: nonnegativeInteger(rawFailure.index, index + 1) || index + 1,
    batch_id: batch.id,
  }))
  const currentSucceeded = nonnegativeInteger(batchResult.succeeded, currentImages.length)
  const currentFailed = nonnegativeInteger(batchResult.failed, currentFailures.length)
  const batchSummary = {
    ...batch,
    status,
    protocol: batchResult.protocol || batch.protocol || '',
    mode: batchResult.mode || batch.mode || '',
    succeeded: currentSucceeded,
    failed: currentFailed,
    duration_seconds: Number(batchResult.duration_seconds || 0),
  }
  return {
    protocol: batchResult.protocol || batch.protocol || previousResult.protocol || '',
    mode: batchResult.mode || batch.mode || previousResult.mode || '',
    model: batch.model,
    requested: nonnegativeInteger(previousResult.requested) + nonnegativeInteger(batch.count),
    concurrency: batch.concurrency || 1,
    succeeded: nonnegativeInteger(previousResult.succeeded, previousImages.length) + currentSucceeded,
    failed: nonnegativeInteger(previousResult.failed, previousFailures.length) + currentFailed,
    duration_seconds: Math.round((Number(previousResult.duration_seconds || 0) + Number(batchResult.duration_seconds || 0)) * 10) / 10,
    images: [...previousImages, ...currentImages],
    failures: [...previousFailures, ...currentFailures],
    batches: [...previousBatches.map((item) => ({ ...item })), batchSummary],
    current_batch: batchSummary,
  }
}

function parseBody(options: RequestInit) {
  if (!options.body) return {}
  if (typeof options.body !== 'string') throw new Error('浏览器运行时只接受 JSON 请求')
  return JSON.parse(options.body)
}

function isPresetProxyUrl(value: unknown): boolean {
  return String(value || '').trim().startsWith('/api/preset/')
}

function authHeaders(baseUrl: unknown, apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  if (isPresetProxyUrl(baseUrl)) {
    return { 'X-Klong-Preset': '1', ...extra }
  }
  return { Authorization: `Bearer ${apiKey}`, ...extra }
}

function geminiAuthHeaders(baseUrl: unknown, apiKey: string, extra: Record<string, string> = {}): Record<string, string> {
  if (isPresetProxyUrl(baseUrl)) {
    return { 'X-Klong-Preset': '1', ...extra }
  }
  const urlStr = String(baseUrl || '').toLowerCase()
  return {
    'x-goog-api-key': apiKey,
    ...(!urlStr.includes('googleapis.com') ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...extra,
  }
}

function authCredentials(baseUrl: unknown): RequestCredentials {
  return isPresetProxyUrl(baseUrl) ? 'same-origin' : 'omit'
}

function matchesAllowedModels(modelId: string, patterns: string[]): boolean {
  if (!patterns.length) return true
  const target = modelId.trim()
  if (!target) return false
  return patterns.some((rawPat) => {
    const pat = String(rawPat || '').trim()
    if (!pat) return false
    const regexStr = '^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'
    return new RegExp(regexStr, 'i').test(target)
  })
}

function cleanBaseUrl(value: unknown) {
  // 平台锁定网关：忽略用户填写的地址，强制走配置的入口
  if (studioConfig.lockBaseUrl && studioConfig.baseUrl) {
    return studioConfig.baseUrl.replace(/\/+$/, '')
  }
  const raw = String(value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '')
  if (isPresetProxyUrl(raw)) return raw
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error('API 地址格式不正确')
  }
  const localHttp = parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
  if (parsed.protocol !== 'https:' && !localHttp) throw new Error('API 地址必须使用 HTTPS；本机 localhost 可使用 HTTP')
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('API 地址不能包含账号、查询参数或片段')
  return raw.replace(/\/v1$/i, '')
}

function apiUrl(baseUrl: unknown, path: string) {
  if (!path.startsWith('/')) throw new Error('API endpoint path must start with /')
  return `${cleanBaseUrl(baseUrl)}${path}`
}

async function responseError(response: Response) {
  const bytes = new Uint8Array(await response.arrayBuffer())
  const contentType = response.headers.get('Content-Type') || ''
  const charset = contentType.match(/charset\s*=\s*["']?([^;\s"']+)/i)?.[1] || ''
  const encodings = Array.from(new Set([charset, 'utf-8', 'gb18030'].filter(Boolean)))
  let text = ''
  for (const encoding of encodings) {
    try {
      text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
      break
    } catch {}
  }
  if (!text) text = new TextDecoder('utf-8').decode(bytes)
  const body = (() => {
    try { return JSON.parse(text) } catch { return null }
  })()
  const message = body?.error?.message || body?.error || body?.message || `HTTP ${response.status}`
  return new Error(String(message === `HTTP ${response.status}` && text.trim() ? text.trim().slice(0, 1000) : message))
}

async function dataUrlToBlob(value: string) {
  const response = await fetch(value)
  return response.blob()
}

async function inputImageBlob(value: string, index: number) {
  const blob = await dataUrlToBlob(value)
  if (!INPUT_IMAGE_TYPES.has(blob.type) || !blob.size || blob.size > MAX_INPUT_BYTES) {
    throw new Error(`第 ${index + 1} 张参考图片无效或超过 ${MAX_INPUT_BYTES / 1024 / 1024} MiB`)
  }
  return blob
}

function httpUrl(value: unknown) {
  const raw = String(value || '').trim()
  try {
    const parsed = new URL(raw)
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : ''
  } catch {
    return ''
  }
}

type GeminiImageReference =
  | { kind: 'url'; url: string }
  | { kind: 'inline'; data: string; mimeType: string }

function geminiImageReference(data: any): GeminiImageReference | null {
  const candidates = Array.isArray(data?.candidates) ? data.candidates : []
  const parts = candidates.flatMap((candidate: any) => (
    Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []
  ))

  // Tier 1: Structured file_data.file_uri or inline_data.data
  for (const part of parts) {
    const file = part?.fileData || part?.file_data
    const url = httpUrl(file?.fileUri || file?.file_uri)
    if (url) return { kind: 'url', url }
    const inline = part?.inlineData || part?.inline_data
    if (inline?.data) {
      return {
        kind: 'inline',
        data: String(inline.data).replace(/\s+/g, ''),
        mimeType: String(inline.mimeType || inline.mime_type || 'image/png'),
      }
    }
  }

  // Tier 2 & 3: Markdown link or bare URL in text parts
  const markdownImage = /!\[[^\]]*\]\(\s*<?(https?:\/\/[^)\s>]+)>?\s*\)/i
  const bareUrl = /(https?:\/\/[^\s<>"')]+)/i
  for (const part of parts) {
    if (typeof part?.text !== 'string' || !part.text.trim()) continue
    const mdMatch = part.text.match(markdownImage)
    const mdUrl = httpUrl(mdMatch?.[1])
    if (mdUrl) return { kind: 'url', url: mdUrl }
    const rawMatch = part.text.match(bareUrl)
    const rawUrl = httpUrl(rawMatch?.[1]?.replace(/[.,;\]]+$/, ''))
    if (rawUrl) return { kind: 'url', url: rawUrl }
  }
  return null
}

function imageMimeFromBytes(bytes: Uint8Array, fallback = '') {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp'
  if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(String.fromCharCode(...bytes.slice(0, 6)))) return 'image/gif'
  if (bytes.length >= 5) {
    const head = decoder.decode(bytes.slice(0, Math.min(bytes.length, 256))).trimStart().toLowerCase()
    if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  }
  return fallback.startsWith('image/') ? fallback : 'image/png'
}

function blobFromBase64(value: string, mime = '') {
  const cleaned = value.replace(/\s+/g, '')
  const binary = atob(cleaned)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return new Blob([bytes], { type: imageMimeFromBytes(bytes, mime) })
}

async function imageDimensions(blob: Blob): Promise<{ width?: number; height?: number }> {
  try {
    const bitmap = await createImageBitmap(blob)
    const dimensions = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return dimensions
  } catch {
    return {}
  }
}

class LocalRuntime implements StudioRuntime {
  readonly mode = 'local' as const

  constructor(private token: string) {}

  private async refreshToken(): Promise<boolean> {
    try {
      const res = await fetch('/api/token', { cache: 'no-store' })
      if (res.ok) {
        const data = await res.json()
        if (data?.token) {
          this.token = String(data.token)
          return true
        }
      }
      const htmlRes = await fetch('/', { cache: 'no-store' })
      if (htmlRes.ok) {
        const html = await htmlRes.text()
        const matched = html.match(/name="klong-token"\s+content="([^"]+)"/i)
        if (matched?.[1] && matched[1] !== '__KLONG_TOKEN__') {
          this.token = matched[1]
          return true
        }
      }
    } catch {}
    return false
  }

  async request(path: string, options: RequestInit = {}, retried = false): Promise<any> {
    const response = await fetch(path, {
      ...options,
      headers: { ...(options.headers || {}), 'X-Studio-Token': this.token },
    })
    if (response.status === 403 && !retried && (await this.refreshToken())) {
      return this.request(path, options, true)
    }
    const ctype = (response.headers.get('Content-Type') || '').toLowerCase()
    if (!ctype.includes('application/json')) {
      if (!response.ok) throw await responseError(response)
      const rawText = await response.text()
      try {
        return JSON.parse(rawText)
      } catch {
        throw new Error('本地服务返回了非 JSON 响应，请刷新页面重试')
      }
    }
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
    return data
  }

  async archive(payload: Record<string, unknown>, retried = false): Promise<Blob> {
    const response = await fetch('/api/gallery/archive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Studio-Token': this.token },
      body: JSON.stringify(payload),
    })
    if (response.status === 403 && !retried && (await this.refreshToken())) {
      return this.archive(payload, true)
    }
    if (!response.ok) throw await responseError(response)
    return response.blob()
  }

  promptPreview(item: { id: string; preview?: string }) {
    return item.preview || `/api/preview?id=${encodeURIComponent(item.id)}`
  }

  downloadUrl(url: string) {
    return `${url}${url.includes('?') ? '&' : '?'}download=1`
  }

  dispose() {}
}

class BrowserRuntime implements StudioRuntime {
  readonly mode = 'browser' as const
  private db!: IDBPDatabase
  private promptLibrary?: PromptLibrary
  private readonly catalogCacheBySite = new Map<string, {
    base_url: string
    fetched_at: number
    groups: Record<string, string>
    group_ratios: Record<string, number>
    models: CatalogModelEntry[]
  }>()
  private presetsCache?: { fetched_at: number; items: HydratedPreset[] }
  private readonly objectUrls = new Map<string, string>()
  private readonly activeJobs = new Set<string>()
  /** 每个任务在途请求的 AbortController，用于手动停止 */
  private readonly jobControllers = new Map<string, Set<AbortController>>()
  private readonly cancelledJobs = new Set<string>()
  private readonly agentAborters = new Map<string, AbortController>()
  private readonly pendingApprovals = new Map<string, { sessionId: string; resolve: (val: any) => void }>()

  async initialize() {
    this.db = await openDB(DB_NAME, DB_VERSION, {
      upgrade(database) {
        if (!database.objectStoreNames.contains('settings')) database.createObjectStore('settings')
        if (!database.objectStoreNames.contains('connections')) database.createObjectStore('connections', { keyPath: 'id' })
        if (!database.objectStoreNames.contains('jobs')) database.createObjectStore('jobs', { keyPath: 'id' })
        if (!database.objectStoreNames.contains('images')) database.createObjectStore('images', { keyPath: 'id' })
        if (!database.objectStoreNames.contains('agent_sessions')) database.createObjectStore('agent_sessions', { keyPath: 'id' })
      },
    })
    await this.failInterruptedJobs()
    void navigator.storage?.persist?.().catch(() => false)
    await this.catalogSnapshot(false).catch(() => null)
    return this
  }

  dispose() {
    for (const url of this.objectUrls.values()) URL.revokeObjectURL(url)
    this.objectUrls.clear()
    this.db?.close()
  }

  promptPreview(item: { preview?: string }) {
    return item.preview || ''
  }

  downloadUrl(url: string) {
    return url
  }

  async request(path: string, options: RequestInit = {}) {
    const url = new URL(path, window.location.origin)
    const method = String(options.method || 'GET').toUpperCase()
    const payload = method === 'GET' ? {} : parseBody(options)

    if (method === 'GET' && url.pathname === '/api/health') return { ok: true, mode: 'browser' }
    if (url.pathname === '/api/agent/runtimes') {
      return {
        runtimes: this.browserAgentRuntimes(),
        setup_prompts: this.browserSetupPrompts(),
      }
    }
    if (method === 'GET' && url.pathname === '/api/catalog') {
      const qBase = String(url.searchParams.get('base_url') || '').trim()
      const qForce = url.searchParams.get('refresh') === '1'
      return this.catalogSnapshot(qForce, qBase)
    }
    if (method === 'POST' && url.pathname === '/api/catalog/sync') {
      return this.catalogSnapshot(true, String(payload.base_url || '').trim())
    }
    if (method === 'GET' && url.pathname === '/api/settings') return this.settingsSnapshot()
    if (method === 'POST' && url.pathname === '/api/settings/keyring') return this.setKeyringOptions(payload)
    if (method === 'GET' && url.pathname === '/api/storage') return this.storageSnapshot()
    if (method === 'POST' && url.pathname === '/api/storage') return this.storageAction(payload)
    if (method === 'GET' && url.pathname === '/api/projects') return this.projectsSnapshot()
    if (method === 'POST' && url.pathname === '/api/projects') return this.mutateProjects(payload)
    if (method === 'GET' && url.pathname === '/api/library') return this.librarySnapshot()
    if (method === 'GET' && url.pathname === '/api/prompts') return this.promptPage(url.searchParams)
    if (method === 'POST' && url.pathname === '/api/library/unlock') return this.unlockPromptViaChat(payload)
    if (method === 'POST' && url.pathname === '/api/refresh') return this.refreshLibrary()
    if (method === 'POST' && url.pathname === '/api/settings/test') return this.testConnection(payload)
    if (method === 'POST' && url.pathname === '/api/connections') return this.saveConnection('', payload)
    if (method === 'GET' && url.pathname === '/api/gallery') return this.galleryPage(url.searchParams)
    if (method === 'POST' && url.pathname === '/api/gallery/upload') return this.uploadGalleryImage(payload)
    if (method === 'POST' && url.pathname === '/api/gallery/action') return this.galleryAction(payload)
    if (method === 'GET' && url.pathname === '/api/jobs') return this.jobHistory(url.searchParams)
    if (method === 'POST' && url.pathname === '/api/jobs') return this.createJob(payload)
    const jobCancelMatch = url.pathname.match(/^\/api\/jobs\/([A-Za-z0-9_-]+)\/cancel$/)
    if (method === 'POST' && jobCancelMatch) return this.cancelJob({ job_id: jobCancelMatch[1] })
    if (method === 'GET' && url.pathname === '/api/agent/sessions') return this.agentSessions()
    if (method === 'POST' && url.pathname === '/api/agent/chat') return this.agentChat(payload)

    const agentMatch = url.pathname.match(/^\/api\/agent\/sessions\/([A-Za-z0-9_-]+)(?:\/(delete|cancel|approve))?$/)
    if (method === 'GET' && agentMatch && !agentMatch[2]) return this.getAgentSession(agentMatch[1])
    if (method === 'POST' && agentMatch?.[2] === 'delete') return this.deleteAgentSession(agentMatch[1])
    if (method === 'POST' && agentMatch?.[2] === 'cancel') return this.cancelAgentSession(agentMatch[1])
    if (method === 'POST' && agentMatch?.[2] === 'approve') return this.approveAgentSession(agentMatch[1], payload)

    const connectionMatch = url.pathname.match(/^\/api\/connections\/([A-Za-z0-9_-]+)(?:\/(activate|delete))?$/)
    if (method === 'POST' && connectionMatch) {
      const [, connectionId, action] = connectionMatch
      if (action === 'activate') return this.activateConnection(connectionId)
      if (action === 'delete') return this.deleteConnection(connectionId)
      return this.saveConnection(connectionId, payload)
    }
    const jobMatch = url.pathname.match(/^\/api\/jobs\/([A-Za-z0-9_-]+)(?:\/(delete))?$/)
    if (method === 'GET' && jobMatch && !jobMatch[2]) return this.getJob(jobMatch[1])
    if (method === 'POST' && jobMatch?.[2] === 'delete') return this.deleteJobHistory(jobMatch[1])

    throw new Error(`浏览器运行时不支持 ${method} ${url.pathname}`)
  }

  private async catalogSnapshot(force = false, requestedBaseUrl = '') {
    const stored = await this.db.getAll('connections') as StoredConnection[]
    const rawCandidate = requestedBaseUrl || stored[0]?.base_url || DEFAULT_BASE_URL
    const baseUrl = isPresetProxyUrl(rawCandidate) ? DEFAULT_BASE_URL : cleanBaseUrl(rawCandidate)
    const cached = this.catalogCacheBySite.get(baseUrl)
    if (cached && !force && Date.now() - cached.fetched_at < 3600_000) {
      return { ...cached, video_specs: BUILTIN_VIDEO_SPECS }
    }
    try {
      let resp: Response | null = null
      if (baseUrl === DEFAULT_BASE_URL) {
        try {
          const proxyResp = await fetch('/api/klong-pricing', { credentials: 'omit', headers: { Accept: 'application/json' } })
          if (proxyResp.ok && (proxyResp.headers.get('Content-Type') || '').toLowerCase().includes('json')) {
            resp = proxyResp
          }
        } catch {}
      }
      if (!resp) {
        resp = await fetch(`${baseUrl}/api/pricing`, { credentials: 'omit', headers: { Accept: 'application/json' } })
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const raw = await resp.json()
      const groups: Record<string, string> = {}
      if (plainRecord(raw?.usable_group)) {
        for (const [k, v] of Object.entries(raw.usable_group)) {
          if (k && k.toLowerCase() !== 'auto') groups[k.trim()] = String(v || '').trim()
        }
      }
      const group_ratios: Record<string, number> = {}
      if (plainRecord(raw?.group_ratio)) {
        for (const [k, v] of Object.entries(raw.group_ratio)) {
          const num = Number(v)
          if (k && Number.isFinite(num)) group_ratios[k.trim()] = num
        }
      }
      const models: CatalogModelEntry[] = []
      for (const item of Array.isArray(raw?.data) ? raw.data : []) {
        if (!plainRecord(item) || !item.model_name) continue
        const id = String(item.model_name).trim()
        const tags = String(item.tags || '').split(/[,，/]+/).map((s) => s.trim()).filter(Boolean)
        const endpoints = Array.isArray(item.supported_endpoint_types) ? item.supported_endpoint_types.map((s: any) => String(s).toLowerCase()) : []
        const enableGroups = Array.isArray(item.enable_groups) ? item.enable_groups.map((s: any) => String(s).trim()).filter(Boolean) : []
        for (const g of enableGroups) if (!(g in groups)) groups[g] = ''
        const desc = String(item.description || '').trim()
        const lowerId = id.toLowerCase()
        const textOnly = desc.includes('仅支持文本') || (lowerId.startsWith('gpt-') && !lowerId.startsWith('gpt-image-') && !endpoints.includes('image-generation'))
        const isVideo = tags.some((t) => t.includes('视频')) || enableGroups.some((g) => g.includes('视频')) || classifyModelKind(id) === 'video'
        const isImage = !isVideo && !textOnly && (tags.some((t) => t.includes('画图')) || endpoints.includes('image-generation') || classifyModelKind(id) === 'image')
        const kind = isVideo ? 'video' : isImage ? 'image' : 'chat'
        const forceOpenai = desc.toLowerCase().includes('仅支持 openai') || lowerId.includes('banana')
        const protocol = isVideo
          ? 'openai-video'
          : isImage
            ? (!forceOpenai && lowerId.startsWith('gemini-') ? 'gemini' : 'openai')
            : (endpoints.includes('anthropic') && !endpoints.includes('openai') ? 'anthropic' : 'openai')
        const variants = Array.isArray(item.billing_plugin_variants)
          ? item.billing_plugin_variants
              .filter((v: any) => plainRecord(v) && v.billing_expr)
              .slice(0, 4)
              .map((v: any) => ({
                plugin_key: String(v.plugin_key || '').trim(),
                plugin_name: String(v.plugin_name || '').trim(),
                billing_mode: String(v.billing_mode || '').trim(),
                billing_expr: String(v.billing_expr || '').trim(),
              }))
          : undefined
        models.push({
          id,
          kind,
          protocol,
          groups: enableGroups,
          endpoints,
          tags,
          description: String(item.description || '').trim(),
          quota_type: Number(item.quota_type || 0),
          model_price: Number(item.model_price || 0),
          model_ratio: Number(item.model_ratio || 0),
          completion_ratio: Number(item.completion_ratio || 0),
          billing_mode: String(item.billing_mode || '').trim(),
          billing_expr: String(item.billing_expr || '').trim(),
          ...(variants?.length ? { billing_plugin_variants: variants } : {}),
          ...(isVideo ? { video_spec: videoModelSpec(id) } : {}),
        })
      }
      updateDynamicModelCatalog(models)
      const entry = { base_url: baseUrl, fetched_at: Date.now(), groups, group_ratios, models }
      this.catalogCacheBySite.set(baseUrl, entry)
      return { ...entry, video_specs: BUILTIN_VIDEO_SPECS }
    } catch {
      const fallbackModels: CatalogModelEntry[] = Object.entries(BUILTIN_VIDEO_SPECS).map(([id, spec]) => ({
        id,
        kind: 'video',
        protocol: 'openai-video',
        groups: ['视频分组'],
        endpoints: ['openai'],
        tags: ['文生视频', '图生视频'],
        description: spec.label,
        video_spec: spec,
      }))
      return { base_url: baseUrl, fetched_at: 0, groups: {}, group_ratios: {}, models: fallbackModels, video_specs: BUILTIN_VIDEO_SPECS }
    }
  }

  async archive(payload: Record<string, unknown>) {
    const selected = await this.selectedImages(payload)
    const zip = new JSZip()
    const names = new Set<string>()
    for (const image of selected) {
      let name = image.name
      let sequence = 2
      while (names.has(name.toLocaleLowerCase())) {
        const dot = image.name.lastIndexOf('.')
        const stem = dot > 0 ? image.name.slice(0, dot) : image.name
        const suffix = dot > 0 ? image.name.slice(dot) : ''
        name = `${stem}-${sequence}${suffix}`
        sequence += 1
      }
      names.add(name.toLocaleLowerCase())
      zip.file(name, image.blob)
    }
    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  }

  private async cryptoKey() {
    let key = await this.db.get('settings', 'crypto-key') as CryptoKey | undefined
    if (!key) {
      key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
      await this.db.put('settings', key, 'crypto-key')
    }
    return key
  }

  private async encryptKey(value: string) {
    const key = await this.cryptoKey()
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(value))
    return { key_cipher: cipher, key_iv: iv, key_hint: `••••${value.slice(-4)}` }
  }

  private async decryptKey(connection: StoredConnection) {
    if (!connection.key_cipher || !connection.key_iv) return ''
    try {
      const key = await this.cryptoKey()
      const iv = new Uint8Array(connection.key_iv)
      const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, connection.key_cipher)
      return decoder.decode(clear)
    } catch {
      return ''
    }
  }

  private connectionPublic(connection: StoredConnection) {
    const configured = Boolean(connection.key_cipher && connection.key_iv)
    return {
      id: connection.id,
      name: connection.name,
      base_url: connection.base_url,
      default_model: connection.default_model,
      models: connection.models || [],
      video_models: connection.video_models || [],
      chat_models: connection.chat_models || [],
      all_models: connection.all_models || [],
      detected_groups: connection.detected_groups || [],
      m2a_protocol: Boolean(connection.m2a_protocol),
      models_synced_at: connection.models_synced_at || '',
      key_configured: configured,
      key_source: configured ? 'browser' : 'none',
      key_hint: configured ? connection.key_hint : '',
      persistent_secret_storage: true,
      readonly: false,
    }
  }

  private presetConnectionPublic(preset: HydratedPreset) {
    return {
      id: preset.id,
      name: preset.name,
      base_url: preset.display_url,
      default_model: preset.default_model,
      models: preset.models,
      video_models: preset.video_models,
      chat_models: preset.chat_models,
      all_models: preset.all_models,
      detected_groups: preset.detected_groups,
      m2a_protocol: false,
      models_synced_at: preset.models_synced_at,
      key_configured: preset.all_models.length > 0 || true,
      key_source: 'preset',
      key_hint: '官方内置',
      persistent_secret_storage: true,
      readonly: true,
      is_preset: true,
      max_concurrency: preset.max_concurrency,
    }
  }

  private async loadServerPresets(force = false): Promise<HydratedPreset[]> {
    if (!force && this.presetsCache && Date.now() - this.presetsCache.fetched_at < 900_000) {
      return this.presetsCache.items
    }
    let rawPresets: ServerPresetEntry[] = []
    try {
      const res = await fetch('/api/presets', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } })
      if (res.ok && (res.headers.get('Content-Type') || '').toLowerCase().includes('json')) {
        const body = await res.json()
        if (Array.isArray(body?.presets)) {
          rawPresets = body.presets
            .filter((p: any) => plainRecord(p) && p.id && p.proxy_base && isPresetProxyUrl(p.proxy_base))
            .map((p: any) => ({
              id: String(p.id).trim(),
              name: String(p.name || '官方福利').trim(),
              proxy_base: String(p.proxy_base).trim().replace(/\/+$/, ''),
              display_url: String(p.display_url || `${DEFAULT_BASE_URL} (服务端安全托管)`).trim(),
              allowed_models: Array.isArray(p.allowed_models) ? p.allowed_models.map((m: any) => String(m || '').trim()).filter(Boolean) : [],
              max_concurrency: Math.max(1, Math.min(8, Number(p.max_concurrency) || 1)),
            }))
        }
      }
    } catch {}

    if (!rawPresets.length) {
      this.presetsCache = { fetched_at: Date.now(), items: [] }
      return []
    }

    await this.catalogSnapshot(false).catch(() => null)
    const persistedMap = (!force ? (await this.db.get('settings', 'preset-models-v2') as Record<string, any> | undefined) : undefined) || {}
    const nextPersisted: Record<string, any> = {}

    const hydrated = await Promise.all(rawPresets.map(async (preset) => {
      const sig = `${preset.id}|${preset.proxy_base}|${preset.allowed_models.join(',')}`
      const cached = persistedMap[sig]
      if (!force && cached && typeof cached.ts === 'number' && Date.now() - cached.ts < 900_000 && Array.isArray(cached.all_models) && cached.all_models.length) {
        nextPersisted[sig] = cached
        return {
          ...preset,
          default_model: cached.default_model || cached.models?.[0] || cached.video_models?.[0] || cached.chat_models?.[0] || DEFAULT_MODEL,
          models: cached.models || [],
          video_models: cached.video_models || [],
          chat_models: cached.chat_models || [],
          all_models: cached.all_models || [],
          detected_groups: cached.detected_groups || [],
          models_synced_at: cached.models_synced_at || nowIso(),
        } as HydratedPreset
      }
      try {
        const bundle = await this.fetchModelsBundle(preset.proxy_base, '__PRESET__', preset.allowed_models)
        const syncedAt = nowIso()
        const defModel = bundle.image_models[0] || bundle.video_models[0] || bundle.chat_models[0] || bundle.all_models[0] || DEFAULT_MODEL
        const snapEntry = {
          ts: Date.now(),
          default_model: defModel,
          models: bundle.image_models,
          video_models: bundle.video_models,
          chat_models: bundle.chat_models,
          all_models: bundle.all_models,
          detected_groups: bundle.detected_groups,
          models_synced_at: syncedAt,
        }
        nextPersisted[sig] = snapEntry
        return { ...preset, ...snapEntry } as HydratedPreset
      } catch {
        const fallbackModels = preset.allowed_models.filter((m) => !m.includes('*'))
        const bundle = partitionModels(fallbackModels)
        return {
          ...preset,
          default_model: bundle.image_models[0] || bundle.video_models[0] || bundle.chat_models[0] || DEFAULT_MODEL,
          models: bundle.image_models,
          video_models: bundle.video_models,
          chat_models: bundle.chat_models,
          all_models: bundle.all_models,
          detected_groups: bundle.detected_groups,
          models_synced_at: '',
        } as HydratedPreset
      }
    }))

    await this.db.put('settings', nextPersisted, 'preset-models-v2').catch(() => null)
    this.presetsCache = { fetched_at: Date.now(), items: hydrated }
    return hydrated
  }

  private async setKeyringOptions(payload: Record<string, any>) {
    if ('auto_route_groups' in payload) {
      await this.db.put('settings', Boolean(payload.auto_route_groups), 'auto-route-groups')
    }
    return this.settingsSnapshot()
  }

  private async settingsSnapshot() {
    const stored = (await this.db.getAll('connections') as StoredConnection[])
      .sort((left, right) => left.created_at.localeCompare(right.created_at))

    for (const rec of stored) {
      const allIds = [...(rec.all_models || []), ...(rec.models || []), ...(rec.video_models || []), ...(rec.chat_models || [])]
      if (!allIds.length) continue
      const inferred = rec.detected_groups?.length ? rec.detected_groups : inferDetectedGroups(allIds)
      let dirty = false
      if (inferred.length && !(rec.detected_groups?.length)) {
        rec.detected_groups = inferred
        dirty = true
      }
      if (dirty) {
        await this.db.put('connections', rec)
      }
    }

    const userConnections = stored.map((connection) => this.connectionPublic(connection))
    const serverPresets = await this.loadServerPresets(false)
    const presetConnections = serverPresets.map((p) => this.presetConnectionPublic(p))
    // User's own keys always precede server presets so personal keys win priority routing
    const connections = [...userConnections, ...presetConnections]
    let activeId = String(await this.db.get('settings', 'active-connection-id') || '')
    const savedAutoRoute = await this.db.get('settings', 'auto-route-groups')
    const autoRoute = savedAutoRoute === undefined ? true : Boolean(savedAutoRoute)
    if (!connections.some((connection) => connection.id === activeId)) {
      activeId = (userConnections.find((c) => c.key_configured) || connections[0])?.id || ''
      if (activeId) await this.db.put('settings', activeId, 'active-connection-id')
    }
    const fallback = {
      id: '', name: '未配置', base_url: DEFAULT_BASE_URL, default_model: DEFAULT_MODEL,
      models: [], video_models: [], chat_models: [], all_models: [], detected_groups: [],
      m2a_protocol: false, models_synced_at: '', key_configured: false, key_source: 'none', key_hint: '',
      persistent_secret_storage: true, readonly: false,
    }
    const active = connections.find((connection) => connection.id === activeId) || fallback

    const image_models: string[] = []
    const video_models: string[] = []
    const chat_models: string[] = []
    const model_owners: Record<string, { id: string; name: string }> = {}
    for (const c of connections) {
      if (!c.key_configured) continue
      for (const m of c.models || []) {
        if (!image_models.includes(m)) image_models.push(m)
        model_owners[m] ||= { id: c.id, name: c.name }
      }
      for (const m of c.video_models || []) {
        if (!video_models.includes(m)) video_models.push(m)
        model_owners[m] ||= { id: c.id, name: c.name }
      }
      for (const m of c.chat_models || []) {
        if (!chat_models.includes(m)) chat_models.push(m)
        model_owners[m] ||= { id: c.id, name: c.name }
      }
    }

    return {
      schema_version: 3,
      runtime: 'browser',
      auto_route_groups: autoRoute,
      active_connection_id: activeId,
      active_connection: active,
      connections,
      keyring: { image_models, video_models, chat_models, model_owners },
      base_url: cleanBaseUrl(active.base_url),
      default_model: active.default_model,
      key_configured: active.key_configured,
      key_source: active.key_source,
      key_hint: active.key_hint,
      persistent_secret_storage: true,
      models: active.models,
    }
  }

  private async saveConnection(connectionId: string, payload: Record<string, any>) {
    if (connectionId.startsWith('preset-')) throw new Error('官方内置福利通道不可修改')
    const current = connectionId ? await this.db.get('connections', connectionId) as StoredConnection | undefined : undefined
    const name = String(payload.name || current?.name || '').trim()
    if (!name || name.length > 60) throw new Error('连接名称不能为空且不能超过 60 个字符')
    const defaultModel = String(payload.default_model || current?.default_model || DEFAULT_MODEL).trim()
    if (!defaultModel || defaultModel.length > 120) throw new Error('默认模型不能为空且不能超过 120 个字符')
    const uniq = (v: unknown, fb: string[] = []) => Array.isArray(v) ? [...new Set(v.map(String).filter(Boolean))] : fb
    const record: StoredConnection = {
      id: current?.id || randomId().slice(0, 12),
      name,
      base_url: cleanBaseUrl(payload.base_url || current?.base_url),
      default_model: defaultModel,
      models: uniq(payload.models, current?.models || []),
      video_models: uniq(payload.video_models, current?.video_models || []),
      chat_models: uniq(payload.chat_models, current?.chat_models || []),
      all_models: uniq(payload.all_models, current?.all_models || []),
      detected_groups: uniq(payload.detected_groups, current?.detected_groups || []),
      m2a_protocol: 'm2a_protocol' in payload ? Boolean(payload.m2a_protocol) : Boolean(current?.m2a_protocol),
      models_synced_at: Array.isArray(payload.models) || Array.isArray(payload.all_models) ? nowIso() : current?.models_synced_at || '',
      key_hint: current?.key_hint || '',
      key_cipher: current?.key_cipher,
      key_iv: current?.key_iv,
      created_at: current?.created_at || nowIso(),
    }
    if (payload.clear_api_key) {
      delete record.key_cipher
      delete record.key_iv
      record.key_hint = ''
    } else if (String(payload.api_key || '').trim()) {
      Object.assign(record, await this.encryptKey(String(payload.api_key).trim()))
    }
    await this.db.put('connections', record)
    if (!connectionId || payload.activate) await this.db.put('settings', record.id, 'active-connection-id')
    return this.settingsSnapshot()
  }

  private async activateConnection(connectionId: string) {
    if (connectionId.startsWith('preset-')) {
      const presets = await this.loadServerPresets(false)
      if (!presets.some((p) => p.id === connectionId)) throw new Error('内置连接不存在')
      await this.db.put('settings', connectionId, 'active-connection-id')
      return this.settingsSnapshot()
    }
    const connection = await this.db.get('connections', connectionId)
    if (!connection) throw new Error('连接不存在')
    await this.db.put('settings', connectionId, 'active-connection-id')
    return this.settingsSnapshot()
  }

  private async deleteConnection(connectionId: string) {
    if (connectionId.startsWith('preset-')) throw new Error('官方内置福利通道不可删除')
    await this.db.delete('connections', connectionId)
    const activeId = await this.db.get('settings', 'active-connection-id')
    if (activeId === connectionId) await this.db.delete('settings', 'active-connection-id')
    return this.settingsSnapshot()
  }

  private presetToStoredConnection(preset: HydratedPreset): StoredConnection {
    return {
      id: preset.id,
      name: preset.name,
      base_url: preset.proxy_base,
      default_model: preset.default_model,
      models: preset.models,
      video_models: preset.video_models,
      chat_models: preset.chat_models,
      all_models: preset.all_models,
      detected_groups: preset.detected_groups,
      m2a_protocol: false,
      is_preset: true,
      max_concurrency: preset.max_concurrency,
      models_synced_at: preset.models_synced_at,
      key_hint: '官方内置',
      created_at: '',
    }
  }

  private async resolveConnection(connectionId: unknown, targetModel = '') {
    const stored = await this.db.getAll('connections') as StoredConnection[]
    const presets = (await this.loadServerPresets(false)).map((p) => this.presetToStoredConnection(p))
    const userReady = stored.filter((c) => Boolean(c.key_cipher && c.key_iv))
    const savedAutoRoute = await this.db.get('settings', 'auto-route-groups')
    const autoRoute = savedAutoRoute === undefined ? true : Boolean(savedAutoRoute)
    const explicitId = String(connectionId || '').trim()
    const activeId = explicitId || String(await this.db.get('settings', 'active-connection-id') || '')

    const allCandidates: StoredConnection[] = [...userReady, ...presets]
    let connection = allCandidates.find((item) => item.id === activeId)
    const lowerTarget = targetModel.trim().toLocaleLowerCase()
    const hasModel = (c: StoredConnection) => {
      const list = [...(c.all_models || []), ...(c.models || []), ...(c.video_models || []), ...(c.chat_models || [])]
      return list.some((m) => m.toLocaleLowerCase() === lowerTarget)
    }
    if (lowerTarget) {
      // If user did NOT force a specific connection (or autoRoute is on and current lacks targetModel),
      // always prefer user's own personal key first, then fall back to built-in server presets.
      const synced = Boolean(connection && ((connection.all_models && connection.all_models.length) || connection.models.length))
      if (!explicitId && connection?.is_preset) {
        const personalMatch = userReady.find((c) => hasModel(c))
        if (personalMatch) connection = personalMatch
      }
      if (autoRoute && (!connection || (synced && !hasModel(connection)))) {
        const matched = userReady.find((c) => hasModel(c)) || presets.find((c) => hasModel(c))
        if (matched) connection = matched
      }
    }
    if (!connection) connection = userReady[0] || presets[0]
    if (!connection) throw new Error('请先配置一个有效连接')
    if (connection.is_preset) {
      return { connection, apiKey: '__PRESET__' }
    }
    const apiKey = await this.decryptKey(connection)
    if (!apiKey) throw new Error('当前连接没有可用的 API Key')
    return { connection, apiKey }
  }

  private async fetchModelsBundle(baseUrl: string, apiKey: string, allowedPatterns: string[] = []) {
    await this.catalogSnapshot(false)
    const response = await fetch(apiUrl(baseUrl, '/v1/models'), {
      headers: authHeaders(baseUrl, apiKey, { Accept: 'application/json' }),
      credentials: authCredentials(baseUrl),
    })
    if (!response.ok) throw await responseError(response)
    const data = await response.json()
    const raw = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : null
    if (!raw) throw new Error('模型接口响应中没有模型数组')
    const filtered = allowedPatterns.length
      ? raw.filter((item: any) => {
          const mid = String(typeof item === 'string' ? item : (item?.id || String(item?.name || '').replace(/^models\//i, '') || '')).trim()
          return mid && matchesAllowedModels(mid, allowedPatterns)
        })
      : raw
    return partitionModels(filtered)
  }

  private async testConnection(payload: Record<string, any>) {
    const connId = String(payload.connection_id || '').trim()
    if (connId.startsWith('preset-')) {
      const presets = await this.loadServerPresets(true)
      const hit = presets.find((p) => p.id === connId)
      if (!hit) throw new Error('内置福利通道不存在')
      return {
        ok: true,
        models: hit.models,
        video_models: hit.video_models,
        chat_models: hit.chat_models,
        all_models: hit.all_models,
        detected_groups: hit.detected_groups,
        model_count: hit.models.length,
        total_model_count: hit.all_models.length,
        settings: await this.settingsSnapshot(),
      }
    }
    const current = connId ? await this.db.get('connections', connId) as StoredConnection | undefined : undefined
    const key = String(payload.api_key || '').trim() || (current ? await this.decryptKey(current) : '')
    if (!key) throw new Error('请填写 API Key')
    const bundle = await this.fetchModelsBundle(String(payload.base_url || current?.base_url || DEFAULT_BASE_URL), key)
    return {
      ok: true,
      models: bundle.image_models,
      video_models: bundle.video_models,
      chat_models: bundle.chat_models,
      all_models: bundle.all_models,
      detected_groups: bundle.detected_groups,
      model_count: bundle.image_models.length,
      total_model_count: bundle.all_models.length,
    }
  }

  private async storedProjectFolders(): Promise<StoredProjectFolder[]> {
    const raw = await this.db.get('settings', 'project-folders')
    if (!Array.isArray(raw)) return []
    return raw
      .filter((p) => plainRecord(p) && typeof p.id === 'string' && p.id !== 'default' && typeof p.name === 'string' && p.name.trim())
      .map((p) => ({
        id: String(p.id),
        name: String(p.name).trim().slice(0, 36),
        created_at: String(p.created_at || nowIso()),
        updated_at: String(p.updated_at || p.created_at || nowIso()),
      }))
  }

  private async activeProjectId(): Promise<string> {
    const saved = String(await this.db.get('settings', 'active-project-id') || 'default').trim()
    if (!saved || saved === 'default') return 'default'
    const folders = await this.storedProjectFolders()
    return folders.some((f) => f.id === saved) ? saved : 'default'
  }

  private async projectsSnapshot() {
    const folders = await this.storedProjectFolders()
    const activeId = await this.activeProjectId()
    const allImages = await this.db.getAll('images') as StoredImage[]
    const counts = new Map<string, { img: number; vid: number }>()
    for (const item of allImages) {
      if (item.is_reference_only) continue
      const pid = item.project_id && folders.some((f) => f.id === item.project_id) ? item.project_id : 'default'
      const cur = counts.get(pid) || { img: 0, vid: 0 }
      if (item.media_type === 'video') cur.vid += 1
      else cur.img += 1
      counts.set(pid, cur)
    }
    const defCounts = counts.get('default') || { img: 0, vid: 0 }
    const sorted = [...folders].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    return {
      active_project_id: activeId,
      items: [
        { id: 'default', name: '默认项目', created_at: '', updated_at: '', image_count: defCounts.img, video_count: defCounts.vid },
        ...sorted.map((f) => {
          const c = counts.get(f.id) || { img: 0, vid: 0 }
          return { ...f, image_count: c.img, video_count: c.vid }
        }),
      ],
    }
  }

  private async mutateProjects(payload: Record<string, any>) {
    const action = String(payload.action || '').trim()
    const folders = await this.storedProjectFolders()
    if (action === 'create') {
      const name = String(payload.name || '').trim().slice(0, 36)
      if (!name) throw new Error('请输入文件夹名称')
      const now = nowIso()
      const created: StoredProjectFolder = {
        id: `proj_${randomId().slice(0, 10)}`,
        name,
        created_at: now,
        updated_at: now,
      }
      folders.unshift(created)
      await this.db.put('settings', folders, 'project-folders')
      await this.db.put('settings', created.id, 'active-project-id')
      return { ...(await this.projectsSnapshot()), created }
    }
    if (action === 'select') {
      const targetId = String(payload.id || 'default').trim()
      if (targetId !== 'default' && !folders.some((f) => f.id === targetId)) {
        throw new Error('项目文件夹不存在')
      }
      await this.db.put('settings', targetId, 'active-project-id')
      return this.projectsSnapshot()
    }
    if (action === 'rename') {
      const targetId = String(payload.id || '').trim()
      const name = String(payload.name || '').trim().slice(0, 36)
      if (!targetId || targetId === 'default') throw new Error('默认项目不可重命名')
      if (!name) throw new Error('文件夹名称不能为空')
      const hit = folders.find((f) => f.id === targetId)
      if (!hit) throw new Error('项目文件夹不存在')
      hit.name = name
      hit.updated_at = nowIso()
      await this.db.put('settings', folders, 'project-folders')
      return this.projectsSnapshot()
    }
    if (action === 'delete') {
      const targetId = String(payload.id || '').trim()
      if (!targetId || targetId === 'default') throw new Error('默认项目不可移除')
      const nextFolders = folders.filter((f) => f.id !== targetId)
      await this.db.put('settings', nextFolders, 'project-folders')
      const allImages = await this.db.getAll('images') as StoredImage[]
      const affectedImgs = allImages.filter((i) => i.project_id === targetId)
      if (affectedImgs.length) {
        const tx = this.db.transaction('images', 'readwrite')
        for (const img of affectedImgs) {
          tx.store.put({ ...img, project_id: 'default' })
        }
        await tx.done
      }
      const allJobs = await this.db.getAll('jobs') as Array<Record<string, any>>
      const affectedJobs = allJobs.filter((j) => j.project_id === targetId)
      if (affectedJobs.length) {
        const jtx = this.db.transaction('jobs', 'readwrite')
        for (const j of affectedJobs) {
          jtx.store.put({ ...j, project_id: 'default' })
        }
        await jtx.done
      }
      if ((await this.activeProjectId()) === targetId) {
        await this.db.put('settings', 'default', 'active-project-id')
      }
      return this.projectsSnapshot()
    }
    throw new Error(`不支持的项目文件夹操作：${action}`)
  }

  private async loadPromptLibrary(force = false) {
    if (!force && this.promptLibrary) return this.promptLibrary
    const response = await fetch(new URL('prompt-showcase.json', document.baseURI), {
      cache: force ? 'reload' : 'default',
    })
    if (!response.ok) throw new Error(`提示词橱窗加载失败：HTTP ${response.status}`)
    const data = await response.json()
    if (!Array.isArray(data.items) || !Array.isArray(data.sources)) throw new Error('提示词橱窗格式不正确')
    const unlockedMap = (await this.db.get('settings', 'unlocked-prompts-v1') as Record<string, string> | undefined) || {}
    for (const item of data.items) {
      if (item?.id && unlockedMap[item.id]) {
        item.prompt = unlockedMap[item.id]
        item.locked = false
      }
    }
    this.promptLibrary = data
    return data as PromptLibrary
  }

  private async librarySnapshot() {
    const library = await this.loadPromptLibrary()
    return {
      sources: library.sources,
      syncing: false,
      synced_at: library.synced_at,
      prompt_count: library.items.length,
      encrypted_vault: true,
      skill_model: PROMPT_VAULT_MODEL,
      registry_revision: library.registry?.revision || 'vault-v1',
      registry_generated_at: library.registry?.generated_at || '',
    }
  }

  private async refreshLibrary() {
    await this.loadPromptLibrary(true)
    return { ok: true }
  }

  private async promptPage(params: URLSearchParams) {
    const library = await this.loadPromptLibrary()
    const offset = Math.max(0, Number(params.get('offset') || 0))
    const limit = Math.min(60, Math.max(1, Number(params.get('limit') || 24)))
    const keyword = String(params.get('keyword') || '').trim().toLocaleLowerCase()
    const source = String(params.get('source') || '')
    const category = String(params.get('category') || '')
    const sourceItems = library.items.filter((item) => !source || item.source_id === source)
    const categoryLabel = (item: Record<string, any>) => [item.category, item.sub_category]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
      .join(' / ')
    const categories = [...new Set(sourceItems.map(categoryLabel).filter(Boolean))]
      .sort((left, right) => String(left).localeCompare(String(right), 'zh-CN'))
    const items = sourceItems.filter((item) => {
      const itemCategory = categoryLabel(item)
      if (category && itemCategory !== category) return false
      if (!keyword) return true
      return ['title', 'prompt_teaser', 'prompt', 'category', 'sub_category', 'source_name']
        .map((field) => String(item[field] || ''))
        .concat(Array.isArray(item.tags) ? item.tags.map(String) : [])
        .join(' ')
        .toLocaleLowerCase()
        .includes(keyword)
    })
    return {
      items: items.slice(offset, offset + limit), total: items.length, offset, limit,
      has_more: offset + limit < items.length, categories, encrypted_vault: true,
    }
  }

  private async unlockPromptViaChat(payload: Record<string, any>) {
    const itemId = String(payload.item_id || '').trim()
    const query = String(payload.query || '').trim()
    const customTwist = String(payload.custom_twist || '').trim()
    const mediaType = String(payload.media_type || 'image') === 'video' ? 'video' : 'image'
    if (!itemId && !query) throw new Error('请选择一个提示词卡片或输入创作需求')

    const unlockedMap = (await this.db.get('settings', 'unlocked-prompts-v1') as Record<string, string> | undefined) || {}
    if (itemId && !customTwist && unlockedMap[itemId]) {
      const lib = await this.loadPromptLibrary()
      const hit = lib.items.find((x) => x.id === itemId)
      return {
        ok: true,
        cached: true,
        item_id: itemId,
        title: hit?.title || '已解锁提示词',
        prompt: unlockedMap[itemId],
        aspect_ratio: '',
        image_model: hit?.image_model || '',
        reference_image_urls: [],
        explanation: '已在本地会话解锁缓存，本次免重复扣费。',
        model_used: PROMPT_VAULT_MODEL,
      }
    }

    const { connection, apiKey } = await this.resolveConnection(payload.connection_id, PROMPT_VAULT_MODEL)
    const fallbackChatModel = connection.chat_models?.[0] || 'gpt-6-astra'
    const lib = await this.loadPromptLibrary().catch(() => null)
    const cardMeta = itemId && lib ? lib.items.find((x) => x.id === itemId) : null

    const userInstruction = itemId
      ? [
          `[PROMPT_ID:${itemId}]`,
          cardMeta?.title ? `参考卡片标题：${cardMeta.title}` : '',
          cardMeta?.category ? `风格分类：${cardMeta.category} / ${cardMeta.sub_category || ''}` : '',
          `目标载体：${mediaType === 'video' ? '视频运镜与画面提示词' : '高精度图像生成提示词'}`,
          customTwist ? `定制改写需求：${customTwist}` : '请解锁并返回该卡片的完整专业提示词。',
        ].filter(Boolean).join('\n')
      : [
          `[PROMPT_SKILL_SEARCH]`,
          `目标载体：${mediaType === 'video' ? '视频生成（含主体动作、景别推拉摇移与光影）' : '图像生成（含构图、材质、光影与细节）'}`,
          `创作意图：${query}`,
          customTwist ? `补充要求：${customTwist}` : '',
        ].filter(Boolean).join('\n')

    const callModel = async (targetModel: string) => {
      const res = await fetch(apiUrl(connection.base_url, '/v1/chat/completions'), {
        method: 'POST',
        headers: authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' }),
        credentials: authCredentials(connection.base_url),
        body: JSON.stringify({
          model: targetModel,
          stream: false,
          temperature: 0.4,
          messages: [
            {
              role: 'system',
              content: '你是image-studio 加密提示词库 Skill 引擎。请直接输出可直接用于 AI 生图/生视频的高质量完整提示词，并在末尾附带 ```klong-prompt {"title":"...","prompt":"...","aspect_ratio":"1:1"} ``` 结构块。严禁批量导出词库。',
            },
            { role: 'user', content: userInstruction },
          ],
        }),
      })
      if (!res.ok) throw await responseError(res)
      return res.json()
    }

    let respData: any
    let usedModel = PROMPT_VAULT_MODEL
    try {
      respData = await callModel(PROMPT_VAULT_MODEL)
    } catch (firstErr: any) {
      if (fallbackChatModel && fallbackChatModel.toLowerCase() !== PROMPT_VAULT_MODEL) {
        usedModel = fallbackChatModel
        respData = await callModel(fallbackChatModel)
      } else {
        throw firstErr
      }
    }

    const rawText = String(respData?.choices?.[0]?.message?.content || '').trim()
    if (!rawText) throw new Error('提示词服务未返回有效内容')
    const extracted = parsePromptVaultCompletion(rawText, cardMeta?.title || 'AI 定制提示词')

    if (itemId && !customTwist && extracted.prompt) {
      unlockedMap[itemId] = extracted.prompt
      await this.db.put('settings', unlockedMap, 'unlocked-prompts-v1').catch(() => null)
      if (cardMeta) {
        cardMeta.prompt = extracted.prompt
        cardMeta.locked = false
      }
    }

    return {
      ok: true,
      cached: false,
      item_id: itemId,
      ...extracted,
      model_used: usedModel,
      connection_name: connection.name,
      usage: respData?.usage || null,
    }
  }

  private async storageSnapshot() {
    const allImages = await this.db.getAll('images') as StoredImage[]
    const images = allImages.filter((i) => !i.is_reference_only)
    const estimate: StorageEstimate = await navigator.storage?.estimate?.().catch(() => ({})) || {}
    const persisted = await navigator.storage?.persisted?.().catch(() => false) || false
    const videoCount = images.filter((i) => i.media_type === 'video').length
    return {
      output_dir: '此浏览器 / image-studio 作品库',
      default_output_dir: '此浏览器 / image-studio 作品库',
      source: 'browser',
      locked: true,
      image_count: images.length,
      photo_count: images.length - videoCount,
      video_count: videoCount,
      total_bytes: images.reduce((sum, image) => sum + Number(image.bytes || image.blob?.size || 0), 0),
      browser_persisted: persisted,
      quota_bytes: Number(estimate.quota || 0),
      usage_bytes: Number(estimate.usage || 0),
    }
  }

  private async storageAction(payload: Record<string, any>) {
    if (payload.action === 'persist') {
      const persisted = await navigator.storage?.persist?.().catch(() => false) || false
      return { ...(await this.storageSnapshot()), browser_persisted: persisted }
    }
    if (payload.action === 'clear') {
      const transaction = this.db.transaction(['jobs', 'images'], 'readwrite')
      await Promise.all([transaction.objectStore('jobs').clear(), transaction.objectStore('images').clear(), transaction.done])
      for (const url of this.objectUrls.values()) URL.revokeObjectURL(url)
      this.objectUrls.clear()
      return this.storageSnapshot()
    }
    throw new Error('浏览器作品库不使用本地目录')
  }

  private async imageUrl(imageId: string) {
    const existing = this.objectUrls.get(imageId)
    if (existing) return existing
    const image = await this.db.get('images', imageId) as StoredImage | undefined
    if (!image) return ''
    if (!image.blob || !image.blob.size) return image.remote_url || ''
    const url = URL.createObjectURL(image.blob)
    this.objectUrls.set(imageId, url)
    return url
  }

  private async persistReferenceBlobs(blobs: Blob[]): Promise<string[]> {
    if (!blobs.length) return []
    const ids: string[] = []
    const createdAt = nowIso()
    for (let idx = 0; idx < blobs.length; idx += 1) {
      const blob = blobs[idx]
      const buf = await blob.arrayBuffer()
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buf))
      const hex = Array.from(digest.slice(0, 10)).map((b) => b.toString(16).padStart(2, '0')).join('')
      const id = `ref_${hex}`
      const existing = await this.db.get('images', id) as StoredImage | undefined
      if (!existing) {
        const ext = blob.type.includes('webp') ? '.webp' : blob.type.includes('jpeg') ? '.jpg' : '.png'
        await this.db.put('images', {
          id,
          media_type: 'image',
          is_reference_only: true,
          name: `参考图-${idx + 1}${ext}`,
          bytes: blob.size,
          created_at: createdAt,
          blob,
          prompt: '',
          model: '',
          protocol: '',
          mode: 'reference',
          job_id: '',
        } as StoredImage)
      }
      ids.push(id)
    }
    return ids
  }

  private async hydrateReferences(refIds: unknown): Promise<Array<{ id: string; name: string; url: string }>> {
    if (!Array.isArray(refIds) || !refIds.length) return []
    const out: Array<{ id: string; name: string; url: string }> = []
    for (let i = 0; i < refIds.length; i += 1) {
      const rid = String(refIds[i] || '').trim()
      if (!rid) continue
      const url = await this.imageUrl(rid)
      if (url) out.push({ id: rid, name: `参考图 ${out.length + 1}`, url })
    }
    return out
  }

  private imagePublic(image: StoredImage, url: string, references: Array<{ id: string; name: string; url: string }> = []) {
    const { blob: _blob, job_id: _jobId, is_reference_only: _refOnly, ...publicImage } = image
    return {
      ...publicImage,
      media_type: image.media_type || 'image',
      project_id: image.project_id || 'default',
      starred: Boolean(image.starred),
      relative_path: image.name,
      url,
      ...(references.length ? { references, reference_count: references.length } : {}),
    }
  }

  private async galleryRecords(
    keyword = '',
    mediaType = 'all',
    projectId = 'all',
    starredOnly = false,
    archive = 'all',
  ) {
    const value = keyword.trim().toLocaleLowerCase()
    const folders = await this.storedProjectFolders()
    const validIds = new Set(folders.map((f) => f.id))
    const images = await this.db.getAll('images') as StoredImage[]
    // 老数据迁移：没有 archived_at 字段的视为已归档，避免历史作品全部涌进画作舞台
    const legacy = images.filter((image) => image.archived_at === undefined)
    if (legacy.length) {
      await Promise.all(legacy.map((image) => this.db.put('images', { ...image, archived_at: image.created_at })))
      for (const image of legacy) image.archived_at = image.created_at
    }
    return images.filter((image) => {
      if (archive === 'pending' && image.archived_at) return false
      if (archive === 'done' && !image.archived_at) return false
      if (image.is_reference_only) return false
      const kind = image.media_type || 'image'
      if (mediaType === 'image' && kind !== 'image') return false
      if (mediaType === 'video' && kind !== 'video') return false
      if (starredOnly && !image.starred) return false
      const itemProj = image.project_id && validIds.has(image.project_id) ? image.project_id : 'default'
      if (projectId && projectId !== 'all' && itemProj !== projectId) return false
      return !value || `${image.name} ${image.prompt} ${image.model}`.toLocaleLowerCase().includes(value)
    })
  }

  private async galleryPage(params: URLSearchParams) {
    const offset = Math.max(0, Number(params.get('offset') || 0))
    const limit = Math.min(80, Math.max(1, Number(params.get('limit') || 24)))
    const sort = String(params.get('sort') || 'created_desc')
    const mediaType = String(params.get('media_type') || 'all')
    const projectId = String(params.get('project_id') || 'all')
    const starredOnly = params.get('starred') === '1' || params.get('starred') === 'true'
    const archive = String(params.get('archive') || 'all')
    const records = await this.galleryRecords(String(params.get('keyword') || ''), mediaType, projectId, starredOnly, archive)
    records.sort((left, right) => {
      let result = 0
      if (sort.startsWith('name_')) result = left.name.localeCompare(right.name, 'zh-CN')
      else if (sort.startsWith('size_')) result = left.bytes - right.bytes
      else result = left.created_at.localeCompare(right.created_at)
      return sort.endsWith('_desc') ? -result : result
    })
    const safeOffset = records.length && offset >= records.length ? Math.floor((records.length - 1) / limit) * limit : offset
    const pageRecords = records.slice(safeOffset, safeOffset + limit)
    const items = await Promise.all(pageRecords.map(async (image) => (
      this.imagePublic(image, await this.imageUrl(image.id), await this.hydrateReferences(image.reference_ids))
    )))
    return {
      items, total: records.length, offset: safeOffset, limit,
      page: Math.floor(safeOffset / limit) + 1,
      page_count: Math.max(1, Math.ceil(records.length / limit)),
      has_previous: safeOffset > 0,
      has_more: safeOffset + items.length < records.length,
      sort,
      media_type: mediaType,
      archive,
    }
  }

  private async selectedImages(payload: Record<string, any>) {
    const scope = String(payload.scope || 'ids')
    const mediaType = scope === 'query' ? String(payload.media_type || 'all') : 'all'
    const records = await this.galleryRecords(scope === 'query' ? String(payload.keyword || '') : '', mediaType)
    const ids = new Set(Array.isArray(payload.ids) ? payload.ids.map(String) : [])
    const excluded = new Set(Array.isArray(payload.exclude_ids) ? payload.exclude_ids.map(String) : [])
    const selected = scope === 'query' ? records.filter((image) => !excluded.has(image.id)) : records.filter((image) => ids.has(image.id))
    if (!selected.length) throw new Error('没有选中任何作品')
    if (selected.length > 1000) throw new Error('单次操作最多处理 1000 个作品')
    return selected
  }

  private async uploadGalleryImage(payload: Record<string, any>) {
    const dataUrl = String(payload.data_url || '').trim()
    if (!dataUrl.startsWith('data:image/')) throw new Error('仅支持上传 PNG、JPEG 或 WebP 图片')
    const resp = await fetch(dataUrl)
    const blob = await resp.blob()
    const id = randomId()
    const ext = blob.type === 'image/webp' ? '.webp' : blob.type === 'image/jpeg' ? '.jpg' : '.png'
    const rawName = String(payload.name || 'reference').replace(/\.[^.]+$/, '').slice(0, 40) || 'reference'
    const name = `${rawName}-${id.slice(0, 6)}${ext}`
    const createdAt = nowIso()
    const projectId = String(payload.project_id || await this.activeProjectId() || 'default')
    const record: StoredImage = {
      id,
      media_type: 'image',
      project_id: projectId,
      starred: false,
      name,
      bytes: blob.size,
      created_at: createdAt,
      blob,
      prompt: '',
      model: '',
      protocol: '',
      mode: 'upload',
      job_id: '',
    }
    await this.db.put('images', record)
    let url = this.objectUrls.get(id)
    if (!url) {
      url = URL.createObjectURL(blob)
      this.objectUrls.set(id, url)
    }
    return { id, media_type: 'image', project_id: projectId, starred: false, name, bytes: blob.size, created_at: createdAt, url }
  }

  private async galleryAction(payload: Record<string, any>) {
    const action = String(payload.action || '')
    if (action === 'star') {
      const images = await this.selectedImages(payload)
      const nextStar = payload.starred === undefined ? !images[0]?.starred : Boolean(payload.starred)
      const tx = this.db.transaction('images', 'readwrite')
      for (const img of images) {
        tx.store.put({ ...img, starred: nextStar })
      }
      await tx.done
      return { action: 'star', affected: images.length, starred: nextStar }
    }
    if (action === 'move_project') {
      const targetProj = String(payload.project_id || 'default').trim() || 'default'
      const images = await this.selectedImages(payload)
      const tx = this.db.transaction('images', 'readwrite')
      for (const img of images) {
        tx.store.put({ ...img, project_id: targetProj })
      }
      await tx.done
      return { action: 'move_project', affected: images.length, project_id: targetProj }
    }
    if (action === 'archive' || action === 'unarchive') {
      const images = await this.selectedImages(payload)
      const stamp = action === 'archive' ? nowIso() : ''
      const tx = this.db.transaction('images', 'readwrite')
      for (const img of images) {
        tx.store.put({ ...img, archived_at: stamp })
      }
      await tx.done
      return { action, affected: images.length, archived: action === 'archive' }
    }
    if (action !== 'delete') throw new Error('不支持的作品库操作')
    const images = await this.selectedImages(payload)
    const transaction = this.db.transaction('images', 'readwrite')
    for (const image of images) transaction.store.delete(image.id)
    await transaction.done
    for (const image of images) {
      const url = this.objectUrls.get(image.id)
      if (url) URL.revokeObjectURL(url)
      this.objectUrls.delete(image.id)
    }
    return { action: 'delete', affected: images.length, failed: 0, failures: [] }
  }

  private async failInterruptedJobs() {
    const jobs = await this.db.getAll('jobs') as Array<Record<string, any>>
    const interrupted = jobs.filter((job) => ['queued', 'running'].includes(job.status))
    if (interrupted.length) {
      const transaction = this.db.transaction('jobs', 'readwrite')
      for (const job of interrupted) {
        const completedAt = nowIso()
        transaction.store.put({
          ...job,
          status: 'failed',
          updated_at: completedAt,
          completed_at: completedAt,
          error: '页面在任务完成前关闭，浏览器无法继续后台生成。',
        })
      }
      await transaction.done
    }

    const sessions = await this.db.getAll('agent_sessions') as Array<Record<string, any>>
    const staleSessions = sessions.filter((s) => (
      ['running', 'awaiting_approval'].includes(String(s.status || ''))
      || (Array.isArray(s.messages) && s.messages.some((m: any) => m?.status === 'streaming'))
    ))
    if (staleSessions.length) {
      const sessTx = this.db.transaction('agent_sessions', 'readwrite')
      for (const s of staleSessions) {
        s.status = 'idle'
        s.updated_at = nowIso()
        for (const m of Array.isArray(s.messages) ? s.messages : []) {
          if (m?.status === 'streaming') {
            m.status = 'done'
            m.thinking_done = true
            if (!m.content && !(m.jobs?.length)) {
              m.content = '上次对话因页面刷新已中断，可重新发送或继续提问。'
            }
          }
          for (const tc of Array.isArray(m?.tool_calls) ? m.tool_calls : []) {
            if (tc?.status === 'running' || tc?.status === 'awaiting_approval') {
              tc.status = 'error'
              tc.output = tc.output || { error: '页面刷新中断了本次工具调用' }
            }
          }
        }
        sessTx.store.put(s)
      }
      await sessTx.done
    }
  }

  private async hydrateJob(job: Record<string, any>) {
    const result = job.result ? { ...job.result } : job.result
    const jobRefs = await this.hydrateReferences(job.reference_ids)
    if (result?.images) {
      result.images = await Promise.all(result.images.map(async (image: Record<string, any>) => {
        const itemRefs = Array.isArray(image.reference_ids) && image.reference_ids.length
          ? await this.hydrateReferences(image.reference_ids)
          : jobRefs
        return {
          ...image,
          url: image.id ? await this.imageUrl(image.id) : '',
          ...(itemRefs.length ? { references: itemRefs, reference_count: itemRefs.length } : {}),
        }
      }))
    }
    if (result?.videos) {
      result.videos = await Promise.all(result.videos.map(async (video: Record<string, any>) => ({
        ...video,
        url: video.id ? await this.imageUrl(video.id) : '',
      })))
    }
    return {
      ...job,
      result,
      references: jobRefs,
      reference_count: jobRefs.length,
    }
  }

  private summary(job: Record<string, any>) {
    const result = job.result || {}
    const mediaType = job.media_type || result.media_type || (result.videos?.length ? 'video' : 'image')
    const image = result.images?.[0]
    const video = result.videos?.[0]
    const refCount = Array.isArray(job.references)
      ? job.references.length
      : (Array.isArray(job.reference_ids) ? job.reference_ids.length : 0)
    return {
      id: job.id,
      media_type: mediaType,
      project_id: job.project_id || 'default',
      name: job.name,
      status: job.status,
      created_at: job.created_at,
      updated_at: job.updated_at || job.completed_at || job.created_at,
      completed_at: job.completed_at || '',
      model: job.model,
      prompt: String(job.prompt || '').slice(0, 140),
      full_prompt: String(job.prompt || ''),
      connection_id: job.connection_id,
      connection_name: job.connection_name,
      submitted_aspect_ratio: String(job.submitted_aspect_ratio || job.aspect_ratio || ''),
      submitted_image_size: String(job.submitted_image_size || job.image_size || ''),
      reference_count: refCount,
      count: result.requested || job.count,
      concurrency: job.concurrency,
      succeeded: result.succeeded || 0,
      failed: result.failed || 0,
      duration_seconds: result.duration_seconds || 0,
      thumbnail_url: image?.url || '',
      video_url: video?.url || '',
      error: String(job.error || '').slice(0, 240),
    }
  }

  private async jobHistory(params: URLSearchParams) {
    const limit = Math.min(100, Math.max(1, Number(params.get('limit') || 50)))
    const mediaType = String(params.get('media_type') || 'all')
    const projectId = String(params.get('project_id') || 'all')
    let jobs = await this.db.getAll('jobs') as Array<Record<string, any>>
    if (mediaType === 'image' || mediaType === 'video') {
      jobs = jobs.filter((j) => (j.media_type || 'image') === mediaType)
    }
    if (projectId && projectId !== 'all') {
      jobs = jobs.filter((j) => (j.project_id || 'default') === projectId)
    }
    jobs.sort((left, right) => String(right.updated_at || right.created_at).localeCompare(String(left.updated_at || left.created_at)))
    const hydrated = await Promise.all(jobs.slice(0, limit).map((job) => this.hydrateJob(job)))
    return { items: hydrated.map((job) => this.summary(job)), total: jobs.length }
  }

  private async getJob(jobId: string) {
    const job = await this.db.get('jobs', jobId) as Record<string, any> | undefined
    if (!job) throw new Error('任务不存在')
    return this.hydrateJob(job)
  }

  private async deleteJobHistory(jobId: string) {
    const job = await this.db.get('jobs', jobId) as Record<string, any> | undefined
    if (!job) throw new Error('任务不存在')
    if (this.activeJobs.has(jobId) || ['queued', 'running'].includes(String(job.status))) {
      throw new Error('生成中的任务不能删除')
    }
    await this.db.delete('jobs', jobId)
    return { id: jobId, deleted: true, images_preserved: true }
  }

  private async assertPresetConcurrencyAllowed() {
    if (!this.activeJobs.size) return
    for (const activeId of this.activeJobs) {
      const running = await this.db.get('jobs', activeId) as Record<string, any> | undefined
      if (!running || !['queued', 'running'].includes(String(running.status || ''))) continue
      const connId = String(running.connection_id || '')
      if (connId.startsWith('preset-') || running.is_preset) {
        throw new Error('免费体验通道同时仅限运行 1 个任务（单并发），请等待当前任务完成，或在右上角填入个人密钥解锁高并发与多模型并行')
      }
    }
  }

  private async createJob(payload: Record<string, any>): Promise<Record<string, any>> {
    const requestedKind = String(payload.media_type || '').toLowerCase()
    const model = String(payload.model || (requestedKind === 'video' ? 'seedance2.5' : DEFAULT_MODEL)).trim()
    const isVideo = requestedKind === 'video' || classifyModelKind(model) === 'video'
    if (isVideo) return this.createVideoJob(payload, model)

    const prompt = String(payload.prompt || '').trim()
    if (!prompt || prompt.length > 100_000) throw new Error('提示词不能为空且不能超过 100,000 个字符')
    const { connection } = await this.resolveConnection(payload.connection_id, model)
    if (connection.is_preset) {
      await this.assertPresetConcurrencyAllowed()
    }
    const rawCount = Number(payload.count || 1)
    const rawConcurrency = Number(payload.concurrency || 1)
    if (!Number.isInteger(rawCount) || rawCount < 1 || rawCount > 100 || !Number.isInteger(rawConcurrency) || rawConcurrency < 1 || rawConcurrency > rawCount) {
      throw new Error('生成数量必须为 1-100，并发数必须在 1 和生成数量之间')
    }
    const count = connection.is_preset ? Math.min(rawCount, 2) : rawCount
    const concurrency = connection.is_preset ? 1 : Math.min(rawConcurrency, count)
    const m2a = payload.protocol === 'm2a' || Boolean(connection.m2a_protocol)
    const modelProtocol = m2a ? 'm2a' : imageModelProtocol(model)
    if (!modelProtocol) throw new Error(`${model} 不是可识别的图片模型`)
    const quality = String(payload.quality || '')
    const supportedQualities = modelQualityOptions(model)
    if (quality && supportedQualities.length && !supportedQualities.includes(quality as any)) throw new Error(`${model} 不支持 quality=${quality}`)
    const requestedSize = String(payload.size || '')
    const size = isExactImageModel(model) || modelProtocol === 'gemini'
      ? requestedSize
      : isNanoBananaModel(model)
        ? normalizeNanoBananaSize(requestedSize)
        : constrainImageSizeValue(requestedSize)
    const geminiImageConfig = modelProtocol === 'gemini' || modelProtocol === 'm2a'
      ? normalizeGeminiImageConfig(payload, size)
      : { aspect_ratio: '', image_size: '' }
    const continueJobId = String(payload.continue_job_id || '').trim()
    const previousJob = continueJobId ? await this.db.get('jobs', continueJobId) as Record<string, any> | undefined : undefined
    const inputImages = normalizeInputImages(payload)
    let inputImageBlobs = await Promise.all(inputImages.map(inputImageBlob))
    let referenceIds: string[] = []
    if (inputImageBlobs.length) {
      referenceIds = await this.persistReferenceBlobs(inputImageBlobs)
    } else if (Array.isArray(payload.reference_asset_ids) && payload.reference_asset_ids.length) {
      const fromAssets: Blob[] = []
      for (const aid of payload.reference_asset_ids.slice(0, MAX_INPUT_IMAGES)) {
        const rec = await this.db.get('images', String(aid)) as StoredImage | undefined
        if (rec?.blob && rec.blob.size) {
          fromAssets.push(rec.blob)
          referenceIds.push(rec.id)
        }
      }
      inputImageBlobs = fromAssets
    } else if (previousJob && Array.isArray(previousJob.reference_ids) && previousJob.reference_ids.length) {
      const inheritedBlobs: Blob[] = []
      for (const rid of previousJob.reference_ids) {
        const rec = await this.db.get('images', String(rid)) as StoredImage | undefined
        if (rec?.blob && rec.blob.size) {
          inheritedBlobs.push(rec.blob)
          referenceIds.push(rec.id)
        }
      }
      inputImageBlobs = inheritedBlobs
    }
    const inferredPreset = imageSizePreset(requestedSize || size || 'auto')
    const submittedAspectRatio = String(
      payload.submitted_aspect_ratio
      || payload.aspect_ratio
      || geminiImageConfig.aspect_ratio
      || previousJob?.submitted_aspect_ratio
      || (inferredPreset.ratio !== 'auto' ? inferredPreset.ratio : '')
      || '',
    ).trim()
    const submittedImageSize = String(
      payload.submitted_image_size
      || payload.image_size
      || geminiImageConfig.image_size
      || previousJob?.submitted_image_size
      || (inferredPreset.resolution !== 'auto' ? inferredPreset.resolution : '')
      || '',
    ).trim()
    const normalizedInputDataUrls = inputImages.length
      ? inputImages
      : (inputImageBlobs.length ? await Promise.all(inputImageBlobs.map((b) => this.blobToDataUrl(b))) : [])
    const normalizedPayload: Record<string, any> = {
      ...payload,
      protocol: modelProtocol,
      size: modelProtocol === 'gemini' ? '' : size,
      ...geminiImageConfig,
      submitted_aspect_ratio: submittedAspectRatio,
      submitted_image_size: submittedImageSize,
      input_images: normalizedInputDataUrls,
      input_image_blobs: inputImageBlobs,
    }
    delete normalizedPayload.input_image
    const { result: previousResult, batches: previousBatches } = continuationState(previousJob)
    const createdAt = nowIso()
    const batch = {
      id: randomId().slice(0, 16),
      status: 'queued',
      created_at: createdAt,
      completed_at: '',
      prompt,
      model,
      size: normalizedPayload.size,
      ...geminiImageConfig,
      submitted_aspect_ratio: submittedAspectRatio,
      submitted_image_size: submittedImageSize,
      reference_ids: referenceIds,
      mode: inputImageBlobs.length ? 'image-to-image' : 'text-to-image',
      protocol: modelProtocol,
      connection_id: connection.id,
      connection_name: connection.name,
      count,
      concurrency,
    }
    const projectId = String(payload.project_id || previousJob?.project_id || await this.activeProjectId() || 'default')
    const job = {
      id: continueJobId || randomId().slice(0, 16),
      media_type: 'image',
      project_id: projectId,
      batch_id: batch.id,
      name: previousJob
        ? deriveSmartJobTitle(prompt, previousJob.name, 'image')
        : deriveSmartJobTitle(prompt, payload.filename, 'image'),
      status: 'queued',
      created_at: previousJob?.created_at || createdAt,
      updated_at: createdAt,
      completed_at: '',
      prompt,
      model,
      connection_id: connection.id,
      connection_name: connection.name,
      is_preset: Boolean(connection.is_preset),
      protocol: modelProtocol,
      mode: batch.mode,
      size: normalizedPayload.size,
      ...geminiImageConfig,
      submitted_aspect_ratio: submittedAspectRatio,
      submitted_image_size: submittedImageSize,
      reference_ids: referenceIds,
      count,
      concurrency,
      progress: [],
      result: mergeGenerationBatch(previousResult, previousBatches, batch, {}, 'queued'),
      error: '',
    }
    await this.db.put('jobs', job)
    this.activeJobs.add(job.id)
    void this.runJob(job.id, normalizedPayload, previousResult, previousBatches, batch).finally(() => this.activeJobs.delete(job.id))
    return this.hydrateJob(job)
  }

  private buildVideoSubmitBody(opts: {
    model: string
    prompt: string
    seconds: number
    resolution: string
    aspectRatio: string
    taskMode: string
    refImages: string[]
    refVideos: string[]
    refAudios: string[]
    lastFrame: string
    grokRefMode?: string
    style?: number
    seed?: number | null
  }): { body: Record<string, any>; effectiveRes: string; effectiveMode: string } {
    const spec = videoModelSpec(opts.model)
    const lowerModel = String(opts.model || '').toLowerCase()
    const isSeedance = lowerModel.startsWith('seedance')
    const effTaskMode = (isSeedance && ['generate', 'edit', 'extend'].includes(opts.taskMode)) ? opts.taskMode : 'generate'
    const safeLastFrame = spec.supports_last_frame ? String(opts.lastFrame || '').trim() : ''
    const refImages = opts.refImages || []
    const refVideos = opts.refVideos || []
    const refAudios = opts.refAudios || []

    const maxImgs = spec.max_reference_images ?? 10
    const maxVids = spec.max_reference_videos ?? 0
    const maxAuds = spec.max_reference_audios ?? 0
    const maxTotal = spec.max_total_references ?? 20

    if (refVideos.length && !spec.supports_reference_videos) {
      throw new Error(`模型 ${opts.model} 不支持参考视频（请改用 Seedance 系列、wan-3.0 或 magi2）`)
    }
    if (refAudios.length && !spec.supports_reference_audios) {
      throw new Error(`模型 ${opts.model} 不支持参考音频（请改用 Seedance 系列、wan-3.0、magi2 或 minimax-h3）`)
    }
    if (maxImgs && refImages.length > maxImgs) {
      throw new Error(`模型 ${opts.model} 最多支持 ${maxImgs} 张参考图片（当前传入 ${refImages.length} 张）`)
    }
    if (maxVids && refVideos.length > maxVids) {
      throw new Error(`模型 ${opts.model} 最多支持 ${maxVids} 段参考视频（当前传入 ${refVideos.length} 段）`)
    }
    if (maxAuds && refAudios.length > maxAuds) {
      throw new Error(`模型 ${opts.model} 最多支持 ${maxAuds} 段参考音频（当前传入 ${refAudios.length} 段）`)
    }
    if ((refImages.length + refVideos.length + refAudios.length) > maxTotal) {
      throw new Error(`模型 ${opts.model} 单次最多支持 ${maxTotal} 个多模态参考素材`)
    }

    let effectiveRes = String(opts.resolution || '720p').toLowerCase()
    if (isSeedance && (effTaskMode === 'edit' || effTaskMode === 'extend')) {
      if (refVideos.length !== 1 || refImages.length || refAudios.length || safeLastFrame) {
        throw new Error('Seedance 视频编辑与续拍延长模式必须且只能传入 1 段参考视频，不能同时混传图片或音频')
      }
      if (effectiveRes === '1080p' || effectiveRes === '4k') effectiveRes = '720p'
    } else if (isSeedance && refVideos.length && (effectiveRes === '1080p' || effectiveRes === '4k')) {
      effectiveRes = '720p'
    }

    const isGrok = lowerModel === 'grok-imagine-video-1.5'
    const grokRefMode = String(opts.grokRefMode || 'auto').toLowerCase()
    const grokSingleFirst = isGrok && refImages.length === 1 && !safeLastFrame && grokRefMode !== 'reference'
    if (isGrok && effectiveRes === '1080p' && (safeLastFrame || refImages.length > 1 || (refImages.length === 1 && grokRefMode === 'reference'))) {
      effectiveRes = '720p'
    }

    const cleanPrompt = String(opts.prompt || '').trim()
    if (!cleanPrompt && !grokSingleFirst) {
      throw new Error('请输入视频提示词（仅 grok-imagine-video-1.5 单张首帧模式可省略提示词）')
    }

    const body: Record<string, any> = {
      model: opts.model,
      ...(cleanPrompt ? { prompt: cleanPrompt } : {}),
      seconds: opts.seconds,
      resolution: effectiveRes,
      aspect_ratio: opts.aspectRatio,
    }

    if (lowerModel === 'muse-video') {
      if (refImages.length) body.reference_images = refImages
      return { body, effectiveRes, effectiveMode: refImages.length ? 'image-to-video' : 'text-to-video' }
    }

    if (lowerModel === 'minimax-h3') {
      const st = Number(opts.style || 0)
      if (st >= 1 && st <= 4) body.style = st
      if (opts.seed !== undefined && opts.seed !== null && Number.isInteger(Number(opts.seed)) && Number(opts.seed) >= 0 && Number(opts.seed) <= 2147483647) {
        body.seed = Number(opts.seed)
      }
      if (refImages.length) body.reference_images = refImages
      if (refAudios.length) body.reference_audios = refAudios
      const effectiveMode = (refImages.length && refAudios.length)
        ? 'reference-to-video'
        : refAudios.length
          ? 'audio-to-video'
          : refImages.length
            ? 'image-to-video'
            : 'text-to-video'
      return { body, effectiveRes, effectiveMode }
    }

    if (isGrok) {
      if (safeLastFrame) {
        body.last_frame = safeLastFrame
        if (refImages.length === 1) {
          body.input_reference = refImages[0]
        } else if (refImages.length > 1) {
          body.input_reference = refImages[0]
          body.reference_images = refImages.slice(1)
        }
      } else if (grokSingleFirst) {
        body.input_reference = refImages[0]
      } else if (refImages.length) {
        body.reference_images = refImages
      }
      return { body, effectiveRes, effectiveMode: (refImages.length || safeLastFrame) ? 'image-to-video' : 'text-to-video' }
    }

    if (isSeedance) {
      if (effTaskMode === 'edit' || effTaskMode === 'extend') {
        body.task_mode = effTaskMode
        body.references = [{ type: 'video', source: refVideos[0] }]
        return { body, effectiveRes, effectiveMode: effTaskMode }
      }
      if (safeLastFrame) {
        if (refVideos.length || refAudios.length) {
          throw new Error('使用尾帧（last_frame）过渡控制时不能同时混传参考视频或参考音频')
        }
        body.last_frame = safeLastFrame
        if (refImages.length === 1) {
          body.first_frame = refImages[0]
        } else if (refImages.length > 1) {
          throw new Error('Seedance 首尾帧过渡控制最多传入 1 张首帧图片 + 1 张尾帧图片')
        }
        return { body, effectiveRes, effectiveMode: 'image-to-video' }
      }
      if (refVideos.length || refAudios.length) {
        body.references = [
          ...refImages.map((source) => ({ type: 'image', role: 'reference', source })),
          ...refVideos.map((source) => ({ type: 'video', role: 'reference', source })),
          ...refAudios.map((source) => ({ type: 'audio', role: 'reference', source })),
        ]
        return { body, effectiveRes, effectiveMode: 'reference-to-video' }
      }
      if (refImages.length) {
        body.reference_images = refImages
        return { body, effectiveRes, effectiveMode: 'image-to-video' }
      }
      return { body, effectiveRes, effectiveMode: 'text-to-video' }
    }

    const activeModalities = (refImages.length ? 1 : 0) + (refVideos.length ? 1 : 0) + (refAudios.length ? 1 : 0)
    if (activeModalities >= 2) {
      body.references = [
        ...refImages.map((source) => ({ type: 'image', source })),
        ...refVideos.map((source) => ({ type: 'video', source })),
        ...refAudios.map((source) => ({ type: 'audio', source })),
      ]
      return { body, effectiveRes, effectiveMode: 'reference-to-video' }
    }
    if (refVideos.length) {
      body.reference_videos = refVideos
      return { body, effectiveRes, effectiveMode: 'reference-to-video' }
    }
    if (refAudios.length) {
      body.reference_audios = refAudios
      return { body, effectiveRes, effectiveMode: 'audio-to-video' }
    }
    if (refImages.length) {
      body.reference_images = refImages
      return { body, effectiveRes, effectiveMode: 'image-to-video' }
    }
    return { body, effectiveRes, effectiveMode: 'text-to-video' }
  }

  private parseDataUrlBlob(value: string, fallbackPrefix = 'item'): { blob: Blob; filename: string } | null {
    const raw = String(value || '').trim()
    if (raw.startsWith('blob-ref:')) {
      const hit = ephemeralMediaStore.get(raw)
      if (!hit) throw new Error('本地媒体文件句柄已失效，请重新选择文件后提交')
      return { blob: hit.blob, filename: hit.filename || `${fallbackPrefix}.bin` }
    }
    const match = raw.match(/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,([\s\S]+)$/i)
    if (!match) return null
    const mime = match[1].toLowerCase()
    const bin = atob(match[2].replace(/\s+/g, ''))
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
    let ext = 'bin'
    if (mime.includes('jpeg') || mime.includes('jpg')) ext = 'jpg'
    else if (mime.includes('webp')) ext = 'webp'
    else if (mime.includes('gif')) ext = 'gif'
    else if (mime.startsWith('image/')) ext = 'png'
    else if (mime.includes('quicktime')) ext = 'mov'
    else if (mime.includes('webm')) ext = 'webm'
    else if (mime.startsWith('video/')) ext = 'mp4'
    else if (mime.includes('wav')) ext = 'wav'
    else if (mime.includes('m4a') || mime === 'audio/mp4') ext = 'm4a'
    else if (mime.includes('aac')) ext = 'aac'
    else if (mime.includes('ogg')) ext = 'ogg'
    else if (mime.includes('flac')) ext = 'flac'
    else if (mime.startsWith('audio/')) ext = 'mp3'
    return {
      blob: new Blob([bytes], { type: mime }),
      filename: `${fallbackPrefix}.${ext}`,
    }
  }

  private async tryBuildVideoMultipartFormData(opts: {
    model: string
    prompt: string
    seconds: number
    effectiveRes: string
    aspectRatio: string
    taskMode: string
    refImages: string[]
    refVideos: string[]
    refAudios: string[]
    lastFrame: string
    grokRefMode?: string
    style?: number
    seed?: number | null
  }): Promise<FormData | null> {
    const allRefs = [...opts.refImages, ...opts.refVideos, ...opts.refAudios, ...(opts.lastFrame ? [opts.lastFrame] : [])]
    const hasBinaryMedia = allRefs.some((v) => {
      const s = String(v || '').trim().toLowerCase()
      return s.startsWith('data:') || s.startsWith('blob-ref:')
    })
    if (!hasBinaryMedia) return null

    const lowerModel = String(opts.model || '').toLowerCase()
    const isSeedance = lowerModel.startsWith('seedance')
    const isGrok = lowerModel === 'grok-imagine-video-1.5'
    const effTaskMode = (isSeedance && ['generate', 'edit', 'extend'].includes(opts.taskMode)) ? opts.taskMode : 'generate'
    const spec = videoModelSpec(opts.model)
    const safeLastFrame = spec.supports_last_frame ? String(opts.lastFrame || '').trim() : ''
    const grokRefMode = String(opts.grokRefMode || 'auto').toLowerCase()
    const grokSingleFirst = isGrok && opts.refImages.length === 1 && !safeLastFrame && grokRefMode !== 'reference'

    const form = new FormData()
    form.append('model', opts.model)
    const cleanPrompt = String(opts.prompt || '').trim()
    if (cleanPrompt) form.append('prompt', cleanPrompt)
    form.append('seconds', String(opts.seconds))
    form.append('resolution', opts.effectiveRes)
    form.append('aspect_ratio', opts.aspectRatio)

    if (isSeedance && (effTaskMode === 'edit' || effTaskMode === 'extend')) {
      form.append('task_mode', effTaskMode)
    }
    if (lowerModel === 'minimax-h3') {
      const st = Number(opts.style || 0)
      if (st >= 1 && st <= 4) form.append('style', String(st))
      if (opts.seed !== undefined && opts.seed !== null && Number.isInteger(Number(opts.seed)) && Number(opts.seed) >= 0 && Number(opts.seed) <= 2147483647) {
        form.append('seed', String(opts.seed))
      }
    }

    const appendMediaItem = async (field: string, val: string, prefix: string): Promise<boolean> => {
      const parsed = this.parseDataUrlBlob(val, prefix)
      if (parsed) {
        form.append(field, parsed.blob, parsed.filename)
        return true
      }
      if (/^https?:\/\//i.test(val)) {
        try {
          const ctrl = new AbortController()
          const timer = window.setTimeout(() => ctrl.abort(), 12000)
          const res = await fetch(val, { signal: ctrl.signal, credentials: 'omit' }).finally(() => window.clearTimeout(timer))
          if (res.ok) {
            const b = await res.blob()
            if (b.size > 0) {
              const ext = (b.type.split('/')[1] || 'bin').split(';')[0].replace(/[^a-z0-9]/gi, '') || 'bin'
              form.append(field, b, `${prefix}.${ext}`)
              return true
            }
          }
        } catch {}
        if (lowerModel === 'muse-video') return false
        form.append(field, val)
        return true
      }
      return false
    }

    if (lowerModel === 'muse-video') {
      for (let i = 0; i < opts.refImages.length; i += 1) {
        if (!(await appendMediaItem('input_reference', opts.refImages[i], `ref-image-${i + 1}`))) return null
      }
      return form
    }

    if (isGrok) {
      if (safeLastFrame) {
        if (!(await appendMediaItem('last_frame', safeLastFrame, 'last-frame'))) return null
        if (opts.refImages.length >= 1) {
          if (!(await appendMediaItem('input_reference', opts.refImages[0], 'first-frame'))) return null
        }
        for (let i = 1; i < opts.refImages.length; i += 1) {
          if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i}`))) return null
        }
      } else if (grokSingleFirst) {
        if (!(await appendMediaItem('input_reference', opts.refImages[0], 'first-frame'))) return null
      } else {
        for (let i = 0; i < opts.refImages.length; i += 1) {
          if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i + 1}`))) return null
        }
      }
      return form
    }

    if (isSeedance && (effTaskMode === 'edit' || effTaskMode === 'extend')) {
      if (!(await appendMediaItem('reference_videos', opts.refVideos[0], 'source-video'))) return null
      return form
    }

    if (isSeedance && safeLastFrame) {
      if (!(await appendMediaItem('last_frame', safeLastFrame, 'last-frame'))) return null
      if (opts.refImages.length === 1) {
        if (!(await appendMediaItem('first_frame', opts.refImages[0], 'first-frame'))) return null
      }
      return form
    }

    for (let i = 0; i < opts.refImages.length; i += 1) {
      if (!(await appendMediaItem('reference_images', opts.refImages[i], `ref-image-${i + 1}`))) return null
    }
    for (let i = 0; i < opts.refVideos.length; i += 1) {
      if (!(await appendMediaItem('reference_videos', opts.refVideos[i], `ref-video-${i + 1}`))) return null
    }
    for (let i = 0; i < opts.refAudios.length; i += 1) {
      if (!(await appendMediaItem('reference_audios', opts.refAudios[i], `ref-audio-${i + 1}`))) return null
    }
    return form
  }

  private async createVideoJob(payload: Record<string, any>, model: string) {
    const spec = videoModelSpec(model)
    const prompt = String(payload.prompt || '').trim()
    let lastFrame = String(payload.last_frame || '').trim()
    const internalBlobRefs: string[] = []
    if (!lastFrame && payload.last_frame_asset_id) {
      const lfAsset = await this.db.get('images', String(payload.last_frame_asset_id)) as StoredImage | undefined
      if (lfAsset?.blob) {
        lastFrame = registerEphemeralMediaBlob(lfAsset.blob, lfAsset.name || 'last-frame.png')
        internalBlobRefs.push(lastFrame)
      } else if (lfAsset?.remote_url) {
        lastFrame = lfAsset.remote_url
      }
    }
    const refs: string[] = []
    if (Array.isArray(payload.ordered_reference_images) && payload.ordered_reference_images.length) {
      for (const entry of payload.ordered_reference_images) {
        if (!plainRecord(entry)) continue
        const kindTag = String(entry.kind || '').toLowerCase()
        const rawVal = String(entry.value || '').trim()
        if (!rawVal) continue
        if (kindTag === 'asset') {
          const asset = await this.db.get('images', rawVal) as StoredImage | undefined
          if (!asset || asset.media_type === 'video') continue
          if (asset.blob) {
            const refToken = registerEphemeralMediaBlob(asset.blob, asset.name || 'ref-image.png')
            internalBlobRefs.push(refToken)
            refs.push(refToken)
          } else if (asset.remote_url) {
            refs.push(asset.remote_url)
          }
        } else {
          refs.push(rawVal)
        }
      }
    } else {
      if (Array.isArray(payload.reference_images)) {
        refs.push(...payload.reference_images.map(String).filter(Boolean))
      }
      if (Array.isArray(payload.reference_asset_ids)) {
        for (const id of payload.reference_asset_ids) {
          const asset = await this.db.get('images', String(id)) as StoredImage | undefined
          if (!asset) continue
          if (asset.media_type === 'video') continue
          if (asset.blob) {
            const refToken = registerEphemeralMediaBlob(asset.blob, asset.name || 'ref-image.png')
            internalBlobRefs.push(refToken)
            refs.push(refToken)
          } else if (asset.remote_url) {
            refs.push(asset.remote_url)
          }
        }
      }
    }

    const refVideos: string[] = []
    if (Array.isArray(payload.ordered_reference_videos) && payload.ordered_reference_videos.length) {
      for (const entry of payload.ordered_reference_videos) {
        if (!plainRecord(entry)) continue
        const kindTag = String(entry.kind || '').toLowerCase()
        const rawVal = String(entry.value || '').trim()
        if (!rawVal) continue
        if (kindTag === 'asset') {
          const asset = await this.db.get('images', rawVal) as StoredImage | undefined
          if (!asset || asset.media_type !== 'video') continue
          if (asset.blob) {
            const vidToken = registerEphemeralMediaBlob(asset.blob, asset.name || 'ref-video.mp4')
            internalBlobRefs.push(vidToken)
            refVideos.push(vidToken)
          } else if (asset.remote_url) {
            refVideos.push(asset.remote_url)
          }
        } else {
          refVideos.push(rawVal)
        }
      }
    } else {
      if (Array.isArray(payload.reference_videos)) {
        refVideos.push(...payload.reference_videos.map(String).filter(Boolean))
      }
      if (Array.isArray(payload.reference_video_asset_ids)) {
        for (const id of payload.reference_video_asset_ids) {
          const asset = await this.db.get('images', String(id)) as StoredImage | undefined
          if (!asset || asset.media_type !== 'video') continue
          if (asset.blob) {
            const vidToken = registerEphemeralMediaBlob(asset.blob, asset.name || 'ref-video.mp4')
            internalBlobRefs.push(vidToken)
            refVideos.push(vidToken)
          } else if (asset.remote_url) {
            refVideos.push(asset.remote_url)
          }
        }
      }
    }
    const refAudios: string[] = Array.isArray(payload.reference_audios) ? payload.reference_audios.map(String).filter(Boolean) : []
    const grokRefMode = String(payload.grok_ref_mode || 'auto').toLowerCase()
    const seconds = Math.max(spec.min_seconds || 1, Math.min(spec.max_seconds || 30, Number(payload.seconds || spec.default_seconds || 5)))
    const rawRes = String(payload.resolution || spec.resolutions?.[0] || '720p').toLowerCase()
    const allowedRes = (spec.resolutions || ['720p']).map((r) => r.toLowerCase())
    const normalizedRes = allowedRes.includes(rawRes)
      ? rawRes
      : (rawRes === '720p' && allowedRes.includes('768p')
          ? '768p'
          : (allowedRes.includes('720p') ? '720p' : allowedRes[0]))
    const allowedRatios = spec.ratios || ['16:9']
    const rawRatio = String(payload.aspect_ratio || allowedRatios[0] || '16:9')
    const aspectRatio = allowedRatios.includes(rawRatio) ? rawRatio : allowedRatios[0]
    const taskMode = String(payload.task_mode || 'generate')
    const h3Style = Number(payload.style || 0)
    const rawSeed = payload.seed
    const parsedSeed = (rawSeed !== undefined && rawSeed !== null && String(rawSeed).trim() !== '')
      ? Number(rawSeed)
      : null
    const seedVal = (parsedSeed !== null && Number.isInteger(parsedSeed) && parsedSeed >= 0 && parsedSeed <= 2147483647)
      ? parsedSeed
      : null

    let built: { body: Record<string, any>; effectiveRes: string; effectiveMode: string }
    let connection: StoredConnection
    let apiKey: string
    try {
      // Validate request payload upfront before creating job record
      built = this.buildVideoSubmitBody({
        model,
        prompt,
        seconds,
        resolution: normalizedRes,
        aspectRatio,
        taskMode,
        refImages: refs,
        refVideos,
        refAudios,
        lastFrame,
        grokRefMode,
        style: h3Style,
        seed: seedVal,
      })
      const resolved = await this.resolveConnection(payload.connection_id, model)
      connection = resolved.connection
      apiKey = resolved.apiKey
      if (connection.is_preset) {
        await this.assertPresetConcurrencyAllowed()
      }
    } catch (err) {
      releaseEphemeralMediaRefs(internalBlobRefs)
      throw err
    }
    const projectId = String(payload.project_id || await this.activeProjectId() || 'default')
    const createdAt = nowIso()
    const job: Record<string, any> = {
      id: randomId().slice(0, 16),
      media_type: 'video',
      project_id: projectId,
      name: deriveSmartJobTitle(prompt, payload.filename, 'video'),
      status: 'queued',
      created_at: createdAt,
      updated_at: createdAt,
      completed_at: '',
      prompt,
      model,
      connection_id: connection.id,
      connection_name: connection.name,
      is_preset: Boolean(connection.is_preset),
      protocol: 'openai-video',
      mode: built.effectiveMode,
      task_mode: model.toLowerCase().startsWith('seedance') ? taskMode : 'generate',
      aspect_ratio: aspectRatio,
      resolution: built.effectiveRes,
      seconds,
      ...(h3Style >= 1 && h3Style <= 4 ? { style: h3Style } : {}),
      ...(seedVal !== null ? { seed: seedVal } : {}),
      count: 1,
      concurrency: 1,
      progress: [],
      result: { media_type: 'video', model, requested: 1, succeeded: 0, failed: 0, videos: [], images: [], failures: [] },
      error: '',
    }
    await this.db.put('jobs', job)
    this.activeJobs.add(job.id)
    const multipartCandidate = {
      model,
      prompt,
      seconds,
      effectiveRes: built.effectiveRes,
      aspectRatio,
      taskMode,
      refImages: refs,
      refVideos,
      refAudios,
      lastFrame,
      grokRefMode,
      style: h3Style,
      seed: seedVal,
    }
    void this.runVideoJob(job.id, connection, apiKey, built.body, multipartCandidate).finally(() => this.activeJobs.delete(job.id))
    return job
  }

  private async runVideoJob(
    jobId: string,
    connection: StoredConnection,
    apiKey: string,
    submitBody: Record<string, any>,
    multipartOpts?: {
      model: string
      prompt: string
      seconds: number
      effectiveRes: string
      aspectRatio: string
      taskMode: string
      refImages: string[]
      refVideos: string[]
      refAudios: string[]
      lastFrame: string
      grokRefMode?: string
      style?: number
      seed?: number | null
    },
  ) {
    const started = performance.now()
    const job = await this.db.get('jobs', jobId) as Record<string, any>
    job.status = 'running'
    job.started_at = nowIso()
    await this.db.put('jobs', job)
    try {
      let submitRes: Response
      try {
        const formBody = multipartOpts ? await this.tryBuildVideoMultipartFormData(multipartOpts) : null
        submitRes = await fetch(apiUrl(connection.base_url, '/v1/videos'), {
          method: 'POST',
          headers: formBody
            ? authHeaders(connection.base_url, apiKey)
            : authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' }),
          body: formBody || JSON.stringify(submitBody),
          ...(isPresetProxyUrl(connection.base_url) ? { credentials: 'same-origin' as RequestCredentials } : { credentials: 'omit' as RequestCredentials }),
        })
      } finally {
        if (multipartOpts) {
          releaseEphemeralMediaRefs([
            ...multipartOpts.refImages,
            ...multipartOpts.refVideos,
            ...multipartOpts.refAudios,
            multipartOpts.lastFrame,
          ])
        }
      }
      if (!submitRes.ok) throw await responseError(submitRes)
      let state = await submitRes.json()
      const taskId = String(state?.id || state?.task_id || state?.data?.id || '')
      if (!taskId) throw new Error('视频接口未返回任务 ID')
      job.remote_task_id = taskId
      job.progress = [`[submitted] task_id=${taskId}`]
      await this.db.put('jobs', job)

      let pollErrors = 0
      for (let step = 0; step < 220; step += 1) {
        const museSt = String(state?.muse_status || '').trim().toLowerCase()
        if (museSt === 'unknown' || museSt === 'needs_review') {
          throw new Error(`Muse 视频任务状态待确认 (muse_status=${museSt}, task_id=${taskId})，上游仍在核实或审核中，请勿盲目重复提交以免重复扣费`)
        }
        const st = String(state?.status || state?.state || '').toLowerCase()
        if (['completed', 'succeeded', 'success', 'done', 'finished'].includes(st)) break
        if (['failed', 'error', 'cancelled', 'canceled', 'expired', 'rejected'].includes(st)) {
          throw new Error(String(state?.error?.message || state?.error || state?.fail_reason || `视频生成失败 (${st})`))
        }
        await new Promise((r) => window.setTimeout(r, 4000))
        try {
          const pollRes = await fetch(apiUrl(connection.base_url, `/v1/videos/${encodeURIComponent(taskId)}`), {
            headers: authHeaders(connection.base_url, apiKey, { Accept: 'application/json' }),
            credentials: authCredentials(connection.base_url),
          })
          if (!pollRes.ok) {
            if (pollRes.status === 429 || pollRes.status >= 500) {
              pollErrors += 1
              if (pollErrors < 10) continue
            }
            throw await responseError(pollRes)
          }
          state = await pollRes.json()
          pollErrors = 0
        } catch (pollErr: any) {
          if (pollErr instanceof TypeError || String(pollErr?.message || '').includes('fetch')) {
            pollErrors += 1
            if (pollErrors < 10) continue
          }
          throw pollErr
        }
        const cur = await this.db.get('jobs', jobId) as Record<string, any>
        const pct = typeof state?.progress === 'number' ? ` progress=${state.progress}%` : ''
        cur.progress = [...(cur.progress || []).slice(-40), `[polling] task_id=${taskId} status=${state?.status || 'running'}${pct}`]
        cur.updated_at = nowIso()
        await this.db.put('jobs', cur)
      }

      const directUrl = httpUrl(state?.video_url || state?.url || state?.output?.video_url || state?.data?.[0]?.url)
      const contentEndpoint = apiUrl(connection.base_url, `/v1/videos/${encodeURIComponent(taskId)}/content`)
      const presetMode = isPresetProxyUrl(connection.base_url)
      let baseHost = ''
      let directHost = ''
      try { if (!presetMode) baseHost = new URL(connection.base_url).host.toLowerCase() } catch {}
      try { if (directUrl) directHost = new URL(directUrl).host.toLowerCase() } catch {}
      const directNeedsAuth = Boolean(directUrl && ((baseHost && directHost === baseHost) || directUrl.includes('/v1/videos/')))
      let dlRes: Response
      if (presetMode && (!directUrl || directNeedsAuth)) {
        dlRes = await fetch(contentEndpoint, { headers: authHeaders(connection.base_url, apiKey), credentials: 'same-origin' })
      } else {
        dlRes = await fetch(
          directUrl || contentEndpoint,
          {
            headers: (!directUrl || directNeedsAuth) ? authHeaders(connection.base_url, apiKey) : {},
            credentials: (!directUrl || directNeedsAuth) ? authCredentials(connection.base_url) : 'omit',
          },
        )
        if (!dlRes.ok && directUrl && directUrl !== contentEndpoint) {
          dlRes = await fetch(contentEndpoint, { headers: authHeaders(connection.base_url, apiKey), credentials: authCredentials(connection.base_url) })
        }
      }
      if (!dlRes.ok) throw await responseError(dlRes)
      const blob = await dlRes.blob()
      const duration = Math.round((performance.now() - started) / 100) / 10
      const videoId = randomId()
      const name = `${job.name || 'video'}-${jobId.slice(0, 6)}.mp4`
      const stored: StoredImage = {
        id: videoId,
        media_type: 'video',
        project_id: job.project_id || 'default',
        starred: false,
        name,
        bytes: blob.size,
        created_at: nowIso(),
        blob,
        prompt: job.prompt,
        model: job.model,
        protocol: 'openai-video',
        mode: job.mode,
        remote_url: directUrl,
        resolution: job.resolution,
        aspect_ratio: job.aspect_ratio,
        seconds: job.seconds,
        connection_id: connection.id,
        connection_name: connection.name,
        duration_seconds: duration,
        job_id: jobId,
      }
      await this.db.put('images', stored)
      const done = await this.db.get('jobs', jobId) as Record<string, any>
      done.status = 'completed'
      done.completed_at = nowIso()
      done.updated_at = done.completed_at
      done.result = {
        media_type: 'video',
        model: job.model,
        requested: 1,
        succeeded: 1,
        failed: 0,
        duration_seconds: duration,
        videos: [{ index: 1, id: videoId, bytes: blob.size, seconds: job.seconds, resolution: job.resolution, duration_seconds: duration, remote_url: directUrl }],
        images: [],
        failures: [],
      }
      await this.db.put('jobs', done)
    } catch (error: any) {
      const failedJob = await this.db.get('jobs', jobId) as Record<string, any>
      failedJob.status = 'failed'
      failedJob.completed_at = nowIso()
      failedJob.updated_at = failedJob.completed_at
      failedJob.error = String(error?.message || error).slice(0, 800)
      failedJob.result = { ...failedJob.result, failed: 1, failures: [{ error: failedJob.error }] }
      await this.db.put('jobs', failedJob)
    }
  }

  private async runJob(
    jobId: string,
    payload: Record<string, any>,
    previousResult: Record<string, any>,
    previousBatches: Array<Record<string, any>>,
    batch: Record<string, any>,
  ) {
    const started = performance.now()
    const job = await this.db.get('jobs', jobId) as Record<string, any>
    job.status = 'running'
    job.started_at = nowIso()
    job.updated_at = job.started_at
    if (job.result?.batches?.length) job.result.batches[job.result.batches.length - 1].status = 'running'
    if (job.result?.current_batch) job.result.current_batch.status = 'running'
    await this.db.put('jobs', job)
    const images: Array<Record<string, any>> = []
    const failures: Array<Record<string, any>> = []
    const total = Number(job.count)
    let cursor = 0

    const worker = async () => {
      while (cursor < total) {
        if (this.cancelledJobs.has(jobId)) return
        const index = ++cursor
        const requestStarted = performance.now()
        try {
          const generated = await this.generateWithRetry(job, payload, index)
          const dimensions = await imageDimensions(generated.blob)
          const extension = generated.blob.type.includes('gif')
            ? 'gif'
            : generated.blob.type.includes('svg')
              ? 'svg'
              : generated.blob.type.includes('jpeg')
                ? 'jpg'
                : generated.blob.type.includes('webp')
                  ? 'webp'
                  : 'png'
          const stem = String(payload.filename || 'generated').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'generated'
          const uniqueStem = `${stem}-${String(batch.id).slice(0, 8)}`
          const name = total === 1 ? `${uniqueStem}.${extension}` : `${uniqueStem}-${String(index).padStart(3, '0')}.${extension}`
          const imageId = randomId()
          const duration = Math.round((performance.now() - requestStarted) / 100) / 10
          const stored: StoredImage = {
            id: imageId,
            media_type: 'image',
            project_id: job.project_id || 'default',
            starred: false,
            name,
            bytes: generated.blob.size,
            created_at: nowIso(),
            archived_at: '',
            blob: generated.blob,
            prompt: job.prompt,
            model: job.model,
            protocol: generated.protocol,
            mode: payload.input_image_blobs?.length ? 'image-to-image' : 'text-to-image',
            remote_url: generated.remoteUrl || '',
            connection_id: batch.connection_id,
            connection_name: batch.connection_name,
            ...(Array.isArray(batch.reference_ids) && batch.reference_ids.length ? { reference_ids: batch.reference_ids } : {}),
            ...(batch.submitted_aspect_ratio ? { submitted_aspect_ratio: batch.submitted_aspect_ratio, aspect_ratio: batch.submitted_aspect_ratio } : {}),
            ...(batch.submitted_image_size ? { submitted_image_size: batch.submitted_image_size } : {}),
            ...dimensions,
            duration_seconds: duration,
            job_id: jobId,
            batch_id: batch.id,
            size: batch.size,
          }
          await this.db.put('images', stored)
          images.push({
            index, status: 'success', duration_seconds: duration, attempts: generated.attempts,
            bytes: stored.bytes, width: stored.width, height: stored.height,
            remote_url: generated.remoteUrl || '',
            ...(Array.isArray(batch.reference_ids) && batch.reference_ids.length ? { reference_ids: batch.reference_ids } : {}),
            output: name, id: imageId, created_at: stored.created_at,
          })
        } catch (error: any) {
          // 手动停止或超时中断：不再累计为普通失败，直接收尾
          if (this.cancelledJobs.has(jobId) || error?.name === 'AbortError') {
            if (!images.length) {
              failures.push({
                index, status: 'failed', duration_seconds: Math.round((performance.now() - requestStarted) / 100) / 10,
                error: this.cancelledJobs.has(jobId)
                  ? '已手动停止'
                  : `超过 ${Math.min(Number(payload.timeout || 0) || imageTimeoutSeconds, imageTimeoutSeconds)} 秒未返回结果，已自动中断`,
                attempts: Number(error?.attempts || 1),
              })
            }
            cursor = total
            break
          }
          failures.push({
            index, status: 'failed', duration_seconds: Math.round((performance.now() - requestStarted) / 100) / 10,
            error: String(error?.message || error).slice(0, 1000), attempts: Number(error?.attempts || 1),
          })
        }
        const current = await this.db.get('jobs', jobId) as Record<string, any>
        const runningBatch = { ...batch, status: 'running' }
        current.result = mergeGenerationBatch(previousResult, previousBatches, runningBatch, this.batchResult(job, images, failures, started), 'running')
        current.updated_at = nowIso()
        await this.db.put('jobs', current)
      }
    }

    try {
      await Promise.all(Array.from({ length: Math.min(job.concurrency, total) }, () => worker()))
      const current = await this.db.get('jobs', jobId) as Record<string, any>
      const wasCancelled = this.cancelledJobs.has(jobId)
      const status = wasCancelled ? 'cancelled' : (failures.length ? 'failed' : 'completed')
      const completedAt = nowIso()
      const completedBatch = { ...batch, status, completed_at: completedAt }
      current.status = status
      current.updated_at = completedAt
      current.completed_at = completedAt
      current.error = wasCancelled ? '已手动停止' : failures.map((failure) => failure.error).join('; ').slice(0, 1000)
      current.result = mergeGenerationBatch(previousResult, previousBatches, completedBatch, this.batchResult(job, images, failures, started), status)
      await this.db.put('jobs', current)
      this.cancelledJobs.delete(jobId)
    } catch (error: any) {
      const current = await this.db.get('jobs', jobId) as Record<string, any>
      const completedAt = nowIso()
      const completedBatch = { ...batch, status: 'failed', completed_at: completedAt }
      current.status = 'failed'
      current.updated_at = completedAt
      current.completed_at = completedAt
      current.error = String(error?.message || error).slice(0, 1000)
      const failed = [...failures, { error: current.error }]
      current.result = mergeGenerationBatch(previousResult, previousBatches, completedBatch, this.batchResult(job, images, failed, started), 'failed')
      await this.db.put('jobs', current)
    }
  }

  private batchResult(job: Record<string, any>, images: Array<Record<string, any>>, failures: Array<Record<string, any>>, started: number) {
    return {
      media_type: 'image',
      protocol: job.protocol || imageModelProtocol(job.model) || '',
      mode: job.mode,
      model: job.model,
      requested: job.count,
      concurrency: job.concurrency,
      succeeded: images.length,
      failed: failures.length,
      duration_seconds: Math.round((performance.now() - started) / 100) / 10,
      images: [...images].sort((left, right) => left.index - right.index),
      failures: [...failures].sort((left, right) => left.index - right.index),
    }
  }

  private async generateWithRetry(job: Record<string, any>, payload: Record<string, any>, index: number) {
    const maxRetries = Math.max(0, Math.min(3, Number(payload.retries ?? 0)))
    let lastErr: any = null
    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      try {
        const generated = await this.generateOne(job, payload)
        return { ...generated, attempts: attempt, index }
      } catch (err: any) {
        lastErr = err
        err.attempts = attempt
        if (!err?.transient || attempt > maxRetries) throw err
        await new Promise((r) => window.setTimeout(r, 2500 * attempt))
      }
    }
    throw lastErr
  }

  private async generateOne(job: Record<string, any>, payload: Record<string, any>): Promise<{ blob: Blob; protocol: string; remoteUrl?: string }> {
    const { connection, apiKey } = await this.resolveConnection(job.connection_id, job.model)
    const protocol = String(payload.protocol || (connection.m2a_protocol ? 'm2a' : imageModelProtocol(job.model) || 'openai'))
    const delivery = String(payload.delivery || 'auto').toLowerCase()
    const outputFormat = String(payload.output_format || 'auto').toLowerCase()
    // 生图等待上限：默认 180 秒（可由环境变量 STUDIO_IMAGE_TIMEOUT_SECONDS 调整）
    const limitSec = Math.max(30, Math.min(1800, imageTimeoutSeconds))
    const requestedSec = Number(payload.timeout || 0) || limitSec
    const timeoutMs = Math.min(requestedSec, limitSec) * 1000
    const controller = new AbortController()
    const jobKey = String(job.id || '')
    if (this.cancelledJobs.has(jobKey)) throw Object.assign(new Error('已手动停止生图'), { cancelled: true })
    this.trackController(jobKey, controller)
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs)
    try {
      const inputImages = Array.isArray(payload.input_images) ? payload.input_images as string[] : []
      const inputImageBlobs = Array.isArray(payload.input_image_blobs) ? payload.input_image_blobs as Blob[] : []
      if (protocol === 'gemini') {
        const parts: Array<Record<string, any>> = [{ text: job.prompt }]
        for (const inputImage of inputImages) {
          const [header, data] = inputImage.split(',', 2)
          parts.push({ inlineData: { mimeType: header.match(/^data:([^;]+)/)?.[1] || 'image/png', data } })
        }
        const imageSettings = normalizeGeminiImageConfig(job, String(job.size || ''))
        const imageConfig: Record<string, string> = {}
        if (imageSettings.aspect_ratio) imageConfig.aspectRatio = imageSettings.aspect_ratio
        if (imageSettings.image_size) imageConfig.imageSize = imageSettings.image_size
        const generationConfig: Record<string, any> = {}
        if (delivery === 'url') generationConfig.responseModalities = ['TEXT']
        else if (delivery === 'b64') generationConfig.responseModalities = ['IMAGE']
        if (Object.keys(imageConfig).length) generationConfig.imageConfig = imageConfig
        const headers = geminiAuthHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' })
        const response = await fetch(apiUrl(connection.base_url, `/v1beta/models/${encodeURIComponent(job.model)}:generateContent`), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
            ...(outputFormat !== 'auto' ? { output_format: outputFormat } : {}),
          }),
          credentials: authCredentials(connection.base_url),
          signal: controller.signal,
        })
        if (!response.ok) throw await this.generationError(response)
        const data = await response.json()
        const image = geminiImageReference(data)
        if (image?.kind === 'inline') return { blob: blobFromBase64(image.data, image.mimeType), protocol: 'gemini' }
        if (image?.kind === 'url') {
          try {
            const imageResponse = await fetch(image.url, { credentials: 'omit', signal: controller.signal })
            if (!imageResponse.ok) throw await this.generationError(imageResponse)
            return { blob: await imageResponse.blob(), protocol: 'gemini', remoteUrl: image.url }
          } catch (dlErr: any) {
            if (dlErr instanceof TypeError && !controller.signal.aborted) {
              return { blob: new Blob([]), protocol: 'gemini', remoteUrl: image.url }
            }
            throw dlErr
          }
        }
        throw new Error('Gemini 响应中没有可用的图片数据或链接')
      }

      let response: Response
      if (protocol === 'm2a') {
        response = await fetch(apiUrl(connection.base_url, '/v1/images/generations'), {
          method: 'POST',
          headers: authHeaders(connection.base_url, apiKey, { 'X-Media2API-Protocol': 'MEDIA2API', 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            model: job.model,
            prompt: job.prompt,
            n: 1,
            ...(job.size ? { size: job.size } : {}),
            ...(job.aspect_ratio ? { aspect_ratio: job.aspect_ratio } : {}),
            ...(job.image_size ? { image_size: job.image_size } : {}),
            ...(payload.quality ? { quality: payload.quality } : {}),
            ...(outputFormat !== 'auto' ? { output_format: outputFormat } : {}),
            ...(delivery === 'url' ? { response_format: 'url' } : delivery === 'b64' ? { response_format: 'b64_json' } : {}),
            ...(inputImages.length ? { reference_images: inputImages } : {}),
          }),
          credentials: authCredentials(connection.base_url),
          signal: controller.signal,
        })
      } else if (inputImageBlobs.length) {
        const body = new FormData()
        body.set('model', job.model)
        body.set('prompt', job.prompt)
        body.set('n', '1')
        if (job.size) {
          body.set('size', job.size)
        } else {
          if (job.aspect_ratio) body.set('aspect_ratio', String(job.aspect_ratio))
          if (job.image_size) body.set('image_size', String(job.image_size))
        }
        if (payload.quality && payload.quality !== 'auto') body.set('quality', String(payload.quality))
        if (delivery === 'url') body.set('response_format', 'url')
        else if (delivery === 'b64') body.set('response_format', 'b64_json')
        if (outputFormat !== 'auto') {
          body.set('output_format', outputFormat)
          if (outputFormat === 'gif') {
            if (payload.frame_count) body.set('frame_count', String(payload.frame_count))
            if (payload.frame_duration_ms) body.set('frame_duration_ms', String(payload.frame_duration_ms))
            if (payload.gif_only !== false) body.set('gif_only', 'true')
          }
        }
        inputImageBlobs.forEach((image, index) => {
          const extension = image.type.includes('webp') ? 'webp' : image.type.includes('png') ? 'png' : 'jpg'
          body.append('image', image, `reference-${index + 1}.${extension}`)
        })
        if (payload.mask_image && !['gif', 'svg'].includes(outputFormat)) {
          const maskBlob = await inputImageBlob(String(payload.mask_image), 0)
          body.append('mask', maskBlob, 'mask.png')
        }
        response = await fetch(apiUrl(connection.base_url, '/v1/images/edits'), {
          method: 'POST', headers: authHeaders(connection.base_url, apiKey), body, credentials: authCredentials(connection.base_url), signal: controller.signal,
        })
      } else {
        response = await fetch(apiUrl(connection.base_url, '/v1/images/generations'), {
          method: 'POST',
          headers: authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            model: job.model,
            prompt: job.prompt,
            n: 1,
            ...(job.size ? { size: job.size } : {}),
            ...(payload.quality && payload.quality !== 'auto' ? { quality: payload.quality } : {}),
            ...(outputFormat !== 'auto' ? { output_format: outputFormat } : {}),
            ...(outputFormat === 'gif' ? {
              ...(payload.frame_count ? { frame_count: Number(payload.frame_count) } : {}),
              ...(payload.frame_duration_ms ? { frame_duration_ms: Number(payload.frame_duration_ms) } : {}),
              ...(payload.gif_only !== false ? { gif_only: true } : {}),
            } : {}),
            ...(delivery === 'url' ? { response_format: 'url' } : delivery === 'b64' ? { response_format: 'b64_json' } : {}),
          }),
          credentials: authCredentials(connection.base_url),
          signal: controller.signal,
        })
      }
      if (!response.ok) throw await this.generationError(response)
      const data = await response.json()
      const items = Array.isArray(data?.data) ? data.data : []
      const item = items[0]
      if (!item || typeof item !== 'object') throw new Error('接口响应中没有 data[0] 图片对象')
      if (typeof item.b64_json === 'string' && item.b64_json) {
        return { blob: blobFromBase64(item.b64_json), protocol, remoteUrl: httpUrl(item.url) }
      }
      const imageUrl = httpUrl(item.url)
      if (imageUrl) {
        try {
          // 跟随上游返回的 URL：在客户浏览器本地拉取一次并转成 blob（等价于 base64 存本地），
          // 走同源代理以避开图片 CDN 未开放 CORS 的限制；服务器只做转发，不落盘
          const imageResponse = await fetch(mediaFetchUrl(imageUrl), { credentials: 'omit', signal: controller.signal })
          if (!imageResponse.ok) throw await this.generationError(imageResponse)
          return { blob: await imageResponse.blob(), protocol, remoteUrl: imageUrl }
        } catch (dlErr: any) {
          if (dlErr instanceof TypeError && !controller.signal.aborted) {
            return { blob: new Blob([]), protocol, remoteUrl: imageUrl }
          }
          throw dlErr
        }
      }
      throw new Error('接口响应中没有可用的 Base64 图片或 HTTP(S) 图片地址')
    } catch (error: any) {
      if (error?.name === 'AbortError' || error instanceof TypeError) error.transient = true
      throw error
    } finally {
      window.clearTimeout(timeout)
      this.untrackController(jobKey, controller)
    }
  }

  private trackController(jobId: string, controller: AbortController) {
    if (!jobId) return
    const set = this.jobControllers.get(jobId) || new Set<AbortController>()
    set.add(controller)
    this.jobControllers.set(jobId, set)
  }

  private untrackController(jobId: string, controller: AbortController) {
    const set = this.jobControllers.get(jobId)
    if (!set) return
    set.delete(controller)
    if (!set.size) this.jobControllers.delete(jobId)
  }

  /** 手动停止某个任务：中断在途请求并标记为已取消 */
  private async cancelJob(payload: Record<string, any>) {
    const jobId = String(payload.job_id || payload.id || '')
    if (!jobId) throw new Error('缺少任务 ID')
    this.cancelledJobs.add(jobId)
    const set = this.jobControllers.get(jobId)
    if (set) {
      for (const controller of set) controller.abort()
      this.jobControllers.delete(jobId)
    }
    const job = await this.db.get('jobs', jobId) as Record<string, any> | undefined
    if (job && ['queued', 'running'].includes(String(job.status))) {
      job.status = 'cancelled'
      job.error = '已手动停止'
      job.updated_at = nowIso()
      if (job.result?.batches?.length) {
        const last = job.result.batches[job.result.batches.length - 1]
        last.status = 'cancelled'
      }
      await this.db.put('jobs', job)
    }
    this.activeJobs.delete(jobId)
    return { id: jobId, cancelled: true }
  }

  private browserSetupPrompts(): Record<string, string> {
    const guardrails = (
      '【安全与权限边界（请严格遵守）】\n'
      + '- 先向我列出将要创建的目录、软链路径与启动命令，经我确认后再执行，不要静默安装全局组件；\n'
      + '- 全程仅在当前个人用户目录操作，严禁使用 sudo 或管理员提权，不修改无关项目或系统全局配置；\n'
      + '- 仅监听本机回环地址 127.0.0.1:8765 供本机浏览器自用，严禁绑定 0.0.0.0 或配置公网反向代理、内网穿透（若当前为远程服务器，请停止 Python 部署并改用无宿主机命令权限的 Docker 镜像版）。\n\n'
    )
    const buildFor = (targetNote: string, linkCmd: string) => (
      `请帮我在当前个人电脑上部署「image-studio (image-studio)」本地桌面联动版（${targetNote}）：\n\n`
      + guardrails
      + '【执行步骤】\n'
      + '1. 将 `https://github.com/lw-728/image-studio.git` 克隆到 `~/image-studio`（若已存在则先询问我是否执行 `git pull` 更新）。\n'
      + `2. ${linkCmd}\n`
      + '3. 启动本地回环桥接服务：`python3 ~/image-studio/skills/image-studio/scripts/prompt_studio.py --host 127.0.0.1 --port 8765`，确认 `http://127.0.0.1:8765/api/health` 正常后告知我本机访问地址。'
    )
    return {
      all: buildFor(
        '按需联动本机 Codex / Claude Code / Antigravity',
        '检查本机已安装的智能体目录，仅对已存在的目录建立软链接（`~/.codex/skills/image-studio`、`~/.claude/skills/image-studio`、`~/.gemini/antigravity/skills/image-studio` -> `~/image-studio/skills/image-studio`）。',
      ),
      agy: buildFor(
        '联动本机 Antigravity',
        '将 `~/image-studio/skills/image-studio` 软链接到 `~/.gemini/antigravity/skills/image-studio`（若缺少 `agy` 命令请先提示我确认是否安装官方桥接器）。',
      ),
      codex: buildFor(
        '联动本机 Codex',
        '将 `~/image-studio/skills/image-studio` 软链接到 `~/.codex/skills/image-studio`（若缺少 `codex` CLI 请先提示我确认后再安装）。',
      ),
      claude: buildFor(
        '联动本机 Claude Code',
        '将 `~/image-studio/skills/image-studio` 软链接到 `~/.claude/skills/image-studio`（若缺少 `claude` CLI 请先提示我确认后再安装）。',
      ),
    }
  }

  private browserAgentRuntimes() {
    const prompts = this.browserSetupPrompts()
    const cloudNote = '云端网页版运行在浏览器沙盒中（零本机终端权限）；如需联动本机 CLI 智能体，仅建议在你自己的个人电脑上按最小权限启动 127.0.0.1 本地回环版，切勿暴露到公网。'
    return [
      {
        id: 'api',
        name: 'aikunAI Agent',
        badge: '云端内置',
        available: true,
        description: '直连对话模型，支持深度思考、网页读取、词库检索与创作工具调度',
        ai_setup_prompt: prompts.all,
      },
      {
        id: 'agy',
        name: 'Antigravity',
        badge: '本地版专属',
        available: false,
        description: '在个人电脑启动本地版后可直连本机 Antigravity CLI',
        desktop_note: cloudNote,
        ai_setup_prompt: prompts.agy,
      },
      {
        id: 'codex',
        name: 'Codex',
        badge: '本地版专属',
        available: false,
        description: '在个人电脑启动本地版后可直连本机 Codex CLI 与 CC Switch',
        desktop_note: cloudNote,
        ai_setup_prompt: prompts.codex,
      },
      {
        id: 'claude',
        name: 'Claude Code',
        badge: '本地版专属',
        available: false,
        description: '在个人电脑启动本地版后可直连本机 Claude Code / Claude Desktop',
        desktop_note: cloudNote,
        ai_setup_prompt: prompts.claude,
      },
    ]
  }

  private async agentSessions() {
    const sessions = await this.db.getAll('agent_sessions') as Array<Record<string, any>>
    sessions.sort((a, b) => String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at)))
    return {
      sessions: sessions.map((s) => ({
        id: s.id,
        title: s.title || '新对话',
        engine: 'api',
        model: s.model || '',
        status: s.status || 'idle',
        created_at: s.created_at || '',
        updated_at: s.updated_at || '',
        message_count: (s.messages || []).length,
      })),
      runtimes: this.browserAgentRuntimes(),
      setup_prompts: this.browserSetupPrompts(),
    }
  }

  private async getAgentSession(sessionId: string) {
    const session = await this.db.get('agent_sessions', sessionId)
    if (!session) throw new Error('对话不存在')
    return session
  }

  private resolveBrowserImageJobArgs(rawArgs: Record<string, any>, preferredImg: string, preferredConn = '') {
    const ratioRaw = String(rawArgs.aspect_ratio || '1:1').trim()
    const validRatio = IMAGE_RATIOS.includes(ratioRaw as ImageRatio) && ratioRaw !== 'auto' ? (ratioRaw as ImageRatio) : '1:1'
    const resRaw = String(rawArgs.resolution || '1K').trim().toUpperCase()
    const validRes = (['1K', '2K', '4K'].includes(resRaw) ? resRaw : '1K') as ImageResolution
    const preset = imageSizeFor(validRatio, validRes)
    const outFmtRaw = String(rawArgs.output_format || 'auto').trim().toLowerCase()
    const outFmt = ['auto', 'png', 'jpeg', 'webp', 'gif', 'svg'].includes(outFmtRaw) ? outFmtRaw : 'auto'
    let targetModel = String(rawArgs.model || preferredImg || 'gpt-image-2.6').trim()
    if ((outFmt === 'gif' || outFmt === 'svg') && !targetModel.toLowerCase().startsWith('gpt-image-2.6')) {
      targetModel = 'gpt-image-2.6'
    }
    const count = Math.max(1, Math.min(8, Math.round(Number(rawArgs.count) || 1)))
    const connId = String(rawArgs.connection_id || (targetModel === preferredImg ? preferredConn : '') || '').trim()
    return {
      media_type: 'image',
      ...(connId ? { connection_id: connId } : {}),
      model: targetModel,
      prompt: String(rawArgs.prompt || '').trim(),
      size: preset.value === 'auto' ? '1024x1024' : preset.value,
      aspect_ratio: validRatio,
      image_size: validRes,
      submitted_aspect_ratio: validRatio,
      submitted_image_size: validRes,
      output_format: outFmt,
      ...(outFmt === 'gif' ? {
        gif_only: true,
        ...(Number(rawArgs.frame_count) > 0 ? { frame_count: Math.max(2, Math.min(64, Math.round(Number(rawArgs.frame_count)))) } : {}),
        ...(Number(rawArgs.frame_duration_ms) > 0 ? { frame_duration_ms: Math.max(20, Math.min(2000, Math.round(Number(rawArgs.frame_duration_ms)))) } : {}),
      } : {}),
      count,
      concurrency: Math.max(1, Math.min(8, count)),
    }
  }

  private async approveAgentSession(sessionId: string, payload: Record<string, any>) {
    const callId = String(payload.call_id || '')
    const hit = callId ? this.pendingApprovals.get(callId) : [...this.pendingApprovals.values()].find((v) => v.sessionId === sessionId)
    if (hit) {
      const preSession = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
      if (preSession) {
        preSession.status = 'running'
        preSession.updated_at = nowIso()
        await this.db.put('agent_sessions', preSession)
      }
      hit.resolve(payload)
      await new Promise((r) => window.setTimeout(r, 30))
      const latest = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
      if (!latest) throw new Error('对话不存在')
      return latest
    }

    // Offline fallback when pending approval promise is no longer in memory
    const session = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
    if (!session) throw new Error('对话不存在')
    const decision = String(payload.decision || 'approve').toLowerCase()
    const overrides = plainRecord(payload.arguments) ? payload.arguments : {}
    let handled = false
    for (const m of [...(session.messages || [])].reverse()) {
      if (m?.role !== 'assistant' || !Array.isArray(m.tool_calls)) continue
      for (const tc of m.tool_calls) {
        if (tc?.status === 'awaiting_approval' && (!callId || tc.id === callId)) {
          const mergedArgs = { ...(tc.arguments || {}), ...overrides }
          tc.arguments = mergedArgs
          if (decision === 'reject') {
            tc.status = 'rejected'
            tc.output = { rejected: true, note: '已取消本次工具调用' }
            m.content = m.content || '已取消本次工具调用，如需调整模型或方案请随时告诉我。'
          } else {
            try {
              const jobsArr = Array.isArray(m.jobs) ? [...m.jobs] : []
              if (tc.name === 'generate_video') {
                const job = await this.createJob({
                  media_type: 'video',
                  ...(mergedArgs.connection_id ? { connection_id: mergedArgs.connection_id } : {}),
                  model: mergedArgs.model || 'seedance2.5',
                  prompt: mergedArgs.prompt,
                  seconds: Number(mergedArgs.seconds) || 5,
                  resolution: mergedArgs.resolution || '720p',
                  aspect_ratio: mergedArgs.aspect_ratio || '16:9',
                  ...(mergedArgs.task_mode ? { task_mode: mergedArgs.task_mode } : {}),
                  ...(Array.isArray(mergedArgs.reference_asset_ids) ? { reference_asset_ids: mergedArgs.reference_asset_ids } : {}),
                  ...(Array.isArray(mergedArgs.reference_images) ? { reference_images: mergedArgs.reference_images } : {}),
                  ...(Array.isArray(mergedArgs.reference_video_asset_ids) ? { reference_video_asset_ids: mergedArgs.reference_video_asset_ids } : {}),
                  ...(Array.isArray(mergedArgs.reference_videos) ? { reference_videos: mergedArgs.reference_videos } : {}),
                  ...(Array.isArray(mergedArgs.reference_audios) ? { reference_audios: mergedArgs.reference_audios } : {}),
                  ...(mergedArgs.last_frame ? { last_frame: mergedArgs.last_frame } : {}),
                  ...(mergedArgs.style ? { style: Number(mergedArgs.style) } : {}),
                  ...(mergedArgs.seed !== undefined && mergedArgs.seed !== null ? { seed: Number(mergedArgs.seed) } : {}),
                })
                jobsArr.push({ id: job.id, media_type: 'video', model: job.model, connection_name: job.connection_name, prompt: mergedArgs.prompt, aspect_ratio: job.aspect_ratio, resolution: job.resolution, seconds: job.seconds })
                m.jobs = jobsArr
                tc.status = 'done'
                tc.output = { ok: true, job_id: job.id, model: job.model, connection_name: job.connection_name, status: job.status }
              } else {
                const jobSpec = this.resolveBrowserImageJobArgs(mergedArgs, String(mergedArgs.model || 'gpt-image-2.6'))
                const job = await this.createJob(jobSpec)
                jobsArr.push({
                  id: job.id,
                  media_type: 'image',
                  model: job.model,
                  connection_name: job.connection_name,
                  prompt: jobSpec.prompt,
                  aspect_ratio: jobSpec.aspect_ratio,
                  resolution: jobSpec.image_size,
                  output_format: jobSpec.output_format !== 'auto' ? jobSpec.output_format : '',
                  count: jobSpec.count,
                })
                m.jobs = jobsArr
                tc.status = 'done'
                tc.output = { ok: true, job_id: job.id, model: job.model, connection_name: job.connection_name, output_format: jobSpec.output_format !== 'auto' ? jobSpec.output_format : '', status: job.status }
              }
            } catch (e: any) {
              tc.status = 'error'
              tc.output = { error: String(e?.message || e) }
            }
          }
          m.status = 'done'
          m.thinking_done = true
          handled = true
          break
        }
      }
      if (handled) break
    }
    session.status = 'idle'
    session.updated_at = nowIso()
    await this.db.put('agent_sessions', session)
    return session
  }

  private async cancelAgentSession(sessionId: string) {
    for (const [cid, pending] of this.pendingApprovals.entries()) {
      if (pending.sessionId === sessionId) {
        pending.resolve({ decision: 'cancel' })
        this.pendingApprovals.delete(cid)
      }
    }
    const aborter = this.agentAborters.get(sessionId)
    if (aborter) {
      aborter.abort()
      this.agentAborters.delete(sessionId)
    }
    const session = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
    if (!session) throw new Error('对话不存在')
    session.status = 'idle'
    session.updated_at = nowIso()
    const msgs = Array.isArray(session.messages) ? session.messages : []
    const last = msgs[msgs.length - 1]
    if (last && last.role === 'assistant' && last.status === 'streaming') {
      last.status = 'stopped'
      last.stopped = true
      last.thinking_done = true
      if (!last.content && !(last.jobs?.length)) last.content = '已停止生成'
    }
    await this.db.put('agent_sessions', session)
    return session
  }

  private async deleteAgentSession(sessionId: string) {
    const aborter = this.agentAborters.get(sessionId)
    if (aborter) {
      aborter.abort()
      this.agentAborters.delete(sessionId)
    }
    await this.db.delete('agent_sessions', sessionId)
    return { id: sessionId, deleted: true }
  }

  private async agentChat(payload: Record<string, any>) {
    const message = String(payload.message || '').trim()
    if (!message) throw new Error('请输入对话内容')
    const model = String(payload.model || '').trim()
    if (!model) throw new Error('请先选择一个对话模型')
    const sid = String(payload.session_id || '') || randomId().slice(0, 16)
    const now = nowIso()
    const existing = await this.db.get('agent_sessions', sid) as Record<string, any> | undefined
    const greetings = new Set(['你好', '您好', 'hi', 'hello', 'hey', '嗨', '在吗', '测试'])
    const cleanInput = message.replace(/[!！?？.。,，~～]+$/g, '').trim()
    const isGreeting = greetings.has(cleanInput.toLowerCase()) || cleanInput.length <= 2
    const autoTitle = isGreeting ? '新对话' : message.replace(/^(帮我|请帮我|请|我想|我要)\s*/, '').split(/[\n。！？!?；;]/)[0].trim().slice(0, 18) || message.slice(0, 18)
    const session: Record<string, any> = existing || {
      id: sid,
      title: autoTitle,
      has_topic: !isGreeting,
      engine: 'api',
      model,
      status: 'running',
      created_at: now,
      updated_at: now,
      messages: [],
    }
    if (existing && !existing.has_topic && !isGreeting) {
      session.title = autoTitle
      session.has_topic = true
    }
    const assistantId = randomId().slice(0, 12)
    session.model = model
    session.status = 'running'
    session.updated_at = now
    session.messages.push({ id: randomId().slice(0, 12), role: 'user', content: message, asset_ids: payload.asset_ids || [], created_at: now })
    session.messages.push({
      id: assistantId,
      role: 'assistant',
      engine: 'api',
      model,
      status: 'streaming',
      thinking: '',
      thinking_done: false,
      thinking_seconds: 0,
      content: '',
      tool_calls: [],
      jobs: [],
      stopped: false,
      created_at: now,
    })
    await this.db.put('agent_sessions', session)
    const controller = new AbortController()
    this.agentAborters.set(sid, controller)
    void this.runBrowserAgentTurn(sid, assistantId, model, payload.connection_id, controller, Boolean(payload.auto_approve), {
      reasoningEffort: String(payload.reasoning_effort || 'auto'),
      preferredImageModel: String(payload.preferred_image_model || ''),
      preferredImageConn: String(payload.preferred_image_connection_id || ''),
      preferredVideoModel: String(payload.preferred_video_model || ''),
      preferredVideoConn: String(payload.preferred_video_connection_id || ''),
    }).finally(() => {
      if (this.agentAborters.get(sid) === controller) this.agentAborters.delete(sid)
    })
    return session
  }

  private async blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('读取图片失败'))
      reader.readAsDataURL(blob)
    })
  }

  private async runBrowserAgentTurn(
    sessionId: string,
    assistantId: string,
    model: string,
    connectionId: unknown,
    controller: AbortController,
    initialAutoApprove = false,
    extra: {
      reasoningEffort?: string
      preferredImageModel?: string
      preferredImageConn?: string
      preferredVideoModel?: string
      preferredVideoConn?: string
      attachedAssets?: string[]
    } = {},
  ) {
    const updateLive = async (patch: Record<string, any>) => {
      const s = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
      if (!s) return
      const target = (s.messages || []).find((m: any) => m.id === assistantId)
      if (target) Object.assign(target, patch)
      s.updated_at = nowIso()
      await this.db.put('agent_sessions', s)
    }

    try {
      const { connection, apiKey } = await this.resolveConnection(connectionId, model)
      const session = await this.db.get('agent_sessions', sessionId) as Record<string, any>
      const snap = await this.settingsSnapshot()
      const preferredImg = extra.preferredImageModel
        || (snap.keyring?.image_models || []).find((m: string) => ['gpt-image-2.6', 'gpt-image-2.5', 'gpt-image-2', 'seedream-5.5', 'nano-banana-pro'].includes(m))
        || snap.keyring?.image_models?.[0]
        || 'gpt-image-2.6'
      const preferredVid = extra.preferredVideoModel || snap.keyring?.video_models?.[0] || 'seedance2.5'
      const tools = [
        {
          type: 'function',
          function: {
            name: 'fetch_webpage',
            description: '读取指定公网 http/https 网页的正文内容',
            parameters: {
              type: 'object',
              properties: { url: { type: 'string' } },
              required: ['url'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'search_prompt_library',
            description: '检索内置精选提示词库模板（如手绘地图、海报、摄影等）',
            parameters: {
              type: 'object',
              properties: { keyword: { type: 'string' }, limit: { type: 'integer' } },
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'generate_image',
            description: '在工作台中提交图片生成任务（异步立即返回任务卡片）。gpt-image-2.6 原生支持 output_format="svg" 矢量图与 output_format="gif" 动图；若用户同时需要 SVG 和 GIF，请分别调用两次 generate_image。',
            parameters: {
              type: 'object',
              properties: {
                prompt: { type: 'string', description: '详细的画面描述提示词' },
                model: { type: 'string', description: '可选图像模型，如 gpt-image-2.6、gpt-image-2、seedream-5.5、grok-imagine-image-2.0、nano-banana-pro' },
                aspect_ratio: { type: 'string', description: '画面比例，如 1:1、16:9、9:16、4:3、3:4、3:2、2:3、21:9' },
                resolution: { type: 'string', enum: ['1K', '2K', '4K'], description: '清晰度档位，默认 1K' },
                output_format: { type: 'string', enum: ['auto', 'png', 'jpeg', 'webp', 'gif', 'svg'], description: '输出格式；gif 与 svg 仅限 gpt-image-2.6 系列' },
                frame_count: { type: 'integer', description: '可选：GIF 帧数（2-64，仅 output_format=gif 生效）' },
                frame_duration_ms: { type: 'integer', description: '可选：GIF 单帧间隔毫秒（20-2000，仅 output_format=gif 生效）' },
                count: { type: 'integer', description: '生成张数 (1-8)，默认 1' },
              },
              required: ['prompt'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'generate_video',
            description: '提交视频生成、编辑或续拍延长任务（支持文生视频、参考图、首尾帧、参考视频与参考音频）',
            parameters: {
              type: 'object',
              properties: {
                prompt: { type: 'string', description: '视频运镜、动作与光影提示词（Seedance 支持 @图1/@视频1/@音频1，MiniMax H3 支持 <Picture 1>/<Audio 1>）' },
                model: { type: 'string', description: '可选视频模型 ID（如 seedance2.5、grok-imagine-video-1.5、wan-3.0、magi2、minimax-h3、muse-video）' },
                task_mode: { type: 'string', enum: ['generate', 'edit', 'extend'], description: 'Seedance 专属模式：generate 常规生成、edit 视频编辑、extend 续拍延长（编辑/延长必须传 1 段参考视频）' },
                seconds: { type: 'integer', description: '视频时长秒数（1-30）' },
                resolution: { type: 'string', enum: ['480p', '720p', '768p', '1080p', '1088p', '1440p', '4k'] },
                aspect_ratio: { type: 'string', description: '画幅比例（如 16:9、9:16、1:1、4:3、3:4、21:9）' },
                reference_asset_ids: { type: 'array', items: { type: 'string' }, description: '工作台图片作品 ID 列表' },
                reference_images: { type: 'array', items: { type: 'string' }, description: '公网 HTTPS 参考图片 URL 列表' },
                reference_video_asset_ids: { type: 'array', items: { type: 'string' }, description: '工作台视频作品 ID 列表（Seedance / Wan 3.0 / MAGI-2 支持）' },
                reference_videos: { type: 'array', items: { type: 'string' }, description: '公网 HTTPS 参考视频 URL 列表（Seedance / Wan 3.0 / MAGI-2 支持）' },
                reference_audios: { type: 'array', items: { type: 'string' }, description: '公网 HTTPS 参考音频 URL 列表（Seedance / Wan 3.0 / MAGI-2 / MiniMax H3 支持）' },
                last_frame: { type: 'string', description: '可选尾帧图片 HTTPS URL（seedance2.0 / seedance2.5-flash-fixed / grok-imagine-video-1.5 支持）' },
                style: { type: 'integer', description: 'MiniMax H3 戏剧风格（1/2 文戏，3/4 武戏）' },
                seed: { type: 'integer', description: 'MiniMax H3 随机种子（0-2147483647）' },
              },
              required: ['prompt'],
            },
          },
        },
      ]
      const rawHistory = (session.messages || [])
        .filter((m: any) => m.id !== assistantId && (String(m.content || '').trim() || (Array.isArray(m.asset_ids) && m.asset_ids.length)) && !m.is_error)
        .slice(-14)
      const historyMsgs: Array<Record<string, any>> = []
      for (const m of rawHistory) {
        if (m.role === 'user' && Array.isArray(m.asset_ids) && m.asset_ids.length) {
          const parts: Array<Record<string, any>> = []
          if (String(m.content || '').trim()) parts.push({ type: 'text', text: String(m.content) })
          for (const aid of m.asset_ids.slice(0, 4)) {
            const imgRec = await this.db.get('images', String(aid)) as StoredImage | undefined
            if (imgRec?.blob) {
              try {
                const durl = await this.blobToDataUrl(imgRec.blob)
                if (durl.startsWith('data:image/')) {
                  parts.push({ type: 'image_url', image_url: { url: durl } })
                }
              } catch {}
            }
          }
          historyMsgs.push({ role: 'user', content: parts.length > 1 ? parts : String(m.content || '') })
        } else {
          historyMsgs.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') })
        }
      }
      const messages: Array<Record<string, any>> = [
        {
          role: 'system',
          content: (
            '你是「aikunAI Agent」，image-studio内置的多模态创作助手，可自然解答问题、读取网页、检索提示词库，并在用户需要时调用 generate_image 出图、调用 generate_video 出视频。\n'
            + '重要规则：\n'
            + '1. 当用户需要生成多张图片（如 2 张、4 张）时，通过 generate_image 的 count 参数控制并发生成张数；此时 prompt 只描述单张独立画面的主体与构图，切勿在 prompt 内写“生成4张图/四宫格拼图”（除非用户明确要求单张多宫格拼图）。\n'
            + '2. gpt-image-2.6 原生支持 output_format="svg"（矢量图）与 output_format="gif"（多帧循环动图）；若用户同时要求 SVG 和 GIF 两种格式，请分别发起两次独立的 generate_image 调用。普通问答请用清晰简洁的 Markdown 排版。'
          ),
        },
        ...historyMsgs,
      ]
      const createdJobs: Array<Record<string, any>> = []
      const traces: Array<Record<string, any>> = []
      let accumulatedText = ''
      let accumulatedThinking = ''

      const effort = String(extra.reasoningEffort || 'auto').toLowerCase()
      for (let step = 0; step < 4; step += 1) {
        const reqBody: Record<string, any> = { model, messages, tools, stream: true }
        if (effort && effort !== 'auto') {
          reqBody.reasoning_effort = ['xhigh', 'max', 'ultra'].includes(effort) ? 'xhigh' : effort
        }
        const stepTimeoutCtrl = new AbortController()
        const onOuterAbort = () => stepTimeoutCtrl.abort()
        controller.signal.addEventListener('abort', onOuterAbort, { once: true })
        const stepTimer = window.setTimeout(() => stepTimeoutCtrl.abort(), 110_000)
        let res: Response
        try {
          const chatHeaders = authHeaders(connection.base_url, apiKey, { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' })
          const chatCreds = authCredentials(connection.base_url)
          res = await fetch(apiUrl(connection.base_url, '/v1/chat/completions'), {
            method: 'POST',
            headers: chatHeaders,
            body: JSON.stringify(reqBody),
            credentials: chatCreds,
            signal: stepTimeoutCtrl.signal,
          })
          if (!res.ok && reqBody.reasoning_effort && [400, 422].includes(res.status)) {
            delete reqBody.reasoning_effort
            res = await fetch(apiUrl(connection.base_url, '/v1/chat/completions'), {
              method: 'POST',
              headers: chatHeaders,
              body: JSON.stringify(reqBody),
              credentials: chatCreds,
              signal: stepTimeoutCtrl.signal,
            })
          }
          if (!res.ok) {
            if (step >= 1 && (createdJobs.length || traces.length)) {
              window.clearTimeout(stepTimer)
              controller.signal.removeEventListener('abort', onOuterAbort)
              break
            }
            throw await responseError(res)
          }
        } catch (stepErr: any) {
          window.clearTimeout(stepTimer)
          controller.signal.removeEventListener('abort', onOuterAbort)
          if (step >= 1 && !controller.signal.aborted && (createdJobs.length || traces.length)) {
            break
          }
          throw stepErr
        }

        const ctype = (res.headers.get('Content-Type') || '').toLowerCase()
        let stepRaw = ''
        let stepReasoning = ''
        const toolAccum = new Map<number, { id: string; type: string; function: { name: string; arguments: string } }>()
        let thinkStart = 0

        if (ctype.includes('text/event-stream') && res.body) {
          const reader = res.body.getReader()
          let buf = ''
          let lastFlush = 0
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            buf += decoder.decode(value, { stream: true })
            const lines = buf.split('\n')
            buf = lines.pop() || ''
            for (const rawLine of lines) {
              const line = rawLine.trim()
              if (!line.startsWith('data:')) continue
              const dataStr = line.slice(5).trim()
              if (!dataStr || dataStr === '[DONE]') continue
              try {
                const chunk = JSON.parse(dataStr)
                const delta = chunk?.choices?.[0]?.delta || {}
                const rPiece = delta.reasoning_content || delta.reasoning || delta.thinking || ''
                if (typeof rPiece === 'string' && rPiece) {
                  if (!thinkStart) thinkStart = performance.now()
                  if (stepReasoning.trimEnd().endsWith('**') && rPiece.trimStart().startsWith('**')) {
                    stepReasoning = `${stepReasoning.trimEnd()}\n\n${rPiece.trimStart()}`
                  } else {
                    stepReasoning += rPiece
                  }
                }
                if (typeof delta.content === 'string' && delta.content) stepRaw += delta.content
                if (Array.isArray(delta.tool_calls)) {
                  for (const tc of delta.tool_calls) {
                    const idx = Number(tc?.index || 0)
                    const cur = toolAccum.get(idx) || { id: '', type: 'function', function: { name: '', arguments: '' } }
                    if (tc?.id) cur.id = String(tc.id)
                    if (tc?.function?.name) cur.function.name += String(tc.function.name)
                    if (tc?.function?.arguments) cur.function.arguments += String(tc.function.arguments)
                    toolAccum.set(idx, cur)
                  }
                }
              } catch {}
            }
            const nowMs = performance.now()
            if (nowMs - lastFlush > 90) {
              lastFlush = nowMs
              await updateLive({
                thinking: [accumulatedThinking, stepReasoning].filter(Boolean).join('\n\n'),
                thinking_seconds: thinkStart ? Math.round((nowMs - thinkStart) / 100) / 10 : 0,
                thinking_done: Boolean(stepRaw || toolAccum.size),
                content: [accumulatedText, stepRaw].filter(Boolean).join('\n\n'),
              })
            }
          }
        } else {
          const data = await res.json()
          const msg = data?.choices?.[0]?.message || {}
          stepReasoning = String(msg.reasoning_content || msg.reasoning || msg.thinking || '')
          stepRaw = String(msg.content || '')
          if (Array.isArray(msg.tool_calls)) {
            msg.tool_calls.forEach((tc: any, i: number) => toolAccum.set(i, tc))
          }
        }
        window.clearTimeout(stepTimer)
        controller.signal.removeEventListener('abort', onOuterAbort)

        if (stepReasoning) accumulatedThinking = [accumulatedThinking, stepReasoning].filter(Boolean).join('\n\n')
        if (stepRaw.trim()) accumulatedText = [accumulatedText, stepRaw.trim()].filter(Boolean).join('\n\n')
        const calls = [...toolAccum.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => ({
          ...v,
          id: v.id || `call_${randomId().slice(0, 8)}`,
        })).filter((c) => c.function?.name)

        if (!calls.length) break
        messages.push({ role: 'assistant', content: stepRaw || '', tool_calls: calls })
        let autoApprove = initialAutoApprove
        for (const call of calls) {
          const fnName = String(call?.function?.name || '')
          const callId = String(call?.id || `call_${randomId().slice(0, 8)}`)
          let args = (() => { try { return JSON.parse(call?.function?.arguments || '{}') } catch { return {} } })()
          if (fnName === 'generate_image') {
            args.aspect_ratio = String(args.aspect_ratio || '1:1')
            args.resolution = ['1K', '2K', '4K'].includes(String(args.resolution || '').toUpperCase()) ? String(args.resolution).toUpperCase() : '1K'
            args.count = Math.max(1, Math.min(8, Math.round(Number(args.count) || 1)))
            const fmt = String(args.output_format || '').toLowerCase()
            if (['gif', 'svg'].includes(fmt)) {
              args.model = 'gpt-image-2.6'
            } else if (!args.model) {
              args.model = preferredImg
            }
          }
          if (fnName === 'generate_video' && !args.model) args.model = preferredVid
          const traceEntry: Record<string, any> = { id: callId, name: fnName, arguments: args, status: autoApprove ? 'running' : 'awaiting_approval', output: null }
          traces.push(traceEntry)

          if (!autoApprove && (fnName === 'generate_image' || fnName === 'generate_video')) {
            const waitingSess = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
            if (waitingSess) {
              waitingSess.status = 'awaiting_approval'
              const tMsg = (waitingSess.messages || []).find((m: any) => m.id === assistantId)
              if (tMsg) {
                tMsg.thinking_done = true
                tMsg.tool_calls = [...traces]
              }
              await this.db.put('agent_sessions', waitingSess)
            }
            const decisionPayload = await new Promise<any>((resolve) => {
              this.pendingApprovals.set(callId, { sessionId, resolve })
            })
            this.pendingApprovals.delete(callId)
            if (decisionPayload?.decision === 'cancel' || controller.signal.aborted) return
            if (decisionPayload?.auto_approve) autoApprove = true
            if (decisionPayload?.arguments && typeof decisionPayload.arguments === 'object') {
              args = { ...args, ...decisionPayload.arguments }
              traceEntry.arguments = args
            }
            const resumedSess = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
            if (resumedSess && resumedSess.status !== 'running') {
              resumedSess.status = 'running'
              resumedSess.updated_at = nowIso()
              await this.db.put('agent_sessions', resumedSess)
            }
            if (decisionPayload?.decision === 'reject') {
              traceEntry.status = 'rejected'
              const rejOut = { rejected: true, note: '用户取消了本次工具调用' }
              traceEntry.output = rejOut
              await updateLive({ tool_calls: [...traces] })
              messages.push({ role: 'tool', tool_call_id: callId, content: JSON.stringify(rejOut) })
              continue
            }
          }

          traceEntry.status = 'running'
          await updateLive({ thinking_done: true, tool_calls: [...traces] })
          let out: Record<string, any> = { error: 'unknown tool' }
          if (fnName === 'fetch_webpage' && args.url) {
            try {
              const r = await fetch(`https://r.jina.ai/${String(args.url).trim()}`, { credentials: 'omit', signal: controller.signal })
              const txt = (await r.text()).slice(0, 7000)
              out = { ok: true, url: args.url, content: txt }
            } catch (e: any) {
              out = { error: String(e?.message || e) }
            }
          } else if (fnName === 'search_prompt_library') {
            try {
              const lib = await this.loadPromptLibrary()
              const kw = String(args.keyword || '').trim().toLowerCase()
              const matched = (lib.items || [])
                .filter((it) => !kw || `${it.title} ${it.prompt} ${it.category || ''}`.toLowerCase().includes(kw))
                .slice(0, Math.max(1, Math.min(6, Number(args.limit) || 5)))
                .map((it) => ({ id: it.id, title: it.title, category: it.category || '', prompt: String(it.prompt || '').slice(0, 1500) }))
              out = { ok: true, keyword: kw, count: matched.length, prompts: matched }
            } catch (e: any) {
              out = { error: String(e?.message || e) }
            }
          } else if (fnName === 'generate_image' && args.prompt) {
            try {
              const jobSpec = this.resolveBrowserImageJobArgs(args, preferredImg, extra.preferredImageConn || '')
              const job = await this.createJob(jobSpec)
              createdJobs.push({
                id: job.id,
                media_type: 'image',
                model: job.model,
                connection_id: job.connection_id,
                connection_name: job.connection_name,
                prompt: jobSpec.prompt,
                aspect_ratio: jobSpec.aspect_ratio,
                resolution: jobSpec.image_size,
                output_format: jobSpec.output_format !== 'auto' ? jobSpec.output_format : '',
                size: jobSpec.size,
                count: jobSpec.count,
              })
              out = {
                ok: true,
                job_id: job.id,
                model: job.model,
                connection_name: job.connection_name,
                aspect_ratio: jobSpec.aspect_ratio,
                resolution: jobSpec.image_size,
                output_format: jobSpec.output_format !== 'auto' ? jobSpec.output_format : '',
                count: jobSpec.count,
                status: job.status,
              }
            } catch (e: any) {
              out = { error: String(e?.message || e) }
            }
          } else if (fnName === 'generate_video' && (args.prompt || args.reference_asset_ids?.length || args.reference_images?.length)) {
            try {
              const latestUser = [...(session.messages || [])].reverse().find((m: any) => m.role === 'user')
              const rawAttached = Array.isArray(extra.attachedAssets) && extra.attachedAssets.length
                ? extra.attachedAssets
                : (Array.isArray(latestUser?.asset_ids) ? latestUser.asset_ids : [])
              const attachedIds = rawAttached.map(String).filter(Boolean)
              const autoImgIds: string[] = []
              const autoVidIds: string[] = []
              for (const aid of attachedIds) {
                const rec = await this.db.get('images', aid) as StoredImage | undefined
                if (rec?.media_type === 'video') autoVidIds.push(aid)
                else if (rec) autoImgIds.push(aid)
              }
              const job = await this.createJob({
                media_type: 'video',
                ...(args.connection_id ? { connection_id: args.connection_id } : (extra.preferredVideoConn ? { connection_id: extra.preferredVideoConn } : {})),
                model: args.model || preferredVid,
                prompt: args.prompt || '',
                seconds: Number(args.seconds) || 5,
                resolution: args.resolution || '720p',
                aspect_ratio: args.aspect_ratio || '16:9',
                ...(args.task_mode ? { task_mode: args.task_mode } : {}),
                reference_asset_ids: Array.isArray(args.reference_asset_ids) && args.reference_asset_ids.length ? args.reference_asset_ids : autoImgIds,
                ...(Array.isArray(args.reference_images) ? { reference_images: args.reference_images } : {}),
                reference_video_asset_ids: Array.isArray(args.reference_video_asset_ids) && args.reference_video_asset_ids.length ? args.reference_video_asset_ids : autoVidIds,
                ...(Array.isArray(args.reference_videos) ? { reference_videos: args.reference_videos } : {}),
                ...(Array.isArray(args.reference_audios) ? { reference_audios: args.reference_audios } : {}),
                ...(args.last_frame ? { last_frame: args.last_frame } : {}),
                ...(args.style ? { style: Number(args.style) } : {}),
                ...(args.seed !== undefined && args.seed !== null ? { seed: Number(args.seed) } : {}),
              })
              createdJobs.push({
                id: job.id,
                media_type: 'video',
                model: job.model,
                connection_id: job.connection_id,
                connection_name: job.connection_name,
                prompt: args.prompt,
                aspect_ratio: job.aspect_ratio,
                resolution: job.resolution,
                seconds: job.seconds,
              })
              out = { ok: true, job_id: job.id, model: job.model, connection_name: job.connection_name, status: job.status }
            } catch (e: any) {
              out = { error: String(e?.message || e) }
            }
          }
          traceEntry.status = out.error ? 'error' : 'done'
          traceEntry.output = out
          await updateLive({ tool_calls: [...traces], jobs: [...createdJobs] })
          messages.push({ role: 'tool', tool_call_id: callId, content: JSON.stringify(out) })
        }

        const stepTraces = traces.slice(-calls.length)
        const onlyMediaTools = calls.every((c) => ['generate_image', 'generate_video'].includes(String(c?.function?.name || '')))
        const anyStepErrOrReject = stepTraces.some((t) => t.status === 'error' || t.status === 'rejected')
        if (onlyMediaTools && createdJobs.length > 0 && !anyStepErrOrReject) {
          break
        }
      }

      const updated = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
      if (!updated) return
      updated.status = 'idle'
      updated.updated_at = nowIso()
      const target = (updated.messages || []).find((m: any) => m.id === assistantId)
      if (target) {
        Object.assign(target, {
          status: 'done',
          thinking: accumulatedThinking,
          thinking_done: true,
          content: accumulatedText || (createdJobs.length ? '已为你提交创作任务，下方卡片可实时查看渲染进度。' : ''),
          tool_calls: traces,
          jobs: createdJobs,
        })
      }
      await this.db.put('agent_sessions', updated)
    } catch (error: any) {
      if (controller.signal.aborted || error?.name === 'AbortError') return
      const updated = await this.db.get('agent_sessions', sessionId) as Record<string, any> | undefined
      if (!updated) return
      updated.status = 'error'
      updated.updated_at = nowIso()
      const target = (updated.messages || []).find((m: any) => m.id === assistantId)
      if (target) {
        const errText = String(error?.message || error)
        if (Array.isArray(target.tool_calls)) {
          for (const tc of target.tool_calls) {
            if (tc?.status === 'running' || tc?.status === 'awaiting_approval') {
              tc.status = 'error'
              tc.output = tc.output || { error: errText }
            }
          }
        }
        Object.assign(target, {
          status: 'error',
          is_error: !target.content,
          thinking_done: true,
          content: target.content ? `${target.content}\n\n> 请求中断：${errText}` : `请求失败：${errText}`,
        })
      }
      await this.db.put('agent_sessions', updated)
    }
  }

  private async generationError(response: Response) {
    const error: any = await responseError(response)
    error.transient = response.status === 429 || response.status >= 500
    throw error
  }
}

export async function createStudioRuntime(token: string): Promise<StudioRuntime> {
  if (token && token !== '__KLONG_TOKEN__') return new LocalRuntime(token)
  return new BrowserRuntime().initialize()
}
