import { NextRequest, NextResponse } from "next/server"
import { isAnimeId } from "@/lib/anime-id"
import { localRead } from "@/server/local-request"
import { readCachedAnikotoAudioCounts } from "@/server/providers/anikoto"
import { lastAnikotoSummarySync, readAnikotoAvailability } from "@/server/library/anikoto-availability"
import { readAnikotoCache } from "@/server/library/db"
import { getHostedIdentity } from "@/server/hosted/auth"
import { hostedMode } from "@/server/hosted/config"
import { getHostedAvailability, getHostedCachedMalIds, getHostedSummaryPublishedAt } from "@/server/hosted/anikoto"
import { isProviderEnabled, readSourceProviderSettings } from "@/server/providers"

export const runtime = "nodejs"

const DAILY_PUBLISH_UTC_HOUR = 19
const STALE_RETRY_MS = 5 * 60_000
const BADGE_CACHE_MS = 5 * 60_000

function availabilityExpiresAt(now: number, publishedAt: number | undefined): number {
  const date = new Date(now)
  const boundary = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), DAILY_PUBLISH_UTC_HOUR)
  const currentCycleBoundary = now >= boundary ? boundary : boundary - 24 * 60 * 60_000
  if (publishedAt === undefined || publishedAt < currentCycleBoundary) return now + STALE_RETRY_MS
  const dailyBoundary = now >= boundary ? boundary + 24 * 60 * 60_000 : boundary
  return Math.min(now + BADGE_CACHE_MS, dailyBoundary)
}

export async function GET(request: NextRequest) {
  const hosted = hostedMode()
  if (hosted && !await getHostedIdentity()) return NextResponse.json({ error: "Sign in to continue." }, { status: 401, headers: { "Cache-Control": "private, no-store" } })
  if (!hosted && !localRead(request)) return NextResponse.json({ error: "Loopback request required." }, { status: 403 })

  const raw = request.nextUrl.searchParams.get("ids") ?? ""
  const parts = new TextEncoder().encode(raw).byteLength <= 8192 ? raw.split(",") : []
  const entries = new Map<number, number | undefined>()
  for (const part of parts) {
    const match = /^(-?[1-9]\d*)(?::([1-9]\d*))?$/.exec(part)
    if (!match) break
    const id = Number(match[1])
    const malId = match[2] ? Number(match[2]) : undefined
    if (!isAnimeId(id) || (malId !== undefined && (id < 1 || !Number.isSafeInteger(malId))) || entries.has(id)) break
    entries.set(id, malId)
  }
  if (parts.length === 0 || parts.length > 128 || entries.size !== parts.length) {
    return NextResponse.json({ error: "Send one to 128 valid anime IDs." }, { status: 400 })
  }

  const headers = { "Cache-Control": "no-store" }
  if (!isProviderEnabled(await readSourceProviderSettings(), "remote")) {
    const counts = Object.fromEntries([...entries.keys()].map(id => [id, { sub: null, dub: null }]))
    return NextResponse.json({ counts, expiresAt: Date.now() + BADGE_CACHE_MS }, { headers })
  }
  if (hosted) {
    try {
      const [cachedIds, publishedAt] = await Promise.all([
        getHostedCachedMalIds([...entries].flatMap(([id, malId]) => malId === undefined && id > 0 ? [id] : [])),
        getHostedSummaryPublishedAt().catch(() => undefined),
      ])
      const identities = [...entries].map(([id, malId]) => [id, malId ?? cachedIds.get(id)] as const)
      const counts = await getHostedAvailability(identities.flatMap(([, malId]) => malId === undefined ? [] : [malId]))
      const pairs = identities.map(([id, malId]) => [id, counts.get(malId ?? 0) ?? { sub: null, dub: null }])
      return NextResponse.json({ counts: Object.fromEntries(pairs), expiresAt: availabilityExpiresAt(Date.now(), publishedAt) }, { headers })
    } catch {
      return NextResponse.json({ error: "Episode counts are unavailable." }, { status: 503, headers })
    }
  }

  const pairs = [...entries].map(([id, malId]) => {
    const identity = malId ?? (id > 0 ? readAnikotoCache(id)?.malId : undefined)
    const available = identity === undefined ? undefined : readAnikotoAvailability(identity)
    const cached = available?.sub != null && available.dub != null ? undefined : readCachedAnikotoAudioCounts(id, identity)
    return [id, { sub: available?.sub ?? cached?.sub ?? null, dub: available?.dub ?? cached?.dub ?? null }] as const
  })
  return NextResponse.json({ counts: Object.fromEntries(pairs), expiresAt: availabilityExpiresAt(Date.now(), lastAnikotoSummarySync()) }, { headers })
}
