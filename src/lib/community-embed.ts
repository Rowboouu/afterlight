export const FLIXCLOUD_EMBED_HOST = 'flixcloud.cc'

export function flixCloudEmbedUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string' || value.length > 180) return undefined
  let url: URL
  try { url = new URL(value) } catch { return undefined }
  if (url.origin !== `https://${FLIXCLOUD_EMBED_HOST}` || url.href !== value) return undefined
  if (url.username || url.password || url.hash || !/^\/e\/[A-Za-z0-9_-]+$/.test(url.pathname)) return undefined
  if (url.search && !/^\?v=[1-9]\d{0,2}$/.test(url.search)) return undefined
  return url
}
