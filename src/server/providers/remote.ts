import type { VideoProvider } from "./types"
import { configuredSources } from "../library/store.ts"
import { anikotoEpisodes, anikotoSources, canLookupAnikoto } from "./anikoto"
import { hostedMode } from "../hosted/config"

const localSources = (animeId: number, episode?: number) => hostedMode() ? [] : configuredSources(animeId, episode)

export function configuredRemoteSources(animeId: number, episode: number) {
  return localSources(animeId, episode).flatMap(source => source.id ? [{
    id: source.id, provider: "remote", label: source.label, url: source.url, type: source.type,
    quality: source.quality, audio: source.audio, subtitles: source.subtitles, intro: source.intro, outro: source.outro,
  }] : [])
}

export const remoteProvider: VideoProvider = {
  id: "remote",
  label: "Remote streams",
  match: anime => canLookupAnikoto(anime.id) || localSources(anime.id).length > 0,
  async episodes(anime, options) {
    const configured = localSources(anime.id).map(source => source.episode)
    const discovered = await anikotoEpisodes(anime.id, options?.waitForRefresh).catch(error => {
      if (configured.length) return []
      throw error
    })
    return [...configured, ...discovered]
  },
  healthy: () => true,
  async resolve(anime, episode) {
    const configured = configuredRemoteSources(anime.id, episode)
    const discovered = await anikotoSources(anime.id, episode).catch(error => {
      if (configured.length) return []
      throw error
    })
    return [...configured, ...discovered]
  },
}
