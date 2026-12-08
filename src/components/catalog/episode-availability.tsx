"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type Ref } from "react"
import { Captions, Mic } from "lucide-react"
import type { EpisodeAudioCounts } from "@/lib/contracts"

type Counts = Record<number, EpisodeAudioCounts>
type ObserveCard = (id: number, malId: number | undefined, node: HTMLElement) => (() => void) | undefined
const AvailabilityContext = createContext<{ counts: Counts; observe: ObserveCard } | null>(null)

export function useHomeEpisodeAvailability() {
  return useContext(AvailabilityContext) !== null
}

export function EpisodeAvailabilityProvider({ children }: { children: ReactNode }) {
  const [counts, setCounts] = useState<Counts>({})
  const seen = useRef(new Set<number>())
  const queue = useRef(new Map<number, number | undefined>())
  const targets = useRef(new Map<Element, { id: number; malId?: number }>())
  const observer = useRef<IntersectionObserver | null>(null)
  const request = useRef<AbortController | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flush = useCallback(async function sendBatch() {
    if (request.current) return
    const batch = [...queue.current.entries()].slice(0, 6)
    if (!batch.length) return
    batch.forEach(([id]) => queue.current.delete(id))
    const controller = new AbortController()
    request.current = controller
    try {
      const ids = batch.map(([id, malId]) => malId ? `${id}:${malId}` : String(id))
      const response = await fetch(`/api/availability?ids=${ids.join(",")}`, { signal: controller.signal })
      if (!response.ok) return
      const data = await response.json() as { counts: Counts }
      if (!controller.signal.aborted) setCounts(previous => ({ ...previous, ...data.counts }))
    } catch { /* Unavailable counts stay unknown. */ }
    finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted && queue.current.size) timer.current = setTimeout(() => void sendBatch(), 40)
    }
  }, [])

  const observe = useCallback<ObserveCard>((id, malId, node) => {
    targets.current.set(node, { id, malId })
    if (!seen.current.has(id)) observer.current?.observe(node)
    return () => {
      observer.current?.unobserve(node)
      targets.current.delete(node)
    }
  }, [])

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return
    const registered = targets.current
    const queued = queue.current
    const observed = seen.current
    const io = new IntersectionObserver((entries, instance) => {
      for (const entry of entries) {
        const target = registered.get(entry.target)
        if (!entry.isIntersecting || !target) continue
        instance.unobserve(entry.target)
        if (observed.has(target.id)) {
          if (queued.has(target.id) && target.malId !== undefined) queued.set(target.id, target.malId)
          continue
        }
        observed.add(target.id)
        queued.set(target.id, target.malId)
      }
      if (!queued.size || request.current) return
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), 80)
    }, { rootMargin: "180px 0px" })
    observer.current = io
    for (const target of registered.keys()) io.observe(target)
    function restoreCounts(event: PageTransitionEvent) {
      if (!event.persisted) return
      request.current?.abort()
      request.current = null
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
      queued.clear()
      observed.clear()
      io.disconnect()
      for (const target of registered.keys()) io.observe(target)
    }
    window.addEventListener("pageshow", restoreCounts)
    return () => {
      window.removeEventListener("pageshow", restoreCounts)
      io.disconnect()
      observer.current = null
      queued.clear()
      observed.clear()
      request.current?.abort()
      request.current = null
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    }
  }, [flush])

  return <AvailabilityContext.Provider value={{ counts, observe }}>{children}</AvailabilityContext.Provider>
}

export function AvailabilityLabel({ id, malId, expected, onArtwork }: { id: number; malId?: number; expected?: number; onArtwork?: boolean }) {
  const context = useContext(AvailabilityContext)
  const observe = context?.observe
  const ref = useCallback((node: HTMLSpanElement | null) => node && observe ? observe(id, malId, node) : undefined, [id, malId, observe])
  if (!context) return null
  return <EpisodeCountBadge ref={ref} counts={context.counts[id] ?? { sub: null, dub: null }} expected={expected} onArtwork={onArtwork} />
}

export function EpisodeCountBadge({ counts, expected, onArtwork, ref }: {
  counts: EpisodeAudioCounts
  expected?: number
  onArtwork?: boolean
  ref?: Ref<HTMLSpanElement>
}) {
  const description = `Subbed episodes: ${counts.sub ?? "unknown"}, dubbed episodes: ${counts.dub ?? "unknown"}${expected != null ? `, ${expected} expected` : ""}`
  return <span ref={ref} className={onArtwork ? "catalog-availability catalog-availability--on-artwork" : "catalog-availability"} role="group" aria-label={description}>
    <span className="catalog-availability__count catalog-availability__count--sub" aria-hidden="true">
      <Captions aria-hidden="true" /><span>{counts.sub ?? "—"}</span>
    </span>
    <span className="catalog-availability__count catalog-availability__count--dub" aria-hidden="true">
      <Mic aria-hidden="true" /><span>{counts.dub ?? "—"}</span>
    </span>
    {expected != null && <span className="catalog-availability__count catalog-availability__count--expected" aria-hidden="true">{expected}</span>}
  </span>
}
