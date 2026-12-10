import type { VideoProvider } from "./types"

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
  {
    id: 212888, malId: 64340, title: "Overgeared", publisher: "Crunchyroll",
    episodes: [{ number: 1, videoId: "5LM0iTQrnP4", audio: undefined }],
  },
]

const findTitle = (id: number) => titles.find(title => title.id === id || title.malId + 1_000_000_000 === id)

export function officialEpisodeArtwork(animeId: number): Record<number, string> {
  return Object.fromEntries((findTitle(animeId)?.episodes ?? []).map(episode => [
    episode.number, `https://i.ytimg.com/vi/${episode.videoId}/mqdefault.jpg`,
  ]))
}

export const officialProvider: VideoProvider = {
  id: "official",
  label: "Official YouTube",
  match: anime => Boolean(findTitle(anime.id)),
  episodes: anime => findTitle(anime.id)?.episodes.map(episode => episode.number) ?? [],
  async resolve(anime, episode) {
    const title = findTitle(anime.id)
    const entry = title?.episodes.find(item => item.number === episode)
    if (!title || !entry) return []
    return [{
      id: `official-${entry.videoId}`,
      provider: "official",
      label: title.publisher,
      type: "youtube",
      url: `https://www.youtube.com/watch?v=${entry.videoId}`,
      audio: entry.audio,
    }]
  },
  healthy: () => true,
}
