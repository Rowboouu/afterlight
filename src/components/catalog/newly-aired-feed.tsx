"use client"

import { Check, LoaderCircle, RefreshCw } from "lucide-react"
import Link from "next/link"
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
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

export function NewlyAiredFeed({ initialResult }: { initialResult: HomeNewlyAiredResult }) {
  const [result, setResult] = useState(initialResult)
  const [loading, setLoading] = useState(false)
  const [refreshStatus, setRefreshStatus] = useState<keyof typeof refreshMessages | null>(null)
  const isConfirmation = refreshStatus === "checked" || refreshStatus === "saved"
  const latestTimestamp = useRef(initialResult.status === "available" ? initialResult.availabilityCheckedAt ?? 0 : 0)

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
    async function checkForUpdate() {
      try {
        const response = await fetch(`/api/catalog/newly-aired?since=${latestTimestamp.current}`, { signal: controller.signal })
        if (response.status !== 200) return
        const next = await response.json() as HomeNewlyAiredResult
        if (!controller.signal.aborted && next.status === "available") applyResult(next)
      } catch { /* Keep the displayed results when a background read fails. */ }
    }
    const timers = backgroundCheckDelays.map(delay => setTimeout(checkForUpdate, delay))
    return () => {
      controller.abort()
      timers.forEach(clearTimeout)
    }
  }, [applyResult, initialResult.status])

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
      const response = await fetch("/api/catalog/newly-aired", { method: "POST" })
      if (!response.ok) throw new Error("Refresh failed")
      const next = await response.json() as HomeNewlyAiredResult
      if (next.status !== "available") throw new Error("Airing schedule unavailable")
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
        ? <span className="inline-flex items-center gap-1.5" style={refreshStatus === "checked" ? { color: "#ffbd678c" } : undefined}>
            <Check size={16} aria-hidden="true" />
            {refreshMessages[refreshStatus]}
          </span>
        : refreshStatus && refreshMessages[refreshStatus]}
    </div>
    {!available
      ? <div className="catalog-state" role="status">Airing schedule is temporarily unavailable.</div>
      : result.items.length
        ? <div className="catalog-strip" data-afterlight-scroll-region="Newly aired episodes">
          {result.items.map(({ anime, episode, airingAt }) => <AiredEpisodePoster key={anime.id} item={anime} episode={episode} airingAt={airingAt} />)}
        </div>
        : <div className="catalog-state" role="status">No recent episodes with recorded availability.</div>}
  </section>
}
