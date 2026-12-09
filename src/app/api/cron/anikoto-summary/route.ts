import { randomUUID, timingSafeEqual } from "node:crypto"
import { start } from "workflow/api"
import { hostedMode } from "@/server/hosted/config"
import { runAnikotoCron } from "@/server/hosted/anikoto-cron"
import { runEpisodePreviewCron } from "@/server/hosted/episode-preview-cron"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function authorized(request: Request, secret: string) {
  const received = Buffer.from(request.headers.get("authorization") ?? "")
  const expected = Buffer.from(`Bearer ${secret}`)
  return received.length === expected.length && timingSafeEqual(received, expected)
}

const headers = { "Cache-Control": "no-store" }

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!hostedMode() || !secret) return Response.json({ error: "Schedule is unavailable." }, { status: 503, headers })
  if (!authorized(request, secret)) return Response.json({ error: "Unauthorized." }, { status: 401, headers })
  const [counts, previews] = await Promise.allSettled([
    start(runAnikotoCron, [randomUUID()]),
    start(runEpisodePreviewCron, []),
  ])
  if (previews.status === "rejected") console.error("Could not start the episode preview workflow.", previews.reason)
  const previewRunId = previews.status === "fulfilled" ? previews.value.runId : undefined
  if (counts.status === "rejected") {
    console.error("Could not start the Anikoto summary workflow.", counts.reason)
    return Response.json({ error: "Could not start the episode-count sync.", previewRunId }, { status: 503, headers })
  }
  return Response.json({ runId: counts.value.runId, previewRunId }, { status: 202, headers })
}
