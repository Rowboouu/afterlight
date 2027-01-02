"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import type { Item, LibraryStatus, Progress } from "@/lib/contracts"
import { defaultHomeWatchlistStatuses, libraryStatusOptions } from "@/lib/library-statuses"
import { useNavigationEntryState } from "@/components/navigation-restoration"
import { hasWatchHistoryChanged, watchHistoryUpdatedEvent } from "@/lib/watch-history"
import { HomeWatchlistFilter } from "./home-watchlist-filter"
import { Strip } from "./catalog"

type Kind = "watchlist" | "history"

const defaultStatusKey = defaultHomeWatchlistStatuses.join(",")

export function HomePersonalStrip({ kind, initialItems, initialError = false }: { kind: Kind; initialItems: Item[] | Progress[]; initialError?: boolean }) {
  const [items, setItems] = useState(initialItems)
  const [error, setError] = useState(initialError)
  const [statuses, setStatuses] = useNavigationEntryState<LibraryStatus[]>("home-watchlist-statuses", defaultHomeWatchlistStatuses)
  const [loadedKey, setLoadedKey] = useState(defaultStatusKey)
  const selectedStatuses = libraryStatusOptions.map(option => option.value).filter(status => statuses.includes(status))
  const currentKey = selectedStatuses.join(",")
  const previousKey = useRef(currentKey)

  useEffect(() => {
    let pending: AbortController | undefined
    function refresh() {
      pending?.abort()
      if (kind === "watchlist" && !currentKey) {
        setItems([])
        setError(false)
        setLoadedKey(currentKey)
        return
      }
      pending = new AbortController()
      const { signal } = pending
      let url = "/api/store/history?group=anime&limit=12"
      if (kind === "watchlist") {
        url = "/api/store/library/home-watchlist"
        if (currentKey !== defaultStatusKey) {
          const query = new URLSearchParams(currentKey.split(",").map(status => ["status", status]))
          url += `?${query}`
        }
      }
      void fetch(url, { signal })
        .then(async response => {
          if (!response.ok) throw new Error()
          if (kind === "history") {
            const data = await response.json() as { history?: Progress[] }
            if (!signal.aborted) setItems(data.history ?? [])
          } else {
            const data = await response.json() as { items?: Item[] }
            if (!signal.aborted) setItems(data.items ?? [])
          }
          if (!signal.aborted) {
            setError(false)
            setLoadedKey(currentKey)
          }
        })
        .catch(() => {
          if (!signal.aborted) {
            setError(true)
            setLoadedKey(currentKey)
          }
        })
    }
    const eventName = kind === "history" ? watchHistoryUpdatedEvent : "afterlight:library-updated"
    window.addEventListener(eventName, refresh)
    const changed = previousKey.current !== currentKey
    previousKey.current = currentKey
    if (kind === "history" ? hasWatchHistoryChanged() : changed) refresh()
    return () => {
      pending?.abort()
      window.removeEventListener(eventName, refresh)
    }
  }, [kind, currentKey])

  if (kind === "history") {
    if (error) return <section className="catalog-section"><h2>Recently watched</h2><p className="catalog-state" role="status">Your watch history is temporarily unavailable. <Link href="/library?tab=history" className="underline underline-offset-4">Open My library</Link></p></section>
    return <Strip title="Recently watched" history={items as Progress[]} href="/library?tab=history" />
  }

  const loading = loadedKey !== currentKey
  const libraryHref = selectedStatuses.length === 1
    ? `/library?tab=watchlist&status=${encodeURIComponent(selectedStatuses[0])}`
    : "/library"
  const controls = <HomeWatchlistFilter statuses={selectedStatuses} onToggle={status => setStatuses(current => libraryStatusOptions
    .map(option => option.value)
    .filter(value => value === status ? !current.includes(value) : current.includes(value)))} />
  const emptyContent = loading
    ? <p className="catalog-state" role="status" aria-busy="true">Loading watchlist…</p>
    : error
      ? <p className="catalog-state" role="status">Your watchlist is temporarily unavailable. <Link href="/library?tab=watchlist" className="underline underline-offset-4">Open My library</Link></p>
      : <p className="catalog-state" role="status">{!currentKey
        ? "Select at least one status to see titles in your watchlist."
        : "No titles match your selected statuses."}</p>

  return <Strip title="Your watchlist" items={error || loading ? [] : items as Item[]} href={libraryHref} controls={controls} emptyContent={emptyContent} />
}
