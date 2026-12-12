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
