"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import type { LibraryEntry, LibraryStatus, Progress } from "@/lib/contracts"
import { watchHistoryUpdatedEvent } from "@/lib/watch-history"
import { libraryStatusOptions } from "@/lib/library-statuses"
import { Dropdown } from "@/components/ui/dropdown"
import { Poster } from "./catalog"
import { EpisodeAvailabilityProvider } from "./episode-availability"

const tabs = [
  ["watchlist", "Watchlist"], ["favorites", "Favorites"], ["history", "Watch history"],
] as const
const emptyMessages = {
  watchlist: "Save an anime from its details page to add it to your watchlist.",
  favorites: "Mark an anime as a favorite to see it here.",
  history: "Episodes you watch will appear here.",
}
const statusOptions = [{ value: "all" as const, label: "All statuses" }, ...libraryStatusOptions]
type Tab = (typeof tabs)[number][0]
type LibraryData = { entries: LibraryEntry[]; history: Progress[] }

export function Library({ initialTab }: { initialTab: Tab }) {
  return <EpisodeAvailabilityProvider><LibraryContent initialTab={initialTab} /></EpisodeAvailabilityProvider>
}

function LibraryContent({ initialTab }: { initialTab: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab)
  const [status, setStatus] = useState<LibraryStatus | "all">("all")
  const [data, setData] = useState<LibraryData>()
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let pending: AbortController | undefined
    function refresh() {
      pending?.abort()
      pending = new AbortController()
      const { signal } = pending
      void fetch("/api/store/library", { signal }).then(async response => {
        if (!response.ok) throw new Error()
        const library = await response.json() as LibraryData
        if (!signal.aborted) {
          setData(library)
          setError("")
        }
      }).catch(() => { if (!signal.aborted) setError("Your library could not be loaded.") })
    }
    refresh()
    window.addEventListener(watchHistoryUpdatedEvent, refresh)
    return () => {
      pending?.abort()
      window.removeEventListener(watchHistoryUpdatedEvent, refresh)
    }
  }, [attempt])

  const isHistory = tab === "history"
  const items = isHistory ? [] : data?.entries.filter(entry => tab === "favorites"
    ? entry.favorite
    : status === "all" ? entry.favorite || entry.status : entry.status === status) ?? []
  const history = data?.history ?? []
  const count = isHistory ? history.length : items.length
  const noun = tab === "history" ? "episode" : "title"
  const heading = tabs.find(([key]) => key === tab)?.[1] ?? "My library"

  return (
    <>
      <header className="catalog-heading"><h1>My library</h1></header>
      <nav className="mb-6 flex w-fit max-w-full flex-wrap gap-1 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-1.5 sm:gap-2 sm:p-2" aria-label="Library sections">
        {tabs.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key}
          className="min-h-10 rounded-lg border border-transparent px-3 text-sm font-medium transition-colors hover:border-[var(--border)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-foreground)]"
          onClick={() => setTab(key)}>{label}</button>)}
      </nav>
      {tab === "watchlist" && <div className="mb-5 flex max-w-full items-center gap-3">
        <span className="text-sm text-[var(--muted)]">Status</span>
        <Dropdown label="Filter watchlist by status" value={status} options={statusOptions}
          onChange={setStatus} className="catalog-button catalog-button--small catalog-detail-control max-w-full" />
      </div>}
      <section aria-label={heading}>
        {data && !error && count > 0 && <p className="mb-4 text-sm text-[var(--muted)]">{count} {noun}{count === 1 ? "" : "s"}</p>}
        {error ? <div className="catalog-state" role="alert">{error} <button className="catalog-button catalog-button--small" onClick={() => { setError(""); setAttempt(value => value + 1) }}>Retry</button></div>
          : !data ? <div className="catalog-grid" aria-label="Loading library" aria-busy="true">{Array.from({ length: 8 }, (_, index) => <div className="catalog-skeleton" key={index} />)}</div>
          : !count ? <div className="catalog-state">{tab === "watchlist" && status !== "all" ? `No titles with status “${statusOptions.find(option => option.value === status)?.label}” yet.` : emptyMessages[tab]} <Link href="/discover" className="underline underline-offset-4">Browse the catalog</Link></div>
          : isHistory ? <div className="catalog-grid">{history.map(entry => <Poster item={entry.anime} progress={entry} key={`${entry.anime.id}-${entry.episode}`} />)}</div>
          : <div className="catalog-grid">{items.map(entry => <Poster item={entry.anime} key={entry.anime.id} />)}</div>}
      </section>
    </>
  )
}
