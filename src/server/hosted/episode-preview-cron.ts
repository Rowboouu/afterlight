import 'server-only'
import { setTimeout as delay } from 'node:timers/promises'
import { sleep } from 'workflow'
import type { EpisodePreview } from '@/lib/contracts'
import { EpisodePreviewRateLimitError, getAniZipEpisodePreviews, readCachedEpisodePreviews } from '../providers/episode-previews'
import { hostedAdmin } from './admin'
import { claimHostedEpisodePreview, mergeHostedEpisodePreviews } from './episode-previews'

type PreviewClaim = { mal_id: number; claimed_until: string }
type PreviewMap = Record<number, EpisodePreview>
type PreviewResult = 'ok' | 'failed' | { retryAfterMs: number }

const titlesPerStep = 20
const concurrentLookups = 4
const lookupPauseMs = 2_000
const retriesPerClaim = 3
const maxRetrySleepMs = 10 * 60_000

async function claimBatch(): Promise<PreviewClaim[]> {
  'use step'
  const { data, error } = await hostedAdmin().rpc('claim_episode_preview_batch')
  if (error) throw error
  if (!Array.isArray(data)) return []
  return data.filter((row): row is PreviewClaim => row && Number.isSafeInteger(row.mal_id) && row.mal_id > 0 && typeof row.claimed_until === 'string').slice(0, 250)
}

async function publishTitle(claim: PreviewClaim): Promise<PreviewResult> {
  const supabase = hostedAdmin()
  const { data, error: readError } = await supabase.from('episode_preview_cache')
    .select('previews').eq('mal_id', claim.mal_id).eq('claimed_until', claim.claimed_until).maybeSingle()
  if (readError || !data) return 'failed'

  const previous = readCachedEpisodePreviews(data.previews)
  let fresh: PreviewMap
  try { fresh = await getAniZipEpisodePreviews(claim.mal_id) }
  catch (error) {
    if (error instanceof EpisodePreviewRateLimitError) return { retryAfterMs: error.retryAfterMs }
    return 'failed'
  }
  const next = mergeHostedEpisodePreviews(previous, fresh)

  const { error, count } = await supabase.from('episode_preview_cache')
    .update({ previews: next, checked_at: new Date().toISOString(), claimed_until: null }, { count: 'exact' })
    .eq('mal_id', claim.mal_id).eq('claimed_until', claim.claimed_until)
    .select('mal_id')
  if (error || !count) return 'failed'
  return 'ok'
}

async function releaseClaim(claim: PreviewClaim, retryAfterMs: number) {
  const { error } = await hostedAdmin().from('episode_preview_cache')
    .update({ claimed_until: null, retry_after: new Date(Date.now() + retryAfterMs).toISOString() })
    .eq('mal_id', claim.mal_id).eq('claimed_until', claim.claimed_until)
  if (error) throw error
}

/** Claim and refresh one title after its details page has rendered. */
export async function refreshHostedEpisodePreview(malId: number): Promise<void> {
  const claim = await claimHostedEpisodePreview(malId)
  if (!claim) return
  const result = await publishTitle(claim)
  if (result === 'ok') return
  if (typeof result === 'object') {
    await releaseClaim(claim, result.retryAfterMs)
    return
  }
  // Keep transient provider failures from turning each page view into a fetch.
  await releaseClaim(claim, 15 * 60_000)
}

async function publishGroup(claims: PreviewClaim[]) {
  'use step'
  let titles = 0
  let failed = 0
  for (let offset = 0; offset < claims.length; offset += concurrentLookups) {
    const batch = claims.slice(offset, offset + concurrentLookups)
    const results = await Promise.allSettled(batch.map(publishTitle))
    const pending: PreviewClaim[] = []
    let retryAfterMs = 0
    for (const [index, result] of results.entries()) {
      if (result.status === 'rejected' || result.value === 'failed') failed++
      else if (result.value === 'ok') titles++
      else {
        pending.push(batch[index])
        retryAfterMs = Math.max(retryAfterMs, result.value.retryAfterMs)
      }
    }
    if (pending.length) {
      pending.push(...claims.slice(offset + batch.length))
      return { titles, failed, pending, retryAfterMs }
    }
    await delay(lookupPauseMs)
  }
  return { titles, failed, pending: [], retryAfterMs: 0 }
}

async function deferClaims(claims: PreviewClaim[], retryAfterMs: number) {
  'use step'
  const { error } = await hostedAdmin().from('episode_preview_cache')
    .update({ claimed_until: null, retry_after: new Date(Date.now() + retryAfterMs).toISOString() })
    .eq('claimed_until', claims[0].claimed_until)
    .in('mal_id', claims.map(claim => claim.mal_id))
  if (error) throw error
}

/** Refresh every eligible title by claiming successive batches. */
export async function runEpisodePreviewCron(): Promise<{ titles: number; failed: number; deferred: number; rateLimited: boolean }> {
  'use workflow'
  let titles = 0
  let failed = 0
  while (true) {
    const claims = await claimBatch()
    if (!claims.length) return { titles, failed, deferred: 0, rateLimited: false }

    let retries = 0
    for (let offset = 0; offset < claims.length; offset += titlesPerStep) {
      let pending = claims.slice(offset, offset + titlesPerStep)
      while (pending.length) {
        const result = await publishGroup(pending)
        titles += result.titles
        failed += result.failed
        pending = result.pending
        if (!pending.length) break

        retries++
        if (retries > retriesPerClaim || result.retryAfterMs > maxRetrySleepMs) {
          const deferred = [...pending, ...claims.slice(offset + titlesPerStep)]
          await deferClaims(deferred, result.retryAfterMs)
          return { titles, failed, deferred: deferred.length, rateLimited: true }
        }
        await sleep(result.retryAfterMs)
      }
    }
  }
}
