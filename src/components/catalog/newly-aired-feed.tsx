"use client"

import { Check, LoaderCircle, RefreshCw } from "lucide-react"
import Link from "next/link"
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import type { HomeNewlyAiredResult } from "@/lib/contracts"
import { refreshAvailability } from "./availability-cache"
import { AiredEpisodePoster } from "./catalog"

const backgroundCheckDelays = [3000, 8000, 15_000]
const refreshMessages = {
  checked: "Availability checked.",
  saved: "Showing saved results.",
  failed: "Refresh failed. Try again.",
}

function subscribeToDeviceTimeZone(onChange: () => void) {
  window.addEventListener("focus", onChange)
  return () => window.removeEventListener("focus", onChange)
}

function deviceTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

function FreshnessTime({ timestamp }: { timestamp: number }) {
  const timeZone = useSyncExternalStore(subscribeToDeviceTimeZone, deviceTimeZone, () => "UTC")
  const dateTime = new Intl.DateTimeFormat("en-PH", {
    year: "numeric", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZone, timeZoneName: "short",
  })
  const value = new Date(timestamp)
  return <time dateTime={value.toISOString()}>{dateTime.format(value)}</time>
}

async function fetchLatestEpisodes(signal?: AbortSignal) {
  const response = await fetch("/api/catalog/newly-aired", { method: "POST", signal })
  if (!response.ok) throw new Error("Refresh failed")
  const result = await response.json() as HomeNewlyAiredResult
  if (result.status !== "available") throw new Error("Airing schedule unavailable")
  return result
}

export function NewlyAiredFeed({ initialResult }: { initialResult: HomeNewlyAiredResult }) {
  const [result, setResult] = useState(initialResult)
  const [loading, setLoading] = useState(initialResult.status === "available")
  const [refreshStatus, setRefreshStatus] = useState<keyof typeof refreshMessages | null>(null)
  const isConfirmation = refreshStatus === "checked" || refreshStatus === "saved"
  const strip = useRef<HTMLDivElement>(null)
  const latestTimestamp = useRef(initialResult.status === "available" ? initialResult.availabilityCheckedAt ?? 0 : 0)

  const scrollToStart = useCallback(() => {
    strip.current?.scrollTo({ left: 0, behavior: "instant" })
  }, [])

  useLayoutEffect(() => {
    scrollToStart()
  }, [result, scrollToStart])

  const applyResult = useCallback((next: Extract<HomeNewlyAiredResult, { status: "available" }>, manual = false) => {
    const timestamp = next.availabilityCheckedAt ?? 0
    if (timestamp < latestTimestamp.current || (!manual && timestamp === latestTimestamp.current)) return
    latestTimestamp.current = timestamp
    setResult(next)
    for (const { anime } of next.items) {
      if (anime.malId) refreshAvailability(anime.id, anime.malId)
    }
  }, [])

  useEffect(() => {
    if (initialResult.status !== "available") return
    const controller = new AbortController()
    const { signal } = controller
    void fetchLatestEpisodes(signal).then(next => {
      if (signal.aborted) return
      if ((next.availabilityCheckedAt ?? 0) === latestTimestamp.current) scrollToStart()
      applyResult(next)
    }).catch(() => {
      // Keep the initial cards if an automatic refresh fails.
    }).finally(() => {
      if (!signal.aborted) setLoading(false)
    })

    // A different request may already hold the shared refresh slot.
    async function checkForUpdate() {
      try {
        const response = await fetch(`/api/catalog/newly-aired?since=${latestTimestamp.current}`, { signal })
        if (response.status !== 200) return
        const next = await response.json() as HomeNewlyAiredResult
        if (!signal.aborted && next.status === "available") applyResult(next)
      } catch { /* Keep the displayed results when a background read fails. */ }
    }
    const timers = backgroundCheckDelays.map(delay => setTimeout(checkForUpdate, delay))
    return () => {
      controller.abort()
      timers.forEach(clearTimeout)
    }
  }, [applyResult, initialResult.status, scrollToStart])

  useEffect(() => {
    if (refreshStatus !== "checked" && refreshStatus !== "saved") return
    const timer = setTimeout(() => setRefreshStatus(null), 4000)
    return () => clearTimeout(timer)
  }, [refreshStatus])

  async function refresh() {
    if (loading) return
    setLoading(true)
    setRefreshStatus(null)
    try {
      const next = await fetchLatestEpisodes()
      applyResult(next, true)
      setRefreshStatus(next.availabilityRefreshed ? "checked" : "saved")
    } catch {
      setRefreshStatus("failed")
    } finally {
      setLoading(false)
    }
  }

  const available = result.status === "available"
  return <section className="catalog-section">
    <div className="catalog-section__head flex-wrap">
      <h2>Newly aired episodes</h2>
      <div className="flex flex-wrap items-center gap-2">
        {available && <span className="text-xs text-[var(--muted)]">
          {result.availabilityCheckedAt === null
            ? "No updates yet"
            : <>Last updated <FreshnessTime timestamp={result.availabilityCheckedAt} /></>}
        </span>}
        <button
          className="catalog-button catalog-button--small w-9 px-0! max-[700px]:w-[42px] disabled:opacity-60"
          type="button"
          onClick={refresh}
          disabled={loading}
          aria-busy={loading}
          aria-label="Refresh newly aired episodes"
          title="Refresh newly aired episodes"
        >
          {loading
            ? <LoaderCircle size={16} className="motion-safe:animate-spin" aria-hidden="true" />
            : <RefreshCw size={16} aria-hidden="true" />}
        </button>
        <Link className="catalog-button catalog-button--small" href="/discover?airing=week">View all</Link>
      </div>
    </div>
    <div role="status" className={refreshStatus ? "catalog-notice" : undefined}>
      {isConfirmation
        ? <span className="inline-flex items-center gap-1.5" style={refreshStatus === "checked" ? { color: "oklch(0.84249992 0.12795868 71.81301135 / 0.54901961)" } : undefined}>
            <Check size={16} aria-hidden="true" />
            {refreshMessages[refreshStatus]}
          </span>
        : refreshStatus && refreshMessages[refreshStatus]}
    </div>
    {!available
      ? <div className="catalog-state" role="status">Airing schedule is temporarily unavailable.</div>
      : result.items.length
        ? <div className="catalog-strip scroll-ps-[2px]" ref={strip}>
          {result.items.map(({ anime, episode, airingAt }) => <AiredEpisodePoster key={anime.id} item={anime} episode={episode} airingAt={airingAt} />)}
        </div>
        : <div className="catalog-state" role="status">No recent episodes with recorded availability.</div>}
  </section>
}
