"use client"

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode, type Ref } from "react"
import { Captions, Mic } from "lucide-react"
import type { EpisodeAudioCounts } from "@/lib/contracts"
import { activateAvailability, getAvailability, subscribeAvailability } from "./availability-cache"

const EMPTY_COUNTS: EpisodeAudioCounts = { sub: null, dub: null }
const AvailabilityContext = createContext(false)

export function useEpisodeAvailability() {
  return useContext(AvailabilityContext)
}

export function useAvailabilityCounts(id: number | undefined, malId?: number, fallback?: EpisodeAudioCounts): EpisodeAudioCounts {
  useEffect(() => id === undefined ? undefined : activateAvailability(id, malId), [id, malId])
  const counts = useSyncExternalStore(
    subscribeAvailability,
    () => id === undefined ? undefined : getAvailability(id, malId),
    () => undefined,
  )
  if (!counts) return fallback ?? EMPTY_COUNTS
  return fallback ? { sub: counts.sub ?? fallback.sub, dub: counts.dub ?? fallback.dub } : counts
}

export function EpisodeAvailabilityProvider({ children }: { children: ReactNode }) {
  return <AvailabilityContext.Provider value={true}>{children}</AvailabilityContext.Provider>
}

export function AvailabilityLabel({ id, malId, expected, onArtwork }: { id: number; malId?: number; expected?: number; onArtwork?: boolean }) {
  const enabled = useEpisodeAvailability()
  const counts = useAvailabilityCounts(enabled ? id : undefined, malId)
  if (!enabled) return null
  return <EpisodeCountBadge counts={counts} expected={expected} onArtwork={onArtwork} />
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
