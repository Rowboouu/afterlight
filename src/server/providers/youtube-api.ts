export type YoutubePlaylist = { id: string; title: string; channelId: string }

export type YoutubeVideo = {
  id: string
  title: string
  channelId: string
  durationSeconds: number
  embeddable: boolean
  privacyStatus: string
  regionRestriction?: { allowed?: string[]; blocked?: string[] }
  audioLanguage?: string
  liveBroadcastContent?: string
}

const apiRoot = 'https://www.googleapis.com/youtube/v3/'
const timeoutMs = 12_000
const maxResponseBytes = 2_000_000

function validKey(key: string) {
  return typeof key === 'string' && key.length > 0 && key.length <= 256 && !/[\r\n]/.test(key)
}

function validId(id: string) {
  return typeof id === 'string' && /^[\w-]{1,100}$/.test(id)
}

function validVideoId(id: string) {
  return /^[\w-]{11}$/.test(id)
}

async function request(endpoint: 'playlists' | 'playlistItems' | 'videos', key: string, params: Record<string, string>, signal: AbortSignal): Promise<unknown> {
  if (!validKey(key)) throw new Error('YouTube API key is invalid')
  const url = new URL(endpoint, apiRoot)
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
  const response = await fetch(url, {
    method: 'GET',
    headers: { accept: 'application/json', 'X-Goog-Api-Key': key },
    signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]),
    cache: 'no-store',
    redirect: 'error',
  })
  if (!response.ok) throw new Error('YouTube API request failed')
  const declaredLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > maxResponseBytes) throw new Error('YouTube API response too large')
  const body = await response.text()
  if (body.length > maxResponseBytes) throw new Error('YouTube API response too large')
  try { return JSON.parse(body) as unknown } catch { throw new Error('YouTube API response was invalid') }
}

function rows(value: unknown): Record<string, unknown>[] {
  if (!value || typeof value !== 'object') return []
  const items = (value as { items?: unknown }).items
  if (!Array.isArray(items)) return []
  return items.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object' && !Array.isArray(item))
}

function pageToken(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  const token = (value as { nextPageToken?: unknown }).nextPageToken
  return typeof token === 'string' && token.length <= 512 ? token : undefined
}

function playlist(row: Record<string, unknown>): YoutubePlaylist | undefined {
  const id = row.id
  const snippet = row.snippet
  if (typeof id !== 'string' || !validId(id) || !snippet || typeof snippet !== 'object') return undefined
  const data = snippet as { title?: unknown; channelId?: unknown }
  if (typeof data.title !== 'string' || typeof data.channelId !== 'string' || !validId(data.channelId)) return undefined
  return { id, title: data.title.slice(0, 500), channelId: data.channelId }
}

function durationSeconds(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value)
  if (!match) return undefined
  const seconds = Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0)
  return Number.isSafeInteger(seconds) ? seconds : undefined
}

function video(row: Record<string, unknown>): YoutubeVideo | undefined {
  const id = row.id
  const snippet = row.snippet
  const details = row.contentDetails
  const status = row.status
  if (typeof id !== 'string' || !validVideoId(id) || !snippet || typeof snippet !== 'object' || !details || typeof details !== 'object' || !status || typeof status !== 'object') return undefined
  const s = snippet as { title?: unknown; channelId?: unknown; defaultAudioLanguage?: unknown; liveBroadcastContent?: unknown }
  const d = details as { duration?: unknown; regionRestriction?: unknown }
  const st = status as { embeddable?: unknown; privacyStatus?: unknown }
  const seconds = durationSeconds(d.duration)
  if (typeof s.title !== 'string' || typeof s.channelId !== 'string' || !validId(s.channelId) || seconds === undefined || typeof st.embeddable !== 'boolean' || typeof st.privacyStatus !== 'string') return undefined
  let regionRestriction: YoutubeVideo['regionRestriction']
  if (d.regionRestriction && typeof d.regionRestriction === 'object') {
    const region = d.regionRestriction as { allowed?: unknown; blocked?: unknown }
    const allowed = Array.isArray(region.allowed) && region.allowed.every(item => typeof item === 'string') ? region.allowed.slice(0, 300) as string[] : undefined
    const blocked = Array.isArray(region.blocked) && region.blocked.every(item => typeof item === 'string') ? region.blocked.slice(0, 300) as string[] : undefined
    regionRestriction = { ...(allowed ? { allowed } : {}), ...(blocked ? { blocked } : {}) }
  }
  return {
    id, title: s.title.slice(0, 500), channelId: s.channelId, durationSeconds: seconds,
    embeddable: st.embeddable, privacyStatus: st.privacyStatus.slice(0, 40),
    ...(regionRestriction ? { regionRestriction } : {}),
    ...(typeof s.defaultAudioLanguage === 'string' ? { audioLanguage: s.defaultAudioLanguage.slice(0, 40) } : {}),
    ...(typeof s.liveBroadcastContent === 'string' ? { liveBroadcastContent: s.liveBroadcastContent.slice(0, 40) } : {}),
  }
}

export async function getYoutubeChannelPlaylists(key: string, channelId: string, signal: AbortSignal): Promise<YoutubePlaylist[]> {
  if (!validId(channelId)) throw new Error('YouTube channel ID is invalid')
  const result: YoutubePlaylist[] = []
  let token: string | undefined
  for (let page = 0; page < 4; page++) {
    const params: Record<string, string> = { part: 'snippet', channelId, maxResults: '50' }
    if (token) params.pageToken = token
    const data = await request('playlists', key, params, signal)
    result.push(...rows(data).slice(0, 50).map(playlist).filter((item): item is YoutubePlaylist => !!item))
    token = pageToken(data)
    if (!token) break
  }
  return result
}

export async function getYoutubePlaylists(key: string, ids: readonly string[], signal: AbortSignal): Promise<YoutubePlaylist[]> {
  const result: YoutubePlaylist[] = []
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50).filter(validId)
    if (!batch.length) continue
    const data = await request('playlists', key, { part: 'snippet', id: batch.join(','), maxResults: '50' }, signal)
    result.push(...rows(data).slice(0, 50).map(playlist).filter((item): item is YoutubePlaylist => !!item))
  }
  return result
}

export async function getYoutubePlaylistVideos(key: string, playlistId: string, signal: AbortSignal): Promise<string[]> {
  if (!validId(playlistId)) throw new Error('YouTube playlist ID is invalid')
  const result: string[] = []
  let token: string | undefined
  for (let page = 0; page < 5; page++) {
    const params: Record<string, string> = { part: 'snippet', playlistId, maxResults: '50' }
    if (token) params.pageToken = token
    const data = await request('playlistItems', key, params, signal)
    for (const row of rows(data).slice(0, 50)) {
      const snippet = row.snippet
      if (!snippet || typeof snippet !== 'object') continue
      const resource = (snippet as { resourceId?: unknown }).resourceId
      if (!resource || typeof resource !== 'object') continue
      const id = (resource as { videoId?: unknown }).videoId
      if (typeof id === 'string' && validVideoId(id)) result.push(id)
    }
    token = pageToken(data)
    if (!token) break
  }
  return result
}

export async function getYoutubeVideos(key: string, ids: readonly string[], signal: AbortSignal): Promise<YoutubeVideo[]> {
  const unique = [...new Set(ids.filter(validVideoId))]
  const result: YoutubeVideo[] = []
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50)
    const data = await request('videos', key, { part: 'snippet,contentDetails,status', id: batch.join(','), maxResults: '50' }, signal)
    result.push(...rows(data).slice(0, 50).map(video).filter((item): item is YoutubeVideo => !!item))
  }
  return result
}
