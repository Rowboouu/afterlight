import 'server-only'
import type { EpisodeAudioCounts } from '@/lib/contracts'
import { hostedAdmin } from './admin'
import type { AnikotoCacheRow } from '../library/db'

type CountRow = { mal_id: number; sub_count: number | null; dub_count: number | null }
type HostedCache = { mal_id: number; series_id: string; episodes_json: unknown; checked_at: number }

export async function getHostedCachedMalIds(animeIds: readonly number[]): Promise<Map<number, number>> {
  const ids = [...new Set(animeIds)].filter(id => Number.isSafeInteger(id) && id > 0)
  const result = new Map<number, number>()
  if (!ids.length) return result
  const { data, error } = await hostedAdmin().from('anikoto_cache')
    .select('anime_id,mal_id').in('anime_id', ids)
  if (error) throw error
  for (const value of data ?? []) {
    const row = value as { anime_id: number; mal_id: number }
    if (Number.isSafeInteger(row.anime_id) && Number.isSafeInteger(row.mal_id) && row.mal_id > 0) {
      result.set(row.anime_id, row.mal_id)
    }
  }
  return result
}

export async function getHostedSummaryPublishedAt(): Promise<number | undefined> {
  const { data, error } = await hostedAdmin().from('anikoto_sync_control').select('updated_at').eq('control_key', 'summary').maybeSingle()
  if (error) throw error
  const updatedAt = (data as { updated_at?: unknown } | null)?.updated_at
  return typeof updatedAt === 'number' && Number.isSafeInteger(updatedAt) ? updatedAt : undefined
}

export async function getHostedAvailability(malIds: readonly number[]) {
  const ids = [...new Set(malIds)].filter(id => Number.isSafeInteger(id) && id > 0)
  const counts = new Map<number, EpisodeAudioCounts>()
  if (!ids.length) return counts
  const supabase = hostedAdmin()
  const fields = 'mal_id,sub_count,dub_count'
  const [summary, verified] = await Promise.all([
    supabase.from('anikoto_summary_snapshot').select(fields).in('mal_id', ids),
    supabase.from('anikoto_verified_counts').select(fields).in('mal_id', ids),
  ])
  if (summary.error) throw summary.error
  if (verified.error) throw verified.error
  for (const row of [...summary.data, ...verified.data] as CountRow[]) {
    const previous = counts.get(row.mal_id)
    counts.set(row.mal_id, {
      sub: row.sub_count ?? previous?.sub ?? null,
      dub: row.dub_count ?? previous?.dub ?? null,
    })
  }
  return counts
}

export async function getHostedEpisodeCache(animeId: number): Promise<AnikotoCacheRow | undefined> {
  if (!Number.isSafeInteger(animeId) || animeId < 1) return undefined
  const { data, error } = await hostedAdmin().from('anikoto_cache')
    .select('mal_id,series_id,episodes_json,checked_at').eq('anime_id', animeId).maybeSingle()
  if (error) throw error
  if (!data) return undefined
  const row = data as HostedCache
  if (!Number.isSafeInteger(row.mal_id) || typeof row.series_id !== 'string' ||
    !Number.isSafeInteger(row.checked_at)) return undefined
  const episodesJson = typeof row.episodes_json === 'string' ? row.episodes_json : JSON.stringify(row.episodes_json)
  return { malId: row.mal_id, seriesId: row.series_id, episodesJson, checkedAt: row.checked_at }
}

export async function hostedSummaryChangedSince(malId: number, checkedAt: number): Promise<boolean> {
  const { data, error } = await hostedAdmin().from('anikoto_summary_snapshot').select('changed_at').eq('mal_id', malId).maybeSingle()
  if (error) throw error
  const changedAt = (data as { changed_at?: unknown } | null)?.changed_at
  return typeof changedAt === 'number' && changedAt > checkedAt
}

export async function takeHostedAnikotoRequestSlot(now = Date.now()): Promise<boolean> {
  const { data, error } = await hostedAdmin().rpc('take_anikoto_request_slot', { p_now: now })
  if (error) throw error
  return data === true
}

export async function saveHostedAnikotoCheck(animeId: number, malId: number, seriesId: string, episodes: unknown[], countsValue: EpisodeAudioCounts, checkedAt: number): Promise<void> {
  const { error } = await hostedAdmin().rpc('save_anikoto_episode_check', {
    p_anime_id: animeId,
    p_mal_id: malId,
    p_series_id: seriesId,
    p_episodes: episodes,
    p_sub_count: countsValue.sub,
    p_dub_count: countsValue.dub,
    p_checked_at: checkedAt,
  })
  if (error) throw error
}
