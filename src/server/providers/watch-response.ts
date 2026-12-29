import type { Progress, Settings } from "@/lib/contracts"
import { startSourceLookup } from "./index"

const initialSourceBudgetMs = 450

export function streamWatchSources(
  animeId: number,
  episode: number,
  context: Promise<[Settings, Progress | null]>,
  anivexaPending: boolean,
  signal: AbortSignal,
) {
  let publish: (() => void) | undefined
  const lookup = startSourceLookup({ id: animeId }, episode, "", { deferAnivexa: true, onSettled: () => publish?.() })
  const encoder = new TextEncoder()
  let cancelled = false
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let timer: ReturnType<typeof setTimeout> | undefined
      let cancelBudget: () => void = () => {}
      const abort = () => {
        if (!cancelled) controller.close()
        cancelled = true
        cancelBudget()
      }
      signal.addEventListener("abort", abort, { once: true })
      if (signal.aborted) abort()
      try {
        const [[settings, progress]] = await Promise.all([
          context,
          Promise.race([
            lookup.settled,
            new Promise<void>(resolve => {
              cancelBudget = resolve
              timer = setTimeout(resolve, initialSourceBudgetMs)
            }),
          ]),
        ])
        if (cancelled) return
        const first = lookup.snapshot(settings.provider)
        const send = (value: unknown) => controller.enqueue(encoder.encode(JSON.stringify(value) + "\n"))
        send({ type: "initial", ...first, settings, progress, anivexaPending, serverTime: Date.now() })
        if (first.status === "pending") {
          let previousSources = JSON.stringify(first.sources)
          let previousAnikotoPending = first.anikotoPending
          publish = () => {
            if (cancelled) return
            const state = lookup.snapshot(settings.provider)
            if (state.status !== "pending") return
            const sources = JSON.stringify(state.sources)
            if (sources === previousSources && state.anikotoPending === previousAnikotoPending) return
            previousSources = sources
            previousAnikotoPending = state.anikotoPending
            send({ type: "sources", ...state })
          }
          await lookup.settled
          publish = undefined
          if (!cancelled) send({ type: "sources", ...lookup.snapshot(settings.provider) })
        }
      } catch (error) {
        if (!cancelled) {
          cancelled = true
          controller.error(error)
        }
      } finally {
        if (timer) clearTimeout(timer)
        signal.removeEventListener("abort", abort)
        if (!cancelled) controller.close()
      }
    },
    cancel() { cancelled = true },
  })
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
