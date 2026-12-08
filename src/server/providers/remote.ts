import type { VideoProvider } from "./types"
import { configuredSources } from "../library/store.ts"
import { anikotoEpisodes, anikotoSources, canLookupAnikoto } from "./anikoto"

export const remoteProvider: VideoProvider = {
  id: "remote",
  label: "Remote streams",
  match: anime => canLookupAnikoto(anime.id) || configuredSources(anime.id).length > 0,
  async episodes(anime, options) {
    return [...configuredSources(anime.id).map(source => source.episode), ...await anikotoEpisodes(anime.id, options?.waitForRefresh)]
  },
  healthy: () => true,
  async resolve(anime, episode) {
    const configured = configuredSources(anime.id, episode).flatMap(source => source.id ? [{
      id: source.id, provider: "remote", label: source.label, url: source.url, type: source.type,
      quality: source.quality, audio: source.audio, subtitles: source.subtitles, intro: source.intro, outro: source.outro,
    }] : [])
    return [...configured, ...await anikotoSources(anime.id, episode)]
  },
}
