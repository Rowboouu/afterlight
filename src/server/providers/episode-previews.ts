import type { EpisodePreview } from "@/lib/contracts"
import { cached, jikan } from "../catalog-request"
import { readBoundedJson } from "../bounded-upstream"

export class EpisodePreviewRateLimitError extends Error {
  readonly retryAfterMs: number

  constructor(retryAfter: string | null) {
    super("Episode preview provider rate limit reached.")
    this.name = "EpisodePreviewRateLimitError"
    const now = Date.now()
    const retryAt = retryAfter && /^\d+$/.test(retryAfter)
      ? now + Number(retryAfter) * 1_000
      : Date.parse(retryAfter ?? "")
    this.retryAfterMs = Number.isFinite(new Date(retryAt).getTime()) ? Math.max(1_000, retryAt - now) : 60_000
  }
}

type JikanEpisode = {
  mal_id?: unknown
  episode?: unknown
  title?: unknown
  images?: { jpg?: { image_url?: unknown } }
}

type JikanPage = {
  data?: unknown
  pagination?: { last_visible_page?: unknown }
}

type AniZipResponse = {
  mappings?: { mal_id?: unknown }
  episodes?: Record<string, { episode?: unknown; image?: unknown; title?: { en?: unknown } } | undefined>
}

const PREVIEW_TTL_SECONDS = 6 * 60 * 60
const MAX_ANIZIP_RESPONSE_BYTES = 2_000_000

export function safeJikanImage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return undefined
    const isMalImage = url.hostname === "cdn.myanimelist.net" && url.pathname.startsWith("/images/")
    const isCrunchyrollImage = url.hostname === "img1.ak.crunchyroll.com" && url.pathname.startsWith("/i/")
    if (!isMalImage && !isCrunchyrollImage) return undefined
    return url.href
  } catch {
    return undefined
  }
}

export function safeAniZipImage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== "https:" || url.hostname !== "artworks.thetvdb.com" ||
      url.port || url.username || url.password || url.hash || url.search) return undefined
    if (!/^\/banners\/(?:episodes|v4\/episode)\/[\w/.-]+\.(?:jpg|jpeg|png|webp)$/i.test(url.pathname)) return undefined
    return url.href
  } catch {
    return undefined
  }
}

export function readCachedEpisodePreviews(value: unknown): Record<number, EpisodePreview> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const previews: Record<number, EpisodePreview> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!/^[1-9]\d{0,4}$/.test(key) || Number(key) > 10_000 || !entry || typeof entry !== "object") continue
    const preview = entry as Partial<EpisodePreview>
    const thumbnail = safeAniZipImage(preview.thumbnail) ?? safeJikanImage(preview.thumbnail)
    const alternateThumbnail = safeJikanImage(preview.alternateThumbnail)
    const title = typeof preview.title === "string" ? preview.title.trim().slice(0, 300) : undefined
    if (thumbnail || alternateThumbnail || title) previews[Number(key)] = { thumbnail, alternateThumbnail, title }
  }
  return previews
}

function addPage(target: Record<number, EpisodePreview>, value: unknown) {
  if (!Array.isArray(value)) return
  for (const item of value as JikanEpisode[]) {
    const label = typeof item?.episode === "string" ? /^(?:Episode\s+)?([1-9]\d*)$/i.exec(item.episode.trim()) : null
    const number = label ? Number(label[1]) : item?.mal_id
    if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1) continue
    const preview: EpisodePreview = {}
    if (typeof item.title === "string" && item.title.trim()) preview.title = item.title.trim()
    const thumbnail = safeJikanImage(item.images?.jpg?.image_url)
    if (thumbnail) preview.thumbnail = thumbnail
    if (preview.title || preview.thumbnail) target[number] = preview
  }
}

function getJikanPreviews(malId: number): Promise<Record<number, EpisodePreview>> {
  return cached(`episode-previews:${malId}`, PREVIEW_TTL_SECONDS, async () => {
    const previews: Record<number, EpisodePreview> = {}
    const first = await jikan<JikanPage>(`/anime/${malId}/videos/episodes?page=1`)
    addPage(previews, first.data)

    const lastPage = first.pagination?.last_visible_page
    if (typeof lastPage === "number" && Number.isSafeInteger(lastPage) && lastPage > 1) {
      const second = await jikan<JikanPage>(`/anime/${malId}/videos/episodes?page=2`).catch(() => undefined)
      addPage(previews, second?.data)
    }
    return previews
  })
}

export function getAniZipEpisodePreviews(malId: number): Promise<Record<number, EpisodePreview>> {
  return cached(`anizip-episode-images:${malId}`, PREVIEW_TTL_SECONDS, async () => {
    const url = new URL("https://api.ani.zip/mappings")
    url.searchParams.set("mal_id", String(malId))
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(4_000),
    })
    if (response.status === 404) return {}
    if (response.status === 429) throw new EpisodePreviewRateLimitError(response.headers.get("retry-after"))
    if (!response.ok) throw new Error("AniZip episode images are unavailable.")
    const data = (await readBoundedJson(response, MAX_ANIZIP_RESPONSE_BYTES, "AniZip response too large or invalid")) as AniZipResponse | null
    if (data?.mappings?.mal_id !== malId || !data.episodes || typeof data.episodes !== "object" || Array.isArray(data.episodes)) {
      throw new Error("AniZip returned invalid episode metadata.")
    }
    const images: Record<number, EpisodePreview> = {}
    for (const [key, entry] of Object.entries(data.episodes)) {
      if (!/^[1-9]\d{0,4}$/.test(key) || Number(key) > 10_000 || String(entry?.episode ?? "") !== key) continue
      const image = safeAniZipImage(entry?.image)
      if (image) {
        const title = typeof entry?.title?.en === "string" && entry.title.en.trim() ? entry.title.en.trim().slice(0, 300) : undefined
        images[Number(key)] = { thumbnail: image, title }
      }
    }
    return images
  })
}

export async function getEpisodePreviewMetadata(malId: number, episodes?: readonly number[]): Promise<Record<number, EpisodePreview>> {
  if (!Number.isSafeInteger(malId) || malId < 1) return {}
  const [images, jikanPreviews] = await Promise.all([
    getAniZipEpisodePreviews(malId).catch((): Record<number, EpisodePreview> => ({})),
    getJikanPreviews(malId).catch((): Record<number, EpisodePreview> => ({})),
  ])
  const previews: Record<number, EpisodePreview> = {}
  const numbers = (episodes ?? [...new Set([...Object.keys(images), ...Object.keys(jikanPreviews)])].map(Number))
    .filter((episode) => Number.isSafeInteger(episode) && episode >= 1 && episode <= 10_000)
  for (const episode of numbers) {
    const image = images[episode]
    const jikanPreview = jikanPreviews[episode]
    if (image) previews[episode] = { thumbnail: image.thumbnail, alternateThumbnail: jikanPreview?.thumbnail, title: jikanPreview?.title ?? image.title }
    else if (jikanPreview) previews[episode] = jikanPreview
  }
  return previews
}
