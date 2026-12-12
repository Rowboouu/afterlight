import type { AnimeDetail, Item } from '@/lib/contracts'
import { getAnime } from '../catalog'
import { cached } from '../catalog-request'
import { getYoutubeChannelPlaylists, getYoutubePlaylistVideos, getYoutubePlaylists, getYoutubeVideos, type YoutubeVideo } from './youtube-api'
import { matchesYouTubePlaylist, youtubeEpisodeNumber, youtubeSplitEpisodeNumber, youtubeSplitSeason } from './youtube-matching'

const publishers = new Map([
  ['UCZGEjiTMwMv-Mf-t3VLBlJQ', 'Ani-One Philippines'],
  ['UC6sKhWSlPSWIh6e4ukisDHQ', 'Muse Philippines'],
  ['UCqScTt-VAg99JuGt6RxfWWw', 'Muse Philippines Collection'],
  ['UC0wNSTMWIL3qaorLx0jie6A', 'Ani-One Asia'],
  ['UCGbshtvS9t-8CW11W7TooQg', 'Muse Asia'],
  ['UCejtUitnpnf8Be-v5NuDSLw', 'Gundam Channel INTL'],
  ['UCzGf0DdUJVrsbcWL3e_tK1Q', 'TMS Entertainment'],
  ['UCsj_CYajUSQ2ca8bYCMan9g', 'It’s Anime (REMOW)'],
])

export type OfficialEpisode = { number: number; videoId: string; publisher: string; audio?: string }

const lookupSeconds = 300
const lookupTimeoutMs = 5_000
const maximumPlaylists = 4
const maxCachedTitles = 128
const recentEpisodes = new Map<string, { expiresAt: number; episodes: OfficialEpisode[] }>()

export function automaticYouTubeEnabled(animeId: number) {
  return Number.isSafeInteger(animeId) && animeId > 0 && Boolean(process.env.AFTERLIGHT_YOUTUBE_API_KEY?.trim())
}

function regionCode() {
  const configured = process.env.AFTERLIGHT_YOUTUBE_REGION?.trim().toUpperCase()
  return configured && /^[A-Z]{2}$/.test(configured) ? configured : 'PH'
}

function allowedPlaylistIds(anime: AnimeDetail) {
  return (anime.publisherLinks ?? []).flatMap(link => {
    if (link.name !== 'YouTube') return []
    const url = new URL(link.url)
    const id = url.searchParams.get('list')
    return url.origin === 'https://www.youtube.com' && url.pathname === '/playlist' && id && /^[\w-]{10,80}$/.test(id) ? [id] : []
  })
}

function isPlayable(video: YoutubeVideo, country: string) {
  const restrictions = video.regionRestriction
  return video.embeddable && video.privacyStatus === 'public'
    && (video.liveBroadcastContent === undefined || video.liveBroadcastContent === 'none')
    && video.durationSeconds >= 600 && video.durationSeconds <= 5_400
    && (!restrictions?.allowed || restrictions.allowed.includes(country))
    && !restrictions?.blocked?.includes(country)
}

function animeAliases(anime: Item) {
  return [anime.title, anime.english, anime.romaji, anime.native].filter((title): title is string => Boolean(title))
}

async function lookup(anime: AnimeDetail, key: string, country: string, signal: AbortSignal) {
  const playlistIds = allowedPlaylistIds(anime)
  const aliases = animeAliases(anime)
  let split: ReturnType<typeof youtubeSplitSeason>
  let playlists = playlistIds.length
    ? (await getYoutubePlaylists(key, playlistIds, signal)).filter(playlist => playlistIds.includes(playlist.id) && publishers.has(playlist.channelId)) : []
  if (!playlists.length) {
    const catalogs = await Promise.allSettled([...publishers.keys()].map(channel => cached(`youtube-playlists:${channel}`, 1_800,
      () => getYoutubeChannelPlaylists(key, channel, signal))))
    const available = catalogs.flatMap(result => result.status === 'fulfilled' ? result.value : [])
    if (!available.length && catalogs.every(result => result.status === 'rejected')) throw new Error('YouTube playlists are unavailable')
    playlists = available.filter(playlist => publishers.has(playlist.channelId) && matchesYouTubePlaylist(playlist.title, aliases))
    if (!playlists.length) {
      split = youtubeSplitSeason({ titles: aliases, episodes: anime.episodes },
        anime.related.map(item => ({ titles: animeAliases(item), episodes: item.episodes })))
      if (split) {
        const splitAliases = split.playlistAliases
        playlists = available.filter(playlist => publishers.has(playlist.channelId) && matchesYouTubePlaylist(playlist.title, splitAliases))
      }
    }
  }

  const candidates = await Promise.allSettled(playlists.slice(0, maximumPlaylists).map(async playlist => {
    const publisher = publishers.get(playlist.channelId)
    if (!publisher) return []
    const ids = await getYoutubePlaylistVideos(key, playlist.id, signal)
    const videos = await getYoutubeVideos(key, ids, signal)
    return videos.flatMap((video): OfficialEpisode[] => {
      if (video.channelId !== playlist.channelId || !isPlayable(video, country)) return []
      const number = split ? youtubeSplitEpisodeNumber(video.title, split) : youtubeEpisodeNumber(video.title)
      if (!number || (anime.episodes && number > anime.episodes)) return []
      return [{ number, videoId: video.id, publisher, audio: video.audioLanguage }]
    })
  }))
  if (candidates.length && candidates.every(result => result.status === 'rejected')) throw new Error('YouTube videos are unavailable')
  const entries = candidates.flatMap(result => result.status === 'fulfilled' ? result.value : [])
  return [...new Map(entries.map(entry => [entry.videoId, entry])).values()]
}

export function cachedAutomaticYouTubeEpisodes(animeId: number) {
  if (!automaticYouTubeEnabled(animeId)) return []
  const saved = recentEpisodes.get(`${animeId}:${regionCode()}`)
  return saved && saved.expiresAt > Date.now() ? saved.episodes : []
}

export async function automaticYouTubeEpisodes(animeId: number): Promise<OfficialEpisode[]> {
  if (!automaticYouTubeEnabled(animeId)) return []
  const key = process.env.AFTERLIGHT_YOUTUBE_API_KEY!.trim()
  const country = regionCode()
  const titleKey = `${animeId}:${country}`
  return cached(`youtube-episodes:${titleKey}`, lookupSeconds, async () => {
    const signal = AbortSignal.timeout(lookupTimeoutMs)
    // Metadata requests may already be queued. Keep the source lookup bounded.
    const anime = await new Promise<AnimeDetail | null>((resolve, reject) => {
      const abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      void getAnime(animeId).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
    const episodes = anime?.id === animeId ? await lookup(anime, key, country, signal) : []
    recentEpisodes.delete(titleKey)
    recentEpisodes.set(titleKey, { episodes, expiresAt: Date.now() + lookupSeconds * 1_000 })
    if (recentEpisodes.size > maxCachedTitles) recentEpisodes.delete(recentEpisodes.keys().next().value!)
    return episodes
  }).catch(() => [])
}
