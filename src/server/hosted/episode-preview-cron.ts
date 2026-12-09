import 'server-only'
import type { EpisodePreview } from '@/lib/contracts'
import { EpisodePreviewRateLimitError, getAniZipEpisodePreviews, readCachedEpisodePreviews, safeJikanImage } from '../providers/episode-previews'
import { hostedAdmin } from './admin'

type PreviewClaim = { mal_id: number; claimed_until: string }
type PreviewMap = Record<number, EpisodePreview>

async function claimBatch(): Promise<PreviewClaim[]> {
  'use step'
  const { data, error } = await hostedAdmin().rpc('claim_episode_preview_batch')
  if (error) throw error
  if (!Array.isArray(data)) return []
  return data.filter((row): row is PreviewClaim => row && Number.isSafeInteger(row.mal_id) && row.mal_id > 0 && typeof row.claimed_until === 'string').slice(0, 250)
}

async function publishTitle(claim: PreviewClaim): Promise<'ok' | 'rate-limited' | 'failed'> {
  'use step'
  const supabase = hostedAdmin()
  const { data, error: readError } = await supabase.from('episode_preview_cache')
    .select('previews').eq('mal_id', claim.mal_id).eq('claimed_until', claim.claimed_until).maybeSingle()
  if (readError || !data) return 'failed'

  const previous = readCachedEpisodePreviews(data.previews)
  let fresh: PreviewMap
  try { fresh = await getAniZipEpisodePreviews(claim.mal_id) }
  catch (error) {
    if (error instanceof EpisodePreviewRateLimitError) return 'rate-limited'
    return 'failed'
  }
  const next: PreviewMap = { ...previous }
  for (const [key, value] of Object.entries(fresh)) {
    const episode = Number(key)
    const prior = previous[episode]
    next[episode] = {
      thumbnail: value.thumbnail,
      alternateThumbnail: prior?.alternateThumbnail ?? safeJikanImage(prior?.thumbnail),
      title: value.title ?? prior?.title,
    }
  }

  const { error, count } = await supabase.from('episode_preview_cache')
    .update({ previews: next, checked_at: new Date().toISOString() }, { count: 'exact' })
    .eq('mal_id', claim.mal_id).eq('claimed_until', claim.claimed_until)
    .select('mal_id')
  if (error || !count) return 'failed'
  return 'ok'
}

/** Refresh a bounded batch of episode preview metadata. */
export async function runEpisodePreviewCron(): Promise<{ titles: number; failed: number; deferred: number }> {
  'use workflow'
  const claims = await claimBatch()
  let titles = 0
  let failed = 0
  let deferred = 0
  for (let offset = 0; offset < claims.length; offset += 4) {
    const batch = claims.slice(offset, offset + 4)
    const results = await Promise.allSettled(batch.map(publishTitle))
    let rateLimited = false
    for (const result of results) {
      if (result.status === 'rejected' || result.value === 'failed') failed++
      else if (result.value === 'ok') titles++
      else { deferred++; rateLimited = true }
    }
    if (rateLimited) {
      deferred += claims.length - offset - batch.length
      break
    }
  }
  return { titles, failed, deferred }
}
