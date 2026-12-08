import { NextRequest, NextResponse } from "next/server"
import { isAnimeId } from "@/lib/anime-id"
import { localRead } from "@/server/local-request"
import { readCachedAnikotoAudioCounts } from "@/server/providers/anikoto"
import { readAnikotoAvailability } from "@/server/library/anikoto-availability"
import { readAnikotoCache } from "@/server/library/db"

export const runtime = "nodejs"

export function GET(request: NextRequest) {
  if (!localRead(request)) return NextResponse.json({ error: "Loopback request required." }, { status: 403 })

  const raw = request.nextUrl.searchParams.get("ids") ?? ""
  const parts = raw.length <= 210 ? raw.split(",") : []
  const entries = new Map<number, number | undefined>()
  for (const part of parts) {
    const match = /^(-?[1-9]\d*)(?::([1-9]\d*))?$/.exec(part)
    if (!match) break
    const id = Number(match[1])
    const malId = match[2] ? Number(match[2]) : undefined
    if (!isAnimeId(id) || (malId !== undefined && (id < 1 || !Number.isSafeInteger(malId))) || entries.has(id)) break
    entries.set(id, malId)
  }
  if (parts.length === 0 || parts.length > 6 || entries.size !== parts.length) {
    return NextResponse.json({ error: "Send one to six valid anime IDs." }, { status: 400 })
  }

  const pairs = [...entries].map(([id, malId]) => {
    const identity = malId ?? (id > 0 ? readAnikotoCache(id)?.malId : undefined)
    const available = identity === undefined ? undefined : readAnikotoAvailability(identity)
    const cached = available?.sub != null && available.dub != null ? undefined : readCachedAnikotoAudioCounts(id, identity)
    return [id, { sub: available?.sub ?? cached?.sub ?? null, dub: available?.dub ?? cached?.dub ?? null }] as const
  })
  return NextResponse.json({ counts: Object.fromEntries(pairs) }, { headers: { "Cache-Control": "no-store" } })
}
