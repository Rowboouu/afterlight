import type { AnimeDetail, Source } from '@/lib/contracts'
import type { VideoProvider } from './types'
import { readBoundedJson } from '../bounded-upstream'

const apiUrl = 'https://commons.wikimedia.org/w/api.php'
const allowedFileHost = 'upload.wikimedia.org'
const timeoutMs = 4_000
const maxResponseBytes = 512_000
const cacheTtlMs = 60 * 60 * 1_000

const films = [
  {
    id: -2,
    title: 'Namakura Gatana',
    english: 'The Dull Sword',
    native: 'なまくら刀',
    romaji: 'Namakura Gatana',
    cover: '/namakura-gatana.jpg',
    year: 1917,
    startDate: '1917',
    sourceTitle: "Kouichi Jun'ichi - Namakura Gatana (1917) - 4-minute restored version.webm",
    directUrl: 'https://upload.wikimedia.org/wikipedia/commons/b/bf/Kouichi_Jun%27ichi_-_Namakura_Gatana_%281917%29_-_4-minute_restored_version.webm',
    author: "Jun'ichi Kōuchi",
    description: 'A short silent Japanese animated film about a samurai and his newly purchased sword. This restored version is hosted by Wikimedia Commons and is in the public domain.',
  },
  {
    id: -3,
    title: "Tarō's Train",
    english: "Tarō's Train",
    native: '太郎さんの汽車',
    romaji: 'Tarō-san no kisha',
    cover: '/taros-train.jpg',
    year: 1929,
    startDate: '1929',
    sourceTitle: 'Tarô-san no kisha (1929).webm',
    directUrl: 'https://upload.wikimedia.org/wikipedia/commons/8/83/Tar%C3%B4-san_no_kisha_%281929%29.webm',
    author: 'Yasuji Murata',
    description: "A 1929 Japanese animated film directed by Yasuji Murata. The film is hosted by Wikimedia Commons and is in the public domain.",
  },
] as const

export const commonsFilms: AnimeDetail[] = films.map(film => ({
  id: film.id,
  title: film.title,
  english: film.english,
  native: film.native,
  romaji: film.romaji,
  cover: film.cover,
  description: film.description,
  genres: ['Animation', 'Silent film'],
  episodes: 1,
  year: film.year,
  startDate: film.startDate,
  format: 'MOVIE',
  status: 'FINISHED',
  studios: [film.author],
  characters: [],
  related: [],
  recommendations: [],
}))

const cache = new Map<string, { expires: number; url: string }>()

function allowedDirectFile(rawUrl: string, mime: string): boolean {
  try {
    const url = new URL(rawUrl)
    return url.protocol === 'https:' && url.hostname === allowedFileHost &&
      url.pathname.toLowerCase().endsWith('.webm') && mime.toLowerCase() === 'video/webm'
  } catch {
    return false
  }
}

async function lookupFile(title: string): Promise<string | undefined | null> {
  const cached = cache.get(title)
  if (cached && cached.expires > Date.now()) return cached.url

  const url = new URL(apiUrl)
  url.searchParams.set('action', 'query')
  url.searchParams.set('format', 'json')
  url.searchParams.set('formatversion', '2')
  url.searchParams.set('prop', 'imageinfo')
  url.searchParams.set('iiprop', 'url|mime|extmetadata')
  url.searchParams.set('iiextmetadatafilter', 'LicenseShortName')
  url.searchParams.set('titles', `File:${title}`)

  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json', 'User-Agent': 'Afterlight/1.0 (local media library)' },
      redirect: 'error',
    })
    if (!response.ok) return undefined
    const payload = await readBoundedJson(response, maxResponseBytes, 'Wikimedia response too large or invalid') as {
      query?: { pages?: Array<{ imageinfo?: Array<{ url?: string; mime?: string; extmetadata?: { LicenseShortName?: { value?: string } } }> }> }
    }
    const info = payload.query?.pages?.[0]?.imageinfo?.[0]
    const license = info?.extmetadata?.LicenseShortName?.value
    if (!info?.url || !info.mime || !allowedDirectFile(info.url, info.mime) || license?.toLowerCase() !== 'public domain') return null
    const media = new URL(info.url)
    media.search = ''
    cache.set(title, { url: media.href, expires: Date.now() + cacheTtlMs })
    return media.href
  } catch {
    return undefined
  }
}

function filmFor(id: number) {
  const canonicalId = id === 6654 ? -2 : id === 5873 ? -3 : id
  return films.find(film => film.id === canonicalId)
}

export const commonsProvider: VideoProvider = {
  id: 'commons',
  label: 'Wikimedia Commons',
  match: anime => Boolean(filmFor(anime.id)),
  episodes: anime => filmFor(anime.id) ? [1] : [],
  async resolve(anime, episode): Promise<Source[]> {
    const film = filmFor(anime.id)
    if (!film || episode !== 1) return []
    const file = await lookupFile(film.sourceTitle)
    if (file === null) return []
    return [{
      id: `commons-${film.id}`,
      provider: 'commons',
      label: 'Wikimedia Commons · Public domain',
      type: 'webm',
      url: file ?? film.directUrl,
    }]
  },
  healthy: () => true,
}
