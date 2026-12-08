export type ImageModelProtocol = 'openai' | 'gemini'
export type ImageQuality = 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type ModelKind = 'image' | 'video' | 'chat'

export type VideoModelSpec = {
  label: string
  resolutions: string[]
  ratios: string[]
  min_seconds: number
  max_seconds: number
  default_seconds: number
  modes: string[]
  supports_reference_images: boolean
  max_reference_images?: number
  supports_reference_videos?: boolean
  max_reference_videos?: number
  supports_reference_audios?: boolean
  max_reference_audios?: number
  max_total_references?: number
  supports_last_frame?: boolean
  supports_style?: boolean
  supports_seed?: boolean
  billing?: 'per_second' | 'per_request'
}

export type CatalogModelEntry = {
  id: string
  kind: ModelKind
  protocol: string
  groups: string[]
  endpoints: string[]
  tags: string[]
  description: string
  video_spec?: VideoModelSpec
  quota_type?: number
  model_price?: number
  model_ratio?: number
  completion_ratio?: number
  billing_mode?: string
  billing_expr?: string
  billing_plugin_variants?: Array<{
    plugin_key?: string
    plugin_name?: string
    billing_mode?: string
    billing_expr?: string
  }>
}

const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,119}$/
const QUALITY_OPTIONS: Readonly<Record<string, readonly ImageQuality[]>> = {
  'gpt-image-2': ['auto', 'low', 'medium', 'high'],
  'gpt-image-2-1k': ['auto', 'low', 'medium', 'high'],
  'gpt-image-2-exact': ['auto', 'low', 'medium', 'high'],
  'gpt-image-2-high': ['auto', 'medium', 'high'],
  'gpt-image-2.5': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.5-1k': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.5-exact': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.5-flare': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.5-sunburst': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.5-flare-open': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.5-sunburst-open': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.6': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.6-1k': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.6-exact': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.6-flare': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.6-sunburst': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.6-flare-open': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-image-2.6-sunburst-open': ['auto', 'low', 'medium', 'high', 'xhigh', 'max'],
  'seedream-5.5': ['auto', 'high'],
  'seedream-5.5-b': ['auto', 'high'],
  'seedream-5.0-pro': ['auto', 'high'],
}

export const BUILTIN_VIDEO_SPECS: Record<string, VideoModelSpec> = {
  'seedance2.5': {
    label: 'Seedance 2.5',
    resolutions: ['480p', '720p', '1080p', '4k'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 30,
    supports_reference_videos: true,
    max_reference_videos: 10,
    supports_reference_audios: true,
    max_reference_audios: 10,
    max_total_references: 50,
    billing: 'per_second',
  },
  'seedance2.5-flash': {
    label: 'Seedance 2.5 Flash',
    resolutions: ['480p', '720p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 30,
    supports_reference_videos: true,
    max_reference_videos: 10,
    supports_reference_audios: true,
    max_reference_audios: 10,
    max_total_references: 50,
    billing: 'per_second',
  },
  'seedance2.5-flash-fixed': {
    label: 'Seedance 2.5 Flash Fixed',
    resolutions: ['720p'],
    ratios: ['16:9', '9:16', '4:3', '3:4', '1:1'],
    min_seconds: 4,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 10,
    supports_reference_videos: true,
    max_reference_videos: 5,
    supports_reference_audios: true,
    max_reference_audios: 5,
    max_total_references: 20,
    supports_last_frame: true,
    billing: 'per_request',
  },
  'seedance2.0': {
    label: 'Seedance 2.0',
    resolutions: ['480p', '720p', '1080p', '4k'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 15,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 9,
    supports_reference_videos: true,
    max_reference_videos: 3,
    supports_reference_audios: true,
    max_reference_audios: 3,
    max_total_references: 12,
    supports_last_frame: true,
    billing: 'per_second',
  },
  'seedance2.0-fast': {
    label: 'Seedance 2.0 Fast',
    resolutions: ['480p', '720p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 15,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 9,
    supports_reference_videos: true,
    max_reference_videos: 3,
    supports_reference_audios: true,
    max_reference_audios: 3,
    max_total_references: 12,
    billing: 'per_second',
  },
  'seedance2.0-mini': {
    label: 'Seedance 2.0 Mini',
    resolutions: ['480p', '720p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 15,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 9,
    supports_reference_videos: true,
    max_reference_videos: 3,
    supports_reference_audios: true,
    max_reference_audios: 3,
    max_total_references: 12,
    billing: 'per_second',
  },
  'seedance2.0-fixed': {
    label: 'Seedance 2.0 Fixed',
    resolutions: ['480p', '720p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 15,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 9,
    supports_reference_videos: true,
    max_reference_videos: 3,
    supports_reference_audios: true,
    max_reference_audios: 3,
    max_total_references: 12,
    supports_last_frame: true,
    billing: 'per_request',
  },
  'seedance2.0-fast-fixed': {
    label: 'Seedance 2.0 Fast Fixed',
    resolutions: ['480p', '720p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 15,
    default_seconds: 5,
    modes: ['generate', 'edit', 'extend'],
    supports_reference_images: true,
    max_reference_images: 9,
    supports_reference_videos: true,
    max_reference_videos: 3,
    supports_reference_audios: true,
    max_reference_audios: 3,
    max_total_references: 12,
    billing: 'per_request',
  },
  'happywan': {
    label: 'HappyWan',
    resolutions: ['480p', '720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 2,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 10,
    supports_reference_videos: true,
    max_reference_videos: 5,
    supports_reference_audios: true,
    max_reference_audios: 5,
    max_total_references: 20,
    billing: 'per_second',
  },
  'happywan-fixed': {
    label: 'HappyWan Fixed',
    resolutions: ['480p', '720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 2,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 10,
    supports_reference_videos: true,
    max_reference_videos: 5,
    supports_reference_audios: true,
    max_reference_audios: 5,
    max_total_references: 20,
    billing: 'per_request',
  },
  'grok-imagine-video-1.5': {
    label: 'Grok Imagine Video 1.5',
    resolutions: ['480p', '720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3'],
    min_seconds: 1,
    max_seconds: 15,
    default_seconds: 6,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 14,
    supports_reference_videos: false,
    max_reference_videos: 0,
    supports_reference_audios: false,
    max_reference_audios: 0,
    max_total_references: 14,
    supports_last_frame: true,
    billing: 'per_second',
  },
  'wan-3.0': {
    label: 'Wan 3.0',
    resolutions: ['480p', '720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 2,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 10,
    supports_reference_videos: true,
    max_reference_videos: 5,
    supports_reference_audios: true,
    max_reference_audios: 5,
    max_total_references: 20,
    billing: 'per_second',
  },
  'magi2': {
    label: 'MAGI-2',
    resolutions: ['1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 30,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 10,
    supports_reference_videos: true,
    max_reference_videos: 5,
    supports_reference_audios: true,
    max_reference_audios: 5,
    max_total_references: 20,
    billing: 'per_request',
  },
  'minimax-h3': {
    label: 'MiniMax H3',
    resolutions: ['480p', '768p', '1088p', '1440p'],
    ratios: ['16:9', '9:16'],
    min_seconds: 3,
    max_seconds: 15,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 9,
    supports_reference_videos: false,
    max_reference_videos: 0,
    supports_reference_audios: true,
    max_reference_audios: 3,
    max_total_references: 12,
    supports_style: true,
    supports_seed: true,
    billing: 'per_second',
  },
  'muse-video': {
    label: 'Muse Video',
    resolutions: ['720p', '1080p'],
    ratios: ['16:9', '9:16'],
    min_seconds: 1,
    max_seconds: 30,
    default_seconds: 6,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 10,
    supports_reference_videos: false,
    max_reference_videos: 0,
    supports_reference_audios: false,
    max_reference_audios: 0,
    max_total_references: 10,
    billing: 'per_request',
  },
}

const dynamicCatalog = new Map<string, CatalogModelEntry>()

export function updateDynamicModelCatalog(entries: CatalogModelEntry[]) {
  dynamicCatalog.clear()
  for (const entry of entries) {
    if (entry?.id) dynamicCatalog.set(entry.id.toLocaleLowerCase(), entry)
  }
}

export function getCatalogModel(value: unknown): CatalogModelEntry | undefined {
  const key = String(value || '').trim().toLocaleLowerCase()
  return key ? dynamicCatalog.get(key) : undefined
}

export function classifyModelKind(value: unknown): ModelKind | null {
  const model = String(value || '').trim().toLocaleLowerCase()
  if (!MODEL_ID_PATTERN.test(model)) return null
  if (model.startsWith('gpt-') && !model.startsWith('gpt-image-')) return 'chat'
  const catalogHit = dynamicCatalog.get(model)
  if (catalogHit) return catalogHit.kind
  if (model in BUILTIN_VIDEO_SPECS || ['seedance', 'grok-imagine-video', 'wan-', 'magi', 'minimax-h', 'muse-video', 'sora', 'veo', 'kling', 'vidu'].some((p) => model.startsWith(p))) {
    return 'video'
  }
  if (model.startsWith('gpt-image-') && !model.includes('-codex')) return 'image'
  if (model.startsWith('nano-banana') || model.startsWith('nana-banana') || model.startsWith('seedream') || model.startsWith('grok-imagine-image')) return 'image'
  if (model.startsWith('gemini-') && (model.includes('image') || model.includes('banana'))) return 'image'
  return 'chat'
}

export function imageModelProtocol(value: unknown): ImageModelProtocol | null {
  const model = String(value || '').trim().toLocaleLowerCase()
  if (!MODEL_ID_PATTERN.test(model)) return null
  const catalogHit = dynamicCatalog.get(model)
  if (catalogHit && catalogHit.kind === 'image') {
    if (model.includes('banana') || String(catalogHit.description || '').toLowerCase().includes('仅支持 openai')) {
      return 'openai'
    }
    return catalogHit.protocol === 'gemini' ? 'gemini' : 'openai'
  }
  if (model.startsWith('gpt-image-') && !model.includes('-codex')) return 'openai'
  if (model.startsWith('nano-banana') || model.startsWith('nana-banana') || model.startsWith('seedream') || model.startsWith('grok-imagine-image')) return 'openai'
  if (model.startsWith('gemini-') && model.includes('banana')) return 'openai'
  if (model.startsWith('gemini-') && model.includes('image')) return 'gemini'
  return null
}

export function videoModelSpec(value: unknown): VideoModelSpec {
  const raw = String(value || '').trim()
  const model = raw.toLocaleLowerCase()
  if (model in BUILTIN_VIDEO_SPECS) return BUILTIN_VIDEO_SPECS[model]
  const catalogHit = dynamicCatalog.get(model)
  if (catalogHit?.video_spec) return catalogHit.video_spec
  if (model.startsWith('seedance2.5')) return BUILTIN_VIDEO_SPECS['seedance2.5']
  if (model.startsWith('seedance')) return BUILTIN_VIDEO_SPECS['seedance2.0']
  if (model.startsWith('grok-imagine-video')) return BUILTIN_VIDEO_SPECS['grok-imagine-video-1.5']
  if (model.startsWith('wan-')) return BUILTIN_VIDEO_SPECS['wan-3.0']
  return {
    label: raw || 'Video Model',
    resolutions: ['480p', '720p', '1080p'],
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    min_seconds: 4,
    max_seconds: 15,
    default_seconds: 5,
    modes: ['generate'],
    supports_reference_images: true,
    max_reference_images: 10,
    supports_reference_videos: false,
    max_reference_videos: 0,
    supports_reference_audios: false,
    max_reference_audios: 0,
    max_total_references: 10,
  }
}

export function fallbackModelGroups(value: unknown): string[] {
  const model = String(value || '').trim().toLocaleLowerCase()
  if (!model) return []
  if (model.startsWith('gpt-image-') && !model.includes('-codex')) {
    if (model.endsWith('-open')) return ['gpt-image 官转', 'gpt-image']
    return ['gpt-image']
  }
  if (model.startsWith('seedream-') || model.startsWith('grok-imagine-image') || model.startsWith('nano-banana') || model.startsWith('nana-banana') || model.startsWith('gemini-nano-banana')) {
    return ['画图分组']
  }
  if (model.startsWith('gemini-') && model.includes('image')) {
    return ['香蕉分组', '香蕉2大甩卖']
  }
  if (model in BUILTIN_VIDEO_SPECS || ['seedance', 'grok-imagine-video', 'wan-', 'magi', 'minimax-h', 'muse-video', 'sora', 'veo', 'kling', 'vidu'].some((p) => model.startsWith(p))) {
    return ['视频分组']
  }
  if (model.startsWith('gpt-6') || model.startsWith('gpt-5')) {
    return ['codex-pro-max', 'codex-pro']
  }
  if (model.startsWith('claude-')) {
    return ['cc max', 'kiro']
  }
  if (model.startsWith('gemini-')) {
    return ['gemini']
  }
  return []
}

export function inferDetectedGroups(rawModels: string[]): string[] {
  const groupVotes = new Map<string, number>()
  const groupTotals = new Map<string, number>()

  for (const entry of dynamicCatalog.values()) {
    for (const g of entry.groups || []) {
      groupTotals.set(g, (groupTotals.get(g) || 0) + 1)
    }
  }

  const seen = new Set<string>()
  const validModels: string[] = []
  let knownCatalogCount = 0
  for (const raw of rawModels) {
    const model = String(raw || '').trim()
    if (!model || seen.has(model)) continue
    seen.add(model)
    validModels.push(model)
    const hit = dynamicCatalog.get(model.toLocaleLowerCase())
    if (hit) knownCatalogCount += 1
    const groups = hit?.groups?.length ? hit.groups : fallbackModelGroups(model)
    for (const g of groups) {
      groupVotes.set(g, (groupVotes.get(g) || 0) + 1)
    }
  }

  // Prefer exact single-group Jaccard matches so superset groups (like gpt-image) don't match smaller subset groups
  const exactMatches: Array<{ jaccard: number; hits: number; name: string }> = []
  if (knownCatalogCount > 0 && groupTotals.size > 0) {
    for (const [name, hits] of groupVotes.entries()) {
      const gTotal = groupTotals.get(name) || 0
      if (!gTotal) continue
      const union = gTotal + knownCatalogCount - hits
      const jaccard = union > 0 ? hits / union : 0
      if (jaccard >= 0.88) {
        exactMatches.push({ jaccard, hits, name })
      }
    }
  }
  if (exactMatches.length) {
    exactMatches.sort((a, b) => (b.jaccard - a.jaccard) || (b.hits - a.hits) || a.name.localeCompare(b.name, 'zh-CN'))
    return exactMatches.slice(0, 4).map((s) => s.name)
  }

  const scored: Array<{ coverage: number; hits: number; name: string }> = []
  for (const [name, hits] of groupVotes.entries()) {
    const total = Math.max(1, groupTotals.get(name) || validModels.length || 1)
    const coverage = hits / total
    if (coverage >= 0.45 || (hits >= 2 && hits >= validModels.length * 0.5) || (!groupTotals.has(name) && hits >= Math.max(1, Math.ceil(validModels.length * 0.5)))) {
      scored.push({ coverage, hits, name })
    }
  }
  scored.sort((a, b) => (b.coverage - a.coverage) || (b.hits - a.hits) || a.name.localeCompare(b.name, 'zh-CN'))
  const detected = scored.slice(0, 4).map((s) => s.name)
  if (!detected.length && groupVotes.size) {
    let bestName = ''
    let bestHits = -1
    for (const [name, hits] of groupVotes.entries()) {
      if (hits > bestHits) {
        bestHits = hits
        bestName = name
      }
    }
    if (bestName) detected.push(bestName)
  }
  return detected
}

export function partitionModels(items: unknown[]) {
  const image_models: string[] = []
  const video_models: string[] = []
  const chat_models: string[] = []
  const all_models: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const rawObj = item as Record<string, unknown> | null
    const model = String(
      typeof item === 'string'
        ? item
        : (rawObj?.id || String(rawObj?.name || '').replace(/^models\//i, '') || ''),
    ).trim()
    if (!model || seen.has(model)) continue
    const kind = classifyModelKind(model)
    if (!kind) continue
    seen.add(model)
    all_models.push(model)
    if (kind === 'image') image_models.push(model)
    else if (kind === 'video') video_models.push(model)
    else chat_models.push(model)
  }
  const detected_groups = inferDetectedGroups(all_models)
  return { all_models, image_models, video_models, chat_models, detected_groups }
}

export function imageModelIds(items: unknown[]): string[] {
  return partitionModels(items).image_models
}

export function isExactImageModel(value: unknown): boolean {
  const model = String(value || '').trim().toLocaleLowerCase()
  return model.startsWith('gpt-image-') && model.endsWith('-exact')
}

export function isGptImageModel(value: unknown): boolean {
  const model = String(value || '').trim().toLocaleLowerCase()
  return model.startsWith('gpt-image-') && !model.includes('-codex')
}

export function isGptImage26Model(value: unknown): boolean {
  const model = String(value || '').trim().toLocaleLowerCase()
  return model.startsWith('gpt-image-2.6') && !model.includes('-codex')
}

export function isNanoBananaModel(value: unknown): boolean {
  const model = String(value || '').trim().toLocaleLowerCase()
  return model.startsWith('nano-banana') || model.startsWith('nana-banana') || model.startsWith('gemini-nano-banana')
}

export function normalizeNanoBananaSize(value: unknown): string {
  const size = String(value || '').trim()
  if (!size || size === 'auto') return ''
  const dimensions = size.match(/^(\d+)\s*[xX×]\s*(\d+)$/)
  if (dimensions && !/^0+$/.test(dimensions[1]) && !/^0+$/.test(dimensions[2])) {
    return `${dimensions[1].replace(/^0+(?=\d)/, '')}x${dimensions[2].replace(/^0+(?=\d)/, '')}`
  }
  const ratio = size.match(/^(\d+)\s*:\s*(\d+)$/)
  if (ratio && !/^0+$/.test(ratio[1]) && !/^0+$/.test(ratio[2])) {
    return `${ratio[1].replace(/^0+(?=\d)/, '')}:${ratio[2].replace(/^0+(?=\d)/, '')}`
  }
  const tier = size.match(/^([124])K$/i)
  if (tier) return `${tier[1].toUpperCase()}K`
  throw new Error('Nano Banana 尺寸必须是宽x高、宽:高或 1K/2K/4K')
}

export function modelQualityOptions(value: unknown): readonly ImageQuality[] {
  return QUALITY_OPTIONS[String(value || '').trim().toLocaleLowerCase()] || []
}
