import { randomUUID, timingSafeEqual } from "node:crypto"
import { start } from "workflow/api"
import { hostedMode } from "@/server/hosted/config"
import { runAnikotoCron } from "@/server/hosted/anikoto-cron"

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
  try {
    const run = await start(runAnikotoCron, [randomUUID()])
    return Response.json({ runId: run.runId }, { status: 202, headers })
  } catch (error) {
    console.error("Could not start the Anikoto summary workflow.", error)
    return Response.json({ error: "Could not start the episode-count sync." }, { status: 503, headers })
  }
}
