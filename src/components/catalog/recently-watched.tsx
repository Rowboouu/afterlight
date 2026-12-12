import { getRecentHistoryForRequest } from "@/server/hosted/library"
import { HomePersonalStrip } from "./home-personal-strip"

export async function RecentlyWatched() {
  let history: Awaited<ReturnType<typeof getRecentHistoryForRequest>> = []
  let failed = false
  try {
    history = await getRecentHistoryForRequest(12)
  } catch {
    failed = true
  }
  return <HomePersonalStrip kind="history" initialItems={history} initialError={failed} />
}
