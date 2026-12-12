"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import type { Item, Progress } from "@/lib/contracts"
import { hasWatchHistoryChanged, watchHistoryUpdatedEvent } from "@/lib/watch-history"
import { Strip } from "./catalog"

type Kind = "watchlist" | "history"
export function HomePersonalStrip({ kind, initialItems, initialError = false }: { kind: Kind; initialItems: Item[] | Progress[]; initialError?: boolean }) {
  const [items, setItems] = useState(initialItems)
  const [error, setError] = useState(initialError)

  useEffect(() => {
    let pending: AbortController | undefined
    function refresh() {
      pending?.abort()
      pending = new AbortController()
      const { signal } = pending
      const query = kind === "history" ? "group=anime&limit=12" : "tab=watchlist&page=1&pageSize=12"
      void fetch(`/api/store/${kind === "history" ? "history" : "library"}?${query}`, { signal })
        .then(async response => {
          if (!response.ok) throw new Error()
          const data = await response.json() as { history?: Progress[]; items?: { anime: Item }[] }
          if (!signal.aborted) {
            setItems(kind === "history" ? data.history ?? [] : (data.items ?? []).map(entry => entry.anime))
            setError(false)
          }
        })
        .catch(() => { if (!signal.aborted) setError(true) })
    }
    const eventName = kind === "history" ? watchHistoryUpdatedEvent : "afterlight:library-updated"
    window.addEventListener(eventName, refresh)
    if (kind === "history" && hasWatchHistoryChanged()) refresh()
    return () => {
      pending?.abort()
      window.removeEventListener(eventName, refresh)
    }
  }, [kind])

  if (error) return <section className="catalog-section"><h2>{kind === "history" ? "Recently watched" : "Your watchlist"}</h2><p className="catalog-state" role="status">{kind === "history" ? "Your watch history" : "Your watchlist"} is temporarily unavailable. <Link href={kind === "history" ? "/library?tab=history" : "/library"} className="underline underline-offset-4">Open My library</Link></p></section>
  return kind === "history"
    ? <Strip title="Recently watched" history={items as Progress[]} href="/library?tab=history" />
    : <Strip title="Your watchlist" items={items as Item[]} href="/library" />
}
