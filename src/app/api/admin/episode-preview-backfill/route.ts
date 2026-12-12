import { start } from "workflow/api"
import { runEpisodePreviewCron } from "@/server/hosted/episode-preview-cron"
import { rejectUnauthorizedSchedule, scheduleHeaders } from "@/server/hosted/schedule-auth"

export const runtime = "nodejs"

export async function POST(request: Request) {
  const denied = rejectUnauthorizedSchedule(request)
  if (denied) return denied
  try {
    const { runId } = await start(runEpisodePreviewCron, [])
    return Response.json({ runId }, { status: 202, headers: scheduleHeaders })
  } catch (error) {
    console.error("Could not start the episode preview backfill.", error)
    return Response.json({ error: "Could not start the episode preview backfill." }, { status: 503, headers: scheduleHeaders })
  }
}
