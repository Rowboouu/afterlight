import { getLibraryPageForRequest } from "@/server/hosted/library"
import type { Item } from "@/lib/contracts"
import { HomePersonalStrip } from "./home-personal-strip"

export async function HomeWatchlist() {
  let items: Item[] = []
  let failed = false
  try {
    const result = await getLibraryPageForRequest({ tab: "watchlist", page: 1, pageSize: 12 })
    items = result.items.map(entry => entry.anime)
  } catch {
    failed = true
  }
  return <HomePersonalStrip kind="watchlist" initialItems={items} initialError={failed} />
}
