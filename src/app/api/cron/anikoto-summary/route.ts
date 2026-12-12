import { randomUUID } from "node:crypto"
import { start } from "workflow/api"
import { runAnikotoCron } from "@/server/hosted/anikoto-cron"
import { rejectUnauthorizedSchedule, scheduleHeaders } from "@/server/hosted/schedule-auth"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const denied = rejectUnauthorizedSchedule(request)
  if (denied) return denied
  try {
    const { runId } = await start(runAnikotoCron, [randomUUID()])
    return Response.json({ runId }, { status: 202, headers: scheduleHeaders })
  } catch (error) {
    console.error("Could not start the Anikoto summary workflow.", error)
    return Response.json({ error: "Could not start the episode-count sync." }, { status: 503, headers: scheduleHeaders })
  }
}
