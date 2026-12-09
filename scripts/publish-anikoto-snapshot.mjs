import { resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { createClient } from "@supabase/supabase-js"

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
const key = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
if (!url || !key) throw new Error("Set the Supabase URL and server secret before publishing.")

const db = new DatabaseSync(resolve(process.env.ANIME_DB_PATH ?? "data/anime.sqlite"), { readOnly: true })
let rows
let syncedAt
try {
  db.exec("BEGIN")
  syncedAt = db.prepare("SELECT summary_synced_at FROM anikoto_availability_state WHERE id = 1").get()?.summary_synced_at
  rows = db.prepare("SELECT mal_id, sub_count, dub_count FROM anikoto_summary_snapshot").all()
  db.exec("COMMIT")
} finally {
  db.close()
}

if (!Number.isSafeInteger(syncedAt) || !rows.length) throw new Error("Run sync:anikoto to build the local summary snapshot first.")
const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
const { error } = await client.rpc("replace_anikoto_summary", { p_rows: rows, p_finished_at: syncedAt })
if (error) throw new Error(`Supabase snapshot import failed (${error.code || "request error"}).`)
console.log(`Sent ${rows.length} shared episode counts from snapshot ${new Date(syncedAt).toISOString()}.`)
