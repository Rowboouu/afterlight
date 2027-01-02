import { getHomeWatchlistForRequest } from "@/server/hosted/library"
import type { Item } from "@/lib/contracts"
import { HomePersonalStrip } from "./home-personal-strip"

export async function HomeWatchlist() {
  let items: Item[] = []
  let failed = false
  try {
    items = await getHomeWatchlistForRequest()
  } catch {
    failed = true
  }
  return <HomePersonalStrip kind="watchlist" initialItems={items} initialError={failed} />
}
