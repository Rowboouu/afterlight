import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getAnime } from '@/server/catalog';
import { getLibraryForRequest } from '@/server/hosted/library';
import Playback from '@/components/playback/Playback';
import type { AnimeDetail } from '@/lib/contracts';
import { isAnimeId } from '@/lib/anime-id';
import { getEpisodeGrid } from '@/server/providers';
import { publisherLinks } from '@/server/providers/publisher-links';

type Props = {
  params: Promise<{ id: string; episode: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id, episode } = await params;
  let title = `Configured anime #${id}`;
  try { title = (await getAnime(Number(id)))?.title ?? title; } catch { /* The playback route has a local metadata fallback. */ }
  return { title: `${title} · Episode ${episode} | Afterlight` };
}

export default async function WatchPage({ params }: Props) {
  const { id, episode } = await params;
  const animeId = Number(id);
  const episodeNumber = Number(episode);
  if (!isAnimeId(animeId) || !Number.isSafeInteger(episodeNumber) || episodeNumber < 1 || episodeNumber > 10_000) notFound();
  let anime: AnimeDetail | null = null;
  try { anime = await getAnime(animeId); } catch { /* A cached local record can still make local media playable. */ }
  if (!anime) try {
    const library = await getLibraryForRequest();
    const saved = [...library.entries, ...library.history].find((entry) => entry.anime.id === animeId)?.anime;
    if (saved) anime = { ...saved, characters: [], related: [], recommendations: [] };
  } catch { /* Database initialization may not be available yet. */ }
  if (!anime) anime = { id: animeId, title: `Configured anime #${animeId}`, genres: [], characters: [], related: [], recommendations: [] };
  if (!anime.publisherLinks) anime = { ...anime, publisherLinks: publisherLinks(undefined, animeId) };
  const episodes = await getEpisodeGrid(anime, { skipUncachedAnivexa: true });
  return <Playback key={`${animeId}-${episodeNumber}`} anime={anime} episode={episodeNumber} episodes={episodes} />;
}
