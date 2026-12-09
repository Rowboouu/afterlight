"use client"

import { useEffect, useState } from "react"
import type { Progress } from "@/lib/contracts"
import { hasWatchHistoryChanged, watchHistoryUpdatedEvent } from "@/lib/watch-history"
import { Strip } from "./catalog"

export function RecentlyWatched({ initialHistory }: { initialHistory: Progress[] }) {
  const [savedHistory, setSavedHistory] = useState<Progress[]>()

  useEffect(() => {
    let pending: AbortController | undefined
    function refresh() {
      pending?.abort()
      pending = new AbortController()
      const { signal } = pending
      void fetch("/api/store/history?group=anime&limit=12", { signal })
        .then(async response => {
          if (response.ok) {
            const { history } = await response.json() as { history: Progress[] }
            if (!signal.aborted) setSavedHistory(history)
          }
        })
        .catch(() => {})
    }
    window.addEventListener(watchHistoryUpdatedEvent, refresh)
    if (hasWatchHistoryChanged()) refresh()
    return () => {
      pending?.abort()
      window.removeEventListener(watchHistoryUpdatedEvent, refresh)
    }
  }, [])

  return <Strip title="Recently watched" history={savedHistory ?? initialHistory} href="/library?tab=history" />
}
