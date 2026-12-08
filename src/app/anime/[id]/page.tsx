import { notFound } from 'next/navigation'
import { getAnime } from '@/server/catalog'
import { discoverEpisodes } from '@/server/providers'
import { AnimeDetails } from '@/components/catalog/details'
import { Strip } from '@/components/catalog/catalog'
import '@/components/catalog/catalog.css'

export const dynamic = 'force-dynamic'

export default async function AnimePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isInteger(id)) notFound()
  const anime = await getAnime(id)
  if (!anime) notFound()
  const episodes = discoverEpisodes(id, { waitForRefresh: true }).catch(() => null)
  return <main className="catalog-page"><AnimeDetails key={id} anime={anime} episodes={episodes}/><Strip title="More like this" items={anime.recommendations} /><Strip title="Related titles" items={anime.related}/></main>
}
