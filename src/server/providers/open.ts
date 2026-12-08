import type { VideoProvider } from "./types"

const sources = [
  { id: "bbb-archive", label: "Internet Archive", type: "mp4", url: "https://archive.org/download/BigBuckBunny_328/BigBuckBunny_512kb.mp4" },
  { id: "bbb-hls", label: "Mux HLS", type: "hls", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" },
  { id: "bbb-blender", label: "Blender Foundation on YouTube", type: "youtube", url: "https://www.youtube.com/watch?v=YE7VzlLtp-4" },
] as const

export const openProvider: VideoProvider = {
  id: "open",
  label: "Open films",
  match: anime => anime.id === -1,
  episodes: anime => anime.id === -1 ? [1] : [],
  async resolve(anime, episode) {
    return anime.id === -1 && episode === 1
      ? sources.map(source => ({ ...source, provider: "open" }))
      : []
  },
  healthy: () => true,
}
