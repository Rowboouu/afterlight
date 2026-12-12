const brandingSuffixes = [
  'ani one philippines',
  'ani one asia',
  'muse philippines collection',
  'muse philippines',
  'muse asia',
  'gundam channel intl',
  'anime on tms official channel',
  'it s anime powered by remow',
  'itsanime',
] as const

function normalizeTitle(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/[×✕]/g, ' x ')
    .replace(/[’‘`´]/g, "'")
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\bs\s*(\d+)\b/g, 'season $1')
}

export function matchesYouTubePlaylist(title: string, aliases: readonly string[]): boolean {
  let normalized = normalizeTitle(title)
  for (const suffix of brandingSuffixes) {
    if (normalized.endsWith(` ${suffix}`)) {
      normalized = normalized.slice(0, -(suffix.length + 1)).trim()
      break
    }
  }
  return normalized.length > 0 && aliases.some((alias) => normalizeTitle(alias) === normalized)
}

const splitSeasonTitle = /^(.+) season (\d+) part 2$/
type SplitSeason = { season: number; offset: number; count: number; series: string[]; playlistAliases: string[] }
type Installment = { titles: readonly string[]; episodes?: number }

export function youtubeSplitSeason(installment: Installment, related: readonly Installment[]): SplitSeason | undefined {
  const count = installment.episodes
  if (!count || !Number.isSafeInteger(count) || count < 1) return undefined
  const matches = installment.titles.flatMap(title => {
    const match = splitSeasonTitle.exec(normalizeTitle(title))
    return match ? [{ name: match[1], season: Number(match[2]) }] : []
  })
  const season = matches[0]?.season
  if (!season || matches.some(match => match.season !== season)) return undefined
  const series = [...new Set(matches.map(match => match.name))]
  const seasonTitles = series.map(name => `${name} season ${season}`)
  const previousTitles = new Set(seasonTitles.flatMap(title => [title, `${title} part 1`]))
  const preceding = related.filter(item => item.titles.some(title => previousTitles.has(normalizeTitle(title))))
  const offset = preceding[0]?.episodes
  if (preceding.length !== 1 || !offset || !Number.isSafeInteger(offset) || offset < 1) return undefined
  return { season, offset, count, series, playlistAliases: [...series, ...seasonTitles] }
}

export function youtubeSplitEpisodeNumber(title: string, split: SplitSeason): number | undefined {
  if (!youtubeEpisodeNumber(title)) return undefined
  const normalized = title.normalize('NFKC')
  const entries = [...normalized.matchAll(/\bS(\d{1,2})E(\d{1,4})\b/gi)]
  const prefix = normalized.split(/\b(?:episode|ep\.?)\s*#?\s*\d+\b/i)[0]
  if (entries.length !== 1 || Number(entries[0][1]) !== split.season || !matchesYouTubePlaylist(prefix, split.series)) return undefined
  const number = Number(entries[0][2]) - split.offset
  return number >= 1 && number <= split.count ? number : undefined
}

export function youtubeEpisodeNumber(title: string): number | undefined {
  const normalized = title.normalize('NFKC')
  if (/\b(?:trailer|teaser|preview|clip|highlight|compilation|recap)\b|預告|预告|合集|片段/i.test(normalized)) return undefined
  if (/\b\d{1,4}\s*(?:[.\-/–—&]|to|through)\s*#?\d{1,4}\b/i.test(normalized)) return undefined

  const patterns = [
    /\bepisode\s*#?\s*(\d+)\b/gi,
    /\bep\.?\s*#?\s*(\d+)\b/gi,
  ]
  const found: number[] = []
  for (const pattern of patterns) {
    for (const match of normalized.matchAll(pattern)) found.push(Number(match[1]))
  }
  // Some Ani-One uploads use a standalone number after the series title.
  if (!found.length) {
    for (const match of normalized.matchAll(/(?:^|[^\p{L}\p{N}_])#(\d+)\b/gu)) found.push(Number(match[1]))
  }
  if (found.length !== 1 || !Number.isSafeInteger(found[0]) || found[0] < 1) return undefined
  return found[0]
}
