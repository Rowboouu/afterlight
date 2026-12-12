import "server-only"
import { timingSafeEqual } from "node:crypto"
import { hostedMode } from "./config"

export const scheduleHeaders = { "Cache-Control": "no-store" }

export function rejectUnauthorizedSchedule(request: Request): Response | undefined {
  const secret = process.env.CRON_SECRET
  if (!hostedMode() || !secret) {
    return Response.json({ error: "Schedule is unavailable." }, { status: 503, headers: scheduleHeaders })
  }
  const received = Buffer.from(request.headers.get("authorization") ?? "")
  const expected = Buffer.from(`Bearer ${secret}`)
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    return Response.json({ error: "Unauthorized." }, { status: 401, headers: scheduleHeaders })
  }
}
