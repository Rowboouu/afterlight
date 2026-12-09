import { notFound } from 'next/navigation'
import { getAnime } from '@/server/catalog'
import { discoverEpisodes } from '@/server/providers'
import { getEpisodePreviews } from '@/server/providers/episode-previews'
import { officialEpisodeArtwork } from '@/server/providers/official'
import { AnimeDetails } from '@/components/catalog/details'
import { Strip } from '@/components/catalog/catalog'
import { EpisodeAvailabilityProvider } from '@/components/catalog/episode-availability'
import '@/components/catalog/catalog.css'

export const dynamic = 'force-dynamic'

export default async function AnimePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isInteger(id)) notFound()
  const anime = await getAnime(id)
  if (!anime) notFound()
  const episodes = discoverEpisodes(id, { waitForRefresh: true }).catch(() => null)
  const malId = anime.malId
  const previews = malId ? episodes.then(list => list?.length ? getEpisodePreviews(malId) : {}).catch(() => ({})) : undefined
  return (
    <main className="catalog-page catalog-page--wide">
      <AnimeDetails key={id} anime={anime} episodes={episodes} previews={previews} officialArtwork={officialEpisodeArtwork(id)} />
      <EpisodeAvailabilityProvider>
        <Strip title="More like this" items={anime.recommendations} />
        <Strip title="Related titles" items={anime.related} />
      </EpisodeAvailabilityProvider>
    </main>
  )
}
