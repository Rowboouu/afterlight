import type { VideoProvider } from "./types"
import { automaticYouTubeEnabled, automaticYouTubeEpisodes, cachedAutomaticYouTubeEpisodes } from './youtube-official'

// Publisher uploads. Available episodes and regions depend on each distributor.
const titles = [
  {
    id: 21712, malId: 33012, title: "ISLAND", publisher: "Ani-One Philippines",
    episodes: [{ number: 1, videoId: "ZHOh5LddxUs", audio: "ja" }],
  },
  {
    id: 1604, malId: 1604, title: "REBORN!", publisher: "Muse Philippines",
    episodes: [{ number: 1, videoId: "3wZaEo85M_g", audio: "ja" }],
  },
  {
    id: 196012, malId: 62048, title: "MAO", publisher: "Ani-One Philippines",
    episodes: [
      { number: 1, videoId: "9HrDA6qgFzs", audio: "ja" },
      { number: 2, videoId: "66_yhwtSFz4", audio: "ja" },
      { number: 3, videoId: "VCILBZP47eQ", audio: "ja" },
    ],
  },
]

const findTitle = (id: number) => titles.find(title => title.id === id || title.malId + 1_000_000_000 === id)

function episodeNumbers(animeId: number, discovered: { number: number }[]) {
  const episodes = [...(findTitle(animeId)?.episodes ?? []), ...discovered]
  return [...new Set(episodes.map(entry => entry.number))].sort((a, b) => a - b)
}

export function cachedOfficialEpisodes(animeId: number) {
  return episodeNumbers(animeId, cachedAutomaticYouTubeEpisodes(animeId))
}

export function officialEpisodeArtwork(animeId: number): Record<number, string> {
  return Object.fromEntries((findTitle(animeId)?.episodes ?? []).map(episode => [
    episode.number, `https://i.ytimg.com/vi/${episode.videoId}/mqdefault.jpg`,
  ]))
}

export const officialProvider: VideoProvider = {
  id: "official",
  label: "Official YouTube",
  match: anime => Boolean(findTitle(anime.id)) || automaticYouTubeEnabled(anime.id),
  async episodes(anime) {
    try {
      return episodeNumbers(anime.id, await automaticYouTubeEpisodes(anime.id))
    } catch (error) {
      const bundled = episodeNumbers(anime.id, [])
      if (bundled.length) return bundled
      throw error
    }
  },
  async resolve(anime, episode) {
    const title = findTitle(anime.id)
    const legacy = title?.episodes.find(item => item.number === episode)
    const discovered = (await automaticYouTubeEpisodes(anime.id).catch(error => {
      if (legacy) return []
      throw error
    })).filter(entry => entry.number === episode)
    const entries = new Map(discovered.map(entry => [entry.videoId, entry]))
    if (!entries.size && title && legacy) entries.set(legacy.videoId, { ...legacy, publisher: title.publisher })
    return [...entries.values()].map(entry => ({
      id: `official-${entry.videoId}`,
      provider: "official",
      label: entry.publisher,
      type: "youtube",
      url: `https://www.youtube.com/watch?v=${entry.videoId}`,
      audio: entry.audio,
    }))
  },
  healthy: () => true,
}
