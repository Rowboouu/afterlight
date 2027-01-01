export interface Item {
  id: number
  malId?: number
  title: string
  english?: string
  native?: string
  romaji?: string
  cover?: string
  banner?: string
  description?: string
  genres: string[]
  score?: number
  episodes?: number
  year?: number
  season?: string
  format?: string
  status?: string
  startDate?: string
  studios?: string[]
}

export interface AnimeDetail extends Item {
  airedEpisodeCount?: number
  characters: { id: number; name: string; image?: string; role?: string }[]
  related: Item[]
  recommendations: Item[]
  publisherLinks?: { name: string; url: string }[]
}

export interface EpisodeGrid {
  list: number[]
  knownSources: number[]
}

export type EpisodePreview = {
  thumbnail?: string
  alternateThumbnail?: string
  title?: string
}

export interface EpisodeAudioCounts {
  sub: number | null
  dub: number | null
}

export type HomeNewlyAiredResult = {
  status: "available"
  items: { anime: Item; episode: number; airingAt: number }[]
  availabilityCheckedAt: number | null
  availabilityRefreshed?: boolean
} | { status: "unavailable"; items: [] }

export type RankingPeriod = "today" | "week" | "month"

export interface AnikotoRankEntry {
  slug: string
  rank: number
  title: string
  poster?: string
  format?: string
  counts: EpisodeAudioCounts
}

export type AnikotoRankings = Record<RankingPeriod, AnikotoRankEntry[]>
export interface TopAnimeEntry extends AnikotoRankEntry {
  href: string
  animeId?: number
  malId?: number
  expected?: number
  description?: string
  year?: number
  genres?: string[]
  banner?: string
}
export type TopAnimeRankings = Record<RankingPeriod, TopAnimeEntry[]>

export interface SearchFilters {
  q?: string
  genre?: string
  year?: number
  season?: string
  format?: string
  status?: string
  airing?: "week"
  sort?: "popularity" | "rating" | "release" | "airing"
  page?: number
}

export interface CatalogSearchItem extends Item {
  airedEpisode?: { episode: number; airingAt: number }
}

export interface CatalogSearchResult {
  items: CatalogSearchItem[]
  page: number
  hasNext: boolean
  lastPage: number | null
}

export type LibraryStatus = "watching" | "completed" | "planned" | "on-hold" | "dropped"
export interface LibraryEntry { anime: Item; status?: LibraryStatus; favorite: boolean; updatedAt: number }
export interface LibraryFlags { animeId: number; status?: LibraryStatus; favorite: boolean }
export interface Progress { anime: Item; episode: number; position: number; duration: number; updatedAt: number }
export type SourceAvailability = "ready" | "pending" | "empty" | "unavailable"
export interface ProviderControl {
  id: string
  label: string
  enabled: boolean
  configured: boolean
}
export interface ProviderLookup {
  id: string
  label: string
  status: "pending" | "unavailable"
}
export interface Settings {
  quality: string
  speed: number
  subtitle: string
  autoplay: boolean
  autoNext: boolean
  provider: string
  directory: string
  autoSkip: boolean
}

export interface SubtitleTrack { label: string; language: string; url: string; type?: "vtt" | "srt" | "ass" }
export interface Segment { start: number; end: number }
export interface Source {
  id: string
  provider: string
  label: string
  type: "hls" | "mp4" | "webm" | "youtube" | "embed"
  url: string
  quality?: string
  audio?: string
  subtitles?: SubtitleTrack[]
  intro?: Segment
  outro?: Segment
}
export interface ConfiguredSource extends Omit<Source, "id" | "provider"> {
  id?: string
  animeId: number
  episode: number
}
