import { notFound } from 'next/navigation'
import { after } from 'next/server'
import { getAnime } from '@/server/catalog'
import { getEpisodeGrid } from '@/server/providers'
import { getEpisodePreviewMetadata } from '@/server/providers/episode-previews'
import { getHostedEpisodePreviews } from '@/server/hosted/episode-previews'
import { refreshHostedEpisodePreview } from '@/server/hosted/episode-preview-cron'
import { hostedMode } from '@/server/hosted/config'
import { officialEpisodeArtwork } from '@/server/providers/official'
import { AnimeDetails } from '@/components/catalog/details'
import { Strip } from '@/components/catalog/catalog'
import { EpisodeAvailabilityProvider } from '@/components/catalog/episode-availability'
import '@/components/catalog/catalog.css'

export const dynamic = 'force-dynamic'

export default async function AnimePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isSafeInteger(id) || id < 1) notFound()
  const anime = await getAnime(id)
  if (!anime) notFound()
  const hosted = hostedMode()
  const episodes = getEpisodeGrid(anime)
  const malId = anime.malId
  const officialArtwork = officialEpisodeArtwork(id)
  const cached = hosted && malId ? getHostedEpisodePreviews(malId).catch(() => ({})) : undefined
  if (hosted && malId) {
    after(async () => {
      await refreshHostedEpisodePreview(malId).catch(() => undefined)
    })
  }
  const episodeGrid = Promise.all([episodes, cached]).then(([grid, cachedPreviews]) => ({ ...grid, cachedPreviews }))
  const previews = !hosted && malId ? episodes.then(grid => grid.list.length
    ? getEpisodePreviewMetadata(malId, grid.list)
    : {}).catch(() => ({})) : undefined
  return (
    <main className="catalog-page catalog-page--wide">
      <AnimeDetails key={id} anime={anime} episodeGrid={episodeGrid} previews={previews} officialArtwork={officialArtwork} />
      <EpisodeAvailabilityProvider>
        <Strip title="More like this" items={anime.recommendations} />
        <Strip title="Related titles" items={anime.related} />
      </EpisodeAvailabilityProvider>
    </main>
  )
}
