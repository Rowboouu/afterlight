"use client"

import Image from "next/image"
import Link from "next/link"
import { Play } from "lucide-react"
import { useEffect, useState } from "react"
import type { LibraryEntry, LibraryStatus, Progress } from "@/lib/contracts"
import { Poster, titleOf } from "./catalog"

const tabs = [
  ["continue", "Continue watching"], ["history", "Watch history"], ["watching", "Watching"],
  ["planned", "Plan to watch"], ["completed", "Completed"], ["on-hold", "On hold"],
  ["dropped", "Dropped"], ["favorites", "Favorites"],
] as const
type Tab = (typeof tabs)[number][0]
type LibraryData = { entries: LibraryEntry[]; history: Progress[] }

export function Library() {
  const [tab, setTab] = useState<Tab>("continue")
  const [data, setData] = useState<LibraryData>()
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/store/library", { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error()
      setData(await response.json() as LibraryData)
    }).catch(() => { if (!controller.signal.aborted) setError("Your library could not be loaded.") })
    return () => controller.abort()
  }, [attempt])

  const isHistory = tab === "continue" || tab === "history"
  const items = isHistory ? [] : data?.entries.filter(entry => tab === "favorites" ? entry.favorite : entry.status === (tab as LibraryStatus)) ?? []
  const history = !isHistory ? [] : data?.history.filter(progress => tab === "history" || progress.position > 0 && progress.position < progress.duration) ?? []

  return (
    <>
      <header className="catalog-heading"><h1>My library</h1></header>
      <nav className="catalog-tabs" aria-label="Library sections">
        {tabs.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} className="catalog-tab" onClick={() => setTab(key)}>{label}</button>)}
      </nav>
      {error ? <div className="catalog-state" role="alert">{error} <button className="catalog-button catalog-button--small" onClick={() => { setError(""); setAttempt(value => value + 1) }}>Retry</button></div>
        : !data ? <div className="catalog-grid" aria-label="Loading library">{Array.from({ length: 6 }, (_, index) => <div className="catalog-skeleton" key={index} />)}</div>
        : !items.length && !history.length ? <div className="catalog-state">{tab === "continue" ? "Your unfinished episodes will appear here." : "There are no titles in this section."} <Link href="/discover">Browse the catalog</Link></div>
        : isHistory ? <div className="catalog-watchlist">
          {history.map(entry => <Link className="catalog-library-row max-h-32 w-full max-w-3xl" href={`/watch/${entry.anime.id}/${entry.episode}`} key={`${entry.anime.id}-${entry.episode}`}>
            {entry.anime.cover ? <Image src={entry.anime.cover} alt="" width={68} height={90} /> : <span />}
            <span className="min-w-0"><strong className="line-clamp-2 wrap-anywhere">{titleOf(entry.anime)}</strong><small>Episode {entry.episode} · {Math.floor(entry.position / 60)} min watched</small></span>
            <Play size={20} aria-hidden="true" />
          </Link>)}
        </div> : <div className="catalog-grid">{items.map(entry => <Poster item={entry.anime} key={entry.anime.id} />)}</div>}
    </>
  )
}
