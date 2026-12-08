import type { EpisodeAudioCounts } from '../../lib/contracts.ts'
import { sqlite } from './db.ts'

type CountsRow = { sub: number | null; dub: number | null }
let heldLeaseUntil: number | undefined

export function readAnikotoAvailability(malId: number): EpisodeAudioCounts | undefined {
  const verified = sqlite.prepare('SELECT sub_count AS sub, dub_count AS dub FROM anikoto_verified_counts WHERE mal_id = ?').get(malId) as CountsRow | undefined
  if (verified) return verified
  return sqlite.prepare('SELECT sub_count AS sub, dub_count AS dub FROM anikoto_summary_snapshot WHERE mal_id = ?').get(malId) as CountsRow | undefined
}

export function writeVerifiedAnikotoCounts(malId: number, counts: EpisodeAudioCounts, checkedAt: number): void {
  sqlite.prepare('INSERT INTO anikoto_verified_counts (mal_id, sub_count, dub_count, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT(mal_id) DO UPDATE SET sub_count=excluded.sub_count, dub_count=excluded.dub_count, checked_at=excluded.checked_at WHERE excluded.checked_at >= anikoto_verified_counts.checked_at')
    .run(malId, counts.sub, counts.dub, checkedAt)
}

export function replaceAnikotoSummary(rows: ReadonlyMap<number, EpisodeAudioCounts>, finishedAt: number): void {
  sqlite.exec('BEGIN IMMEDIATE')
  try {
    const previous = new Map<number, { sub: number | null; dub: number | null; changedAt: number }>()
    for (const row of sqlite.prepare('SELECT mal_id AS malId, sub_count AS sub, dub_count AS dub, changed_at AS changedAt FROM anikoto_summary_snapshot').all() as Array<{ malId: number; sub: number | null; dub: number | null; changedAt: number }>) previous.set(row.malId, row)
    sqlite.exec('DELETE FROM anikoto_summary_snapshot')
    const insert = sqlite.prepare('INSERT INTO anikoto_summary_snapshot (mal_id, sub_count, dub_count, changed_at) VALUES (?, ?, ?, ?)')
    for (const [malId, counts] of rows) {
      const old = previous.get(malId)
      const changedAt = old && old.sub === counts.sub && old.dub === counts.dub ? old.changedAt : finishedAt
      insert.run(malId, counts.sub, counts.dub, changedAt)
    }
    sqlite.prepare('UPDATE anikoto_availability_state SET summary_synced_at = ? WHERE id = 1').run(finishedAt)
    sqlite.exec('COMMIT')
  } catch (error) {
    sqlite.exec('ROLLBACK')
    throw error
  }
}

export function lastAnikotoSummarySync(): number | undefined {
  const row = sqlite.prepare('SELECT summary_synced_at AS syncedAt FROM anikoto_availability_state WHERE id = 1').get() as { syncedAt: number | null } | undefined
  return row?.syncedAt ?? undefined
}

export function takeAnikotoRequestSlot(now = Date.now()): boolean {
  sqlite.exec('BEGIN IMMEDIATE')
  try {
    sqlite.prepare('DELETE FROM anikoto_request_slots WHERE requested_at <= ?').run(now - 120_000)
    const count = sqlite.prepare('SELECT COUNT(*) AS count FROM anikoto_request_slots').get() as { count: number }
    if (count.count >= 54) {
      sqlite.exec('COMMIT')
      return false
    }
    sqlite.prepare('INSERT INTO anikoto_request_slots (requested_at) VALUES (?)').run(now)
    sqlite.exec('COMMIT')
    return true
  } catch (error) {
    sqlite.exec('ROLLBACK')
    throw error
  }
}

export function anikotoSummaryChangedSince(malId: number, checkedAt: number): boolean {
  const row = sqlite.prepare('SELECT changed_at AS changedAt FROM anikoto_summary_snapshot WHERE mal_id = ?').get(malId) as { changedAt: number } | undefined
  return row !== undefined && row.changedAt > checkedAt
}

export function tryStartAnikotoSummarySync(now = Date.now()): boolean {
  const until = now + 20 * 60_000
  const result = sqlite.prepare('UPDATE anikoto_availability_state SET summary_lease_until = ? WHERE id = 1 AND (summary_lease_until IS NULL OR summary_lease_until <= ?)').run(until, now)
  if (result.changes !== 1) return false
  heldLeaseUntil = until
  return true
}

export function finishAnikotoSummarySync(): void {
  if (heldLeaseUntil === undefined) return
  sqlite.prepare('UPDATE anikoto_availability_state SET summary_lease_until = NULL WHERE id = 1 AND summary_lease_until = ?').run(heldLeaseUntil)
  heldLeaseUntil = undefined
}
