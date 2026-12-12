import { NextRequest, NextResponse } from "next/server"
import { getAnime, getHome, searchCatalog } from "@/server/catalog"
import { searchWeeklyCatalog } from "@/server/newly-aired"
import type { SearchFilters } from "@/lib/contracts"
import { isAnimeId } from "@/lib/anime-id"

const formats = ["TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA", "MUSIC"]
const statuses = ["FINISHED", "RELEASING", "NOT_YET_RELEASED", "CANCELLED", "HIATUS"]
const seasons = ["WINTER", "SPRING", "SUMMER", "FALL"]
const sorts = ["popularity", "rating", "release", "airing"] as const

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ code, error }, { status, headers: { "Cache-Control": "no-store" } })
}

export async function GET(request: NextRequest, context: { params: Promise<{ action?: string[] }> }) {
  const { action = [] } = await context.params
  const [key, extra] = action
  if (extra) return fail(404, "NOT_FOUND", "Catalog endpoint not found.")
  try {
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
