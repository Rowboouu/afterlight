"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import type { LibraryEntry, LibraryStatus, Progress } from "@/lib/contracts"
import { watchHistoryUpdatedEvent } from "@/lib/watch-history"
import { libraryStatusOptions } from "@/lib/library-statuses"
import { Dropdown } from "@/components/ui/dropdown"
import { replaceAppHistoryUrl, useAppHistoryQuery } from "@/components/navigation-restoration"
import { Poster } from "./catalog"
import { EpisodeAvailabilityProvider } from "./episode-availability"

const tabs = [
  ["watchlist", "Watchlist"], ["favorites", "Favorites"], ["history", "Watch history"],
] as const
const emptyMessages = {
  watchlist: "Save an anime from its details page or a card to add it to your watchlist.",
  favorites: "Mark an anime as a favorite from its details page or card to see it here.",
  history: "Episodes you watch will appear here.",
}
const statusOptions = [{ value: "all" as const, label: "All statuses" }, ...libraryStatusOptions]
type Tab = (typeof tabs)[number][0]
type LibraryData = { items: (LibraryEntry | Progress)[]; total: number; page: number; pageSize: number }

export function Library() {
  return <EpisodeAvailabilityProvider><LibraryContent /></EpisodeAvailabilityProvider>
}

function LibraryContent() {
  const params = new URLSearchParams(useAppHistoryQuery())
  const tab = tabs.find(([value]) => value === params.get("tab"))?.[0] ?? "watchlist"
  const status = statusOptions.find(option => option.value === params.get("status"))?.value ?? "all"
  const [data, setData] = useState<LibraryData>()
  const [loadedKey, setLoadedKey] = useState("")
  const [page, setPage] = useState(1)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const writeView = (nextTab: Tab, nextStatus: LibraryStatus | "all") => {
    const params = new URLSearchParams()
    if (nextTab !== "watchlist") params.set("tab", nextTab)
    if (nextStatus !== "all") params.set("status", nextStatus)
    const query = params.toString()
    replaceAppHistoryUrl(`${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`)
  }
  const changeTab = (nextTab: Tab) => { setError(""); setPage(1); writeView(nextTab, status) }
  const changeStatus = (nextStatus: LibraryStatus | "all") => { setError(""); setPage(1); writeView(tab, nextStatus) }
  const key = `${tab}:${tab === "watchlist" ? status : "all"}:${page}`
  useEffect(() => {
    let pending: AbortController | undefined
    function refresh() {
      pending?.abort()
      pending = new AbortController()
      const { signal } = pending
      const query = new URLSearchParams({ tab, page: String(page), pageSize: "24" })
      if (tab === "watchlist") query.set("status", status)
      void fetch(`/api/store/library?${query}`, { signal }).then(async response => {
        if (!response.ok) throw new Error()
        const library = await response.json() as LibraryData
        if (!signal.aborted) {
          const lastPage = Math.max(1, Math.ceil(library.total / library.pageSize))
          if (page > lastPage) {
            setPage(lastPage)
            return
          }
          setData(library)
          setLoadedKey(key)
          setError("")
        }
      }).catch(() => { if (!signal.aborted) setError("Your library could not be loaded.") })
    }
    refresh()
    window.addEventListener(watchHistoryUpdatedEvent, refresh)
    window.addEventListener("afterlight:library-updated", refresh)
    return () => {
      pending?.abort()
      window.removeEventListener(watchHistoryUpdatedEvent, refresh)
      window.removeEventListener("afterlight:library-updated", refresh)
    }
  }, [attempt, key, page, status, tab])

  const isHistory = tab === "history"
  const currentData = loadedKey === key ? data : undefined
  const items = currentData?.items ?? []
  const count = currentData?.total ?? 0
  const maxPage = currentData ? Math.max(1, Math.ceil(count / currentData.pageSize)) : 1
  const noun = tab === "history" ? "episode" : "title"
  const heading = tabs.find(([key]) => key === tab)?.[1] ?? "My library"

  return (
    <>
      <header className="catalog-heading"><h1>My library</h1></header>
      <nav className="mb-6 flex w-fit max-w-full flex-wrap gap-1 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-1.5 sm:gap-2 sm:p-2" aria-label="Library sections">
        {tabs.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key}
          className="min-h-10 rounded-lg border border-transparent px-3 text-sm font-medium transition-colors hover:border-[var(--border)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent)] aria-pressed:text-[var(--accent-foreground)]"
          onClick={() => changeTab(key)}>{label}</button>)}
      </nav>
      {tab === "watchlist" && <div className="mb-5 flex max-w-full items-center gap-3">
        <span className="text-sm text-[var(--muted)]">Status</span>
        <Dropdown label="Filter watchlist by status" value={status} options={statusOptions}
          onChange={changeStatus} className="catalog-button catalog-button--small catalog-detail-control max-w-full" />
      </div>}
      <section aria-label={heading} aria-busy={!currentData && !error}>
        {currentData && !error && count > 0 && <p className="mb-4 text-sm text-[var(--muted)]">{count} {noun}{count === 1 ? "" : "s"}</p>}
        {error ? <div className="catalog-state" role="alert">{error} <button className="catalog-button catalog-button--small" onClick={() => { setError(""); setAttempt(value => value + 1) }}>Retry</button></div>
          : !currentData ? <div className="catalog-grid" aria-label="Loading library" aria-busy="true">{Array.from({ length: 8 }, (_, index) => <div className="catalog-skeleton" key={index} />)}</div>
          : !count ? <div className="catalog-state">{tab === "watchlist" && status !== "all" ? `No titles with status “${statusOptions.find(option => option.value === status)?.label}” yet.` : emptyMessages[tab]} <Link href="/discover" className="underline underline-offset-4">Browse the catalog</Link></div>
          : isHistory ? <div className="catalog-grid">{(items as Progress[]).map(entry => <Poster item={entry.anime} progress={entry} key={`${entry.anime.id}-${entry.episode}`} />)}</div>
          : <div className="catalog-grid">{(items as LibraryEntry[]).map(entry => <Poster item={entry.anime} key={entry.anime.id} />)}</div>}
      </section>
      {currentData && maxPage > 1 && <nav className="catalog-pagination" aria-label="Library pages">
        <button className="catalog-button catalog-button--small" disabled={page <= 1} onClick={() => setPage(value => Math.max(1, value - 1))}>Previous</button>
        <span className="self-center text-sm text-[var(--muted)]">Page {page} of {maxPage}</span>
        <button className="catalog-button catalog-button--small" disabled={page >= maxPage} onClick={() => setPage(value => Math.min(maxPage, value + 1))}>Next</button>
      </nav>}
    </>
  )
}
