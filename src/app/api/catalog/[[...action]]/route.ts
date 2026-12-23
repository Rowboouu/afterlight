import { NextRequest, NextResponse } from "next/server"
import { getAnime, getHome, searchCatalog } from "@/server/catalog"
import { getHomeNewlyAiredEpisodes, getHomeNewlyAiredUpdate, searchWeeklyCatalog } from "@/server/newly-aired"
import { hostedMode } from "@/server/hosted/config"
import { localRead, localWrite, sameOriginWrite } from "@/server/local-request"
import type { SearchFilters } from "@/lib/contracts"
import { isAnimeId } from "@/lib/anime-id"

const formats = ["TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA", "MUSIC"]
const statuses = ["FINISHED", "RELEASING", "NOT_YET_RELEASED", "CANCELLED", "HIATUS"]
const seasons = ["WINTER", "SPRING", "SUMMER", "FALL"]
const sorts = ["popularity", "rating", "release", "airing"] as const
const privateHeaders = { "Cache-Control": "private, no-store" }

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ code, error }, { status, headers: { "Cache-Control": "no-store" } })
}

export async function POST(request: NextRequest, context: { params: Promise<{ action?: string[] }> }) {
  const { action = [] } = await context.params
  if (action.length !== 1 || action[0] !== "newly-aired") return fail(404, "NOT_FOUND", "Catalog endpoint not found.")
  const allowed = hostedMode() ? sameOriginWrite(request) : localWrite(request)
  if (!allowed) return fail(403, "ORIGIN_REQUIRED", "Same-origin request required.")
  try {
    const result = await getHomeNewlyAiredEpisodes(true)
    if (result.status === "available") return NextResponse.json(result, { headers: privateHeaders })
  } catch (error) {
    console.error("Could not refresh newly aired episodes.", error)
  }
  return fail(503, "CATALOG_UNAVAILABLE", "The airing schedule is temporarily unavailable.")
}

export async function GET(request: NextRequest, context: { params: Promise<{ action?: string[] }> }) {
  const { action = [] } = await context.params
  const [key, extra] = action
  if (extra) return fail(404, "NOT_FOUND", "Catalog endpoint not found.")
  try {
    if (key === "newly-aired") {
      if (!hostedMode() && !localRead(request)) return fail(403, "LOCAL_ONLY", "Loopback request required.")
      const rawSince = request.nextUrl.searchParams.get("since") ?? ""
      const since = Number(rawSince)
      if (!/^\d{1,16}$/.test(rawSince) || !Number.isSafeInteger(since)) {
        return fail(400, "INVALID_TIMESTAMP", "Send a valid availability timestamp.")
      }
      const result = await getHomeNewlyAiredUpdate(since)
      if (!result) return new NextResponse(null, { status: 204, headers: privateHeaders })
      if (result.status === "available") return NextResponse.json(result, { headers: privateHeaders })
      return fail(503, "CATALOG_UNAVAILABLE", "The airing schedule is temporarily unavailable.")
    }
    if (key === "search") {
      const query = request.nextUrl.searchParams
      const q = query.get("q")?.trim() || undefined
      const genre = query.get("genre") || undefined
      const year = query.has("year") ? Number(query.get("year")) : undefined
      const page = query.has("page") ? Number(query.get("page")) : 1
      const season = query.get("season") || undefined
      const format = query.get("format") || undefined
      const status = query.get("status") || undefined
      const sort = query.get("sort") as SearchFilters["sort"] || undefined
      const airing = query.get("airing") || undefined
      if ((q?.length ?? 0) > 120 || (genre?.length ?? 0) > 32 ||
          (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 2100)) ||
          (season && !seasons.includes(season)) || (format && !formats.includes(format)) ||
          (status && !statuses.includes(status)) || (sort && !sorts.includes(sort)) ||
          (airing && airing !== "week") || (sort === "airing" && airing !== "week") ||
          !Number.isInteger(page) || page < 1 || page > 500) {
        return fail(400, "INVALID_FILTERS", "One or more search filters are invalid.")
      }
      const filters: SearchFilters = { q, genre, year, page, season, format, status, sort, airing: airing as SearchFilters["airing"] }
      return NextResponse.json(airing === "week" ? await searchWeeklyCatalog(filters) : await searchCatalog(filters))
    }
    if (key === "trending" || key === "home" || !key) {
      const data = await getHome()
      return NextResponse.json(key === "trending" ? { items: data.trending } : data)
    }
    if (/^-?[1-9]\d*$/.test(key) && isAnimeId(Number(key))) {
      const anime = await getAnime(Number(key))
      if (anime) return NextResponse.json(anime)
    }
    return fail(404, "NOT_FOUND", "Anime or catalog endpoint not found.")
  } catch {
    return fail(503, "CATALOG_UNAVAILABLE", "Anime metadata is temporarily unavailable. Try again shortly.")
  }
}
