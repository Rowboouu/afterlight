"use client"

import type { Item } from "@/lib/contracts"
import { Strip } from "./catalog"
import { useLibraryEntries } from "./library-quick-actions"

export function HomeWatchlist({ initialItems }: { initialItems: Item[] }) {
  const { entries } = useLibraryEntries()
  const items = entries?.filter(entry => entry.status || entry.favorite).slice(0, 12).map(entry => entry.anime) ?? initialItems
  return <Strip title="Your watchlist" items={items} href="/library" />
}
