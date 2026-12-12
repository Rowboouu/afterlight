import "server-only"
import type { EpisodePreview } from "@/lib/contracts"
import { hostedAdmin } from "./admin"
import { readCachedEpisodePreviews, safeJikanImage } from "../providers/episode-previews"

export type HostedEpisodePreviewClaim = { mal_id: number; claimed_until: string }

export async function claimHostedEpisodePreview(malId: number): Promise<HostedEpisodePreviewClaim | undefined> {
  const { data, error } = await hostedAdmin().rpc("claim_episode_preview_title", { p_mal_id: malId })
  if (error) throw error
  if (!Array.isArray(data)) return undefined
  const row = data.find((candidate): candidate is HostedEpisodePreviewClaim => candidate &&
    Number(candidate.mal_id) === malId && typeof candidate.claimed_until === "string")
  return row
}

export async function getHostedEpisodePreviews(malId: number): Promise<Record<number, EpisodePreview>> {
  const supabase = hostedAdmin()
  const { data, error } = await supabase.from("episode_preview_cache")
    .select("previews").eq("mal_id", malId).abortSignal(AbortSignal.timeout(1_500)).maybeSingle()
  if (error) throw error
  return readCachedEpisodePreviews(data?.previews)
}

export function mergeHostedEpisodePreviews(
  previous: Record<number, EpisodePreview>,
  fresh: Record<number, EpisodePreview>,
): Record<number, EpisodePreview> {
  const next = { ...previous }
  for (const [key, value] of Object.entries(fresh)) {
    const episode = Number(key)
    const prior = previous[episode]
    next[episode] = {
      thumbnail: value.thumbnail,
      alternateThumbnail: prior?.alternateThumbnail ?? safeJikanImage(prior?.thumbnail),
      title: value.title ?? prior?.title,
    }
  }
  return next
}
