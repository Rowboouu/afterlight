const origin = URL.parse(process.argv[2] ?? "")
const secret = process.env.CRON_SECRET

if (!origin || origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" ||
  origin.search || origin.hash || !secret) {
  console.error("Provide the deployed Afterlight HTTPS origin and set CRON_SECRET.")
  process.exitCode = 1
} else {
  try {
    const response = await fetch(new URL("/api/admin/episode-preview-backfill", origin), {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    })
    if (response.status !== 202) throw new Error(`Backfill request returned HTTP ${response.status}.`)
    const { runId } = await response.json()
    if (typeof runId !== "string") throw new Error("Backfill response did not include a workflow run ID.")
    console.log(`Episode preview backfill queued (${runId}).`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Backfill request failed.")
    process.exitCode = 1
  }
}
