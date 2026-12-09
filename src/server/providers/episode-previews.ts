import { cached, jikan } from "../catalog-request"

export type EpisodePreview = { thumbnail?: string; title?: string }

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

const PREVIEW_TTL_SECONDS = 6 * 60 * 60

function safeThumbnail(value: unknown): string | undefined {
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

function addPage(target: Record<number, EpisodePreview>, value: unknown) {
  if (!Array.isArray(value)) return
  for (const item of value as JikanEpisode[]) {
    const label = typeof item?.episode === "string" ? /^(?:Episode\s+)?([1-9]\d*)$/i.exec(item.episode.trim()) : null
    const number = label ? Number(label[1]) : item?.mal_id
    if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1) continue
    const preview: EpisodePreview = {}
    if (typeof item.title === "string" && item.title.trim()) preview.title = item.title.trim()
    const thumbnail = safeThumbnail(item.images?.jpg?.image_url)
    if (thumbnail) preview.thumbnail = thumbnail
    if (preview.title || preview.thumbnail) target[number] = preview
  }
}

export function getEpisodePreviews(malId: number): Promise<Record<number, EpisodePreview>> {
  if (!Number.isSafeInteger(malId) || malId < 1) return Promise.resolve({})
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
