import "server-only"
import type { EpisodePreview } from "@/lib/contracts"
import { hostedAdmin } from "./admin"
import { readCachedEpisodePreviews } from "../providers/episode-previews"

export async function queueHostedEpisodePreviews(malId: number) {
  const { error } = await hostedAdmin().rpc("queue_episode_preview", { p_mal_id: malId })
  if (error) throw error
}

export async function getHostedEpisodePreviews(malId: number): Promise<Record<number, EpisodePreview>> {
  const supabase = hostedAdmin()
  const { data, error } = await supabase.from("episode_preview_cache")
    .select("previews").eq("mal_id", malId).abortSignal(AbortSignal.timeout(1_500)).maybeSingle()
  if (error) throw error
  return readCachedEpisodePreviews(data?.previews)
}
