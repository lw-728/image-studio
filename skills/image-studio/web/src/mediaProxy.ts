/**
 * 同源媒体代理。
 *
 * 图片 CDN（image.ai728.cloud 等）没有返回 Access-Control-Allow-Origin，
 * 浏览器里 fetch() 读取字节、或把图片画进 canvas 再 toBlob()，都会因为
 * 跨域被拒（表现为 "Failed to fetch" / 画布空白）。
 *
 * 展示用的 <img src> 直接用原地址（快、不额外占带宽）；
 * 需要“读取字节”的场景改走容器内置的 /media-proxy。
 */
const PROXY_HOST_PATTERN = /^(?:[a-z0-9-]+\.)*ai728\.cloud$|^api\.aikun\.chat$/i

export function isProxyableMedia(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false
  try {
    const parsed = new URL(url)
    if (parsed.hostname === window.location.hostname) return false
    return PROXY_HOST_PATTERN.test(parsed.hostname)
  } catch {
    return false
  }
}

/** 把外部图片地址转成同源代理地址；不满足条件时原样返回 */
export function mediaProxyUrl(url: string): string {
  if (!isProxyableMedia(url)) return url
  const parsed = new URL(url)
  // 注意：路径必须保留前导的 /（不能用 encodeURIComponent，否则 / 会变成 %2F，代理会判非法）
  const path = encodeURI(parsed.pathname || '/')
  const query = parsed.search ? `&q=${encodeURI(parsed.search.slice(1))}` : ''
  return `/media-proxy?h=${encodeURIComponent(parsed.hostname)}&p=${path}${query}`
}

/** 需要读取图片字节时用这个地址 */
export function mediaFetchUrl(url: string): string {
  return mediaProxyUrl(url)
}
