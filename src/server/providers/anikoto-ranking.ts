import 'server-only'

import type { AnikotoRankEntry, AnikotoRankings, RankingPeriod } from '@/lib/contracts'
import { readBoundedJson } from '../bounded-upstream'

const publicRankingsUrl = 'https://ani-koto-api-three.vercel.app/api/top-ten'
const privateRankingsUrl = 'https://anikotoapi-rw.vercel.app/api/top-ten'
const cacheTtlMs = 5 * 60 * 1_000
const maxStaleMs = 6 * 60 * 60 * 1_000
const failureCooldownMs = 15 * 1_000
const timeoutMs = 5_500
const maxResponseBytes = 512_000
const periods: readonly RankingPeriod[] = ['today', 'week', 'month']

interface Snapshot {
  value: AnikotoRankings
  fetchedAt: number
}

let snapshot: Snapshot | undefined
let pending: Promise<AnikotoRankings> | undefined
let retryAfter = 0

function boundedString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength && value.trim() === value
}

function validPoster(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2_048) return undefined
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.hostname !== 'cdn.anipixcdn.co' || url.port || url.username || url.password ||
      url.search || url.hash || !/^\/thumbnail\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(url.pathname)) return undefined
    return url.href
  } catch {
    return undefined
  }
}

function episodeCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function parseEntry(value: unknown): AnikotoRankEntry | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  const rank = row.rank
  if (!boundedString(row.slug, 200) || typeof rank !== 'number' || !Number.isSafeInteger(rank) || rank < 1 || rank > 10 ||
    !boundedString(row.name, 300)) return undefined

  const poster = validPoster(row.poster)
  const format = typeof row.type === 'string' ? row.type.trim().slice(0, 40) : undefined
  return {
    slug: row.slug,
    rank,
    title: row.name,
    ...(poster ? { poster } : {}),
    ...(format ? { format } : {}),
    counts: { sub: episodeCount(row.sub), dub: episodeCount(row.dub) },
  }
}

function parseRankings(payload: unknown): AnikotoRankings {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Anikoto rankings response is malformed')
  const body = payload as Record<string, unknown>
  if (body.success !== true || !body.results || typeof body.results !== 'object' || Array.isArray(body.results)) {
    throw new Error('Anikoto rankings response is malformed')
  }
  const results = body.results as Record<string, unknown>
  const parsed = {} as AnikotoRankings
  for (const period of periods) {
    const list = results[period]
    if (!Array.isArray(list) || list.length > 10) throw new Error(`Anikoto ${period} rankings are malformed`)
    const entries = new Map<number, AnikotoRankEntry>()
    for (const row of list) {
      const entry = parseEntry(row)
      if (entry && !entries.has(entry.rank)) entries.set(entry.rank, entry)
    }
    if (list.length && !entries.size) throw new Error(`Anikoto ${period} ranking entries are malformed`)
    parsed[period] = [...entries.values()].sort((left, right) => left.rank - right.rank)
  }
  return parsed
}

async function fetchRankings(): Promise<AnikotoRankings> {
  const secret = process.env.ANIKOTO_API_SECRET
  const headers = new Headers({ accept: 'application/json' })
  if (secret) {
    if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('Invalid AniKoto API secret configuration')
    headers.set('authorization', `Bearer ${secret}`)
  }
  const response = await fetch(secret ? privateRankingsUrl : publicRankingsUrl, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error',
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`Anikoto rankings returned ${response.status}`)
  return parseRankings(await readBoundedJson(response, maxResponseBytes, 'Anikoto rankings response too large or invalid'))
}

export function getAnikotoRankings(): Promise<AnikotoRankings> {
  const now = Date.now()
  if (snapshot && now - snapshot.fetchedAt < cacheTtlMs) return Promise.resolve(snapshot.value)
  if (pending) return pending
  if (now < retryAfter) {
    if (snapshot && now - snapshot.fetchedAt < maxStaleMs) return Promise.resolve(snapshot.value)
    return Promise.reject(new Error('Anikoto rankings are temporarily unavailable'))
  }

  const refresh = fetchRankings().then(value => {
    snapshot = { value, fetchedAt: Date.now() }
    retryAfter = 0
    return value
  }).catch(error => {
    retryAfter = Date.now() + failureCooldownMs
    if (snapshot && Date.now() - snapshot.fetchedAt < maxStaleMs) return snapshot.value
    throw error
  }).finally(() => {
    pending = undefined
  })
  pending = refresh
  return refresh
}
