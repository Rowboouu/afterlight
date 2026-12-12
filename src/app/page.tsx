import { Suspense } from "react"
import { getHome, openFilm } from "@/server/catalog"
import { HomeWatchlist } from "@/components/catalog/home-watchlist"
import { getAnikotoRankings } from "@/server/providers/anikoto-ranking"
import { Strip } from "@/components/catalog/catalog"
import { Featured } from "@/components/catalog/featured"
import { RecentlyWatched } from "@/components/catalog/recently-watched"
import { NewlyAiredEpisodes } from "@/components/catalog/newly-aired"
import { HomeTopAnime } from "@/components/catalog/home-top-anime"
import { TopAnimeLoading } from "@/components/catalog/top-anime"
import { EpisodeAvailabilityProvider } from "@/components/catalog/episode-availability"
import "@/components/catalog/catalog.css"

export const dynamic = "force-dynamic"

export default async function HomePage() {
  const rankingRequest = getAnikotoRankings().catch(() => undefined)
  const data = await getHome().catch(() => undefined)
  const rankingCatalog = Object.values(data ?? {}).flat()
  return (
    <EpisodeAvailabilityProvider>
    <main className="catalog-page catalog-page--wide min-w-0">
      <Featured items={data?.featured.length ? data.featured : [openFilm]} />
      {!data && <p className="catalog-notice" role="status">The anime catalog is temporarily unavailable. The open film remains accessible.</p>}
      <div className="grid min-w-0 grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,23rem)] lg:grid-rows-[auto_1fr] lg:items-start">
        <div className="home-feed__first min-w-0 lg:col-start-1 lg:row-start-1">
          <Suspense fallback={<p className="catalog-notice" role="status" aria-busy="true">Loading recent episodes…</p>}><RecentlyWatched /></Suspense>
          <Suspense fallback={<p className="catalog-notice" role="status" aria-busy="true">Loading the airing schedule…</p>}><NewlyAiredEpisodes /></Suspense>
          <Strip title="Trending now" items={data?.trending} />
        </div>
        <div className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <Suspense fallback={<TopAnimeLoading />}>
            <HomeTopAnime request={rankingRequest} catalog={rankingCatalog} />
          </Suspense>
        </div>
        <div className="min-w-0 lg:col-start-1 lg:row-start-2">
          <Suspense fallback={<p className="catalog-notice" role="status" aria-busy="true">Loading your watchlist…</p>}><HomeWatchlist /></Suspense>
          <Strip title="Popular picks" items={data?.popular} href="/discover?sort=popularity" />
          <Strip title="Currently airing" items={data?.airing} href="/discover?status=RELEASING" />
          <Strip title="Coming soon" items={data?.upcoming} href="/discover?status=NOT_YET_RELEASED" />
          <Strip title="Top rated" items={data?.top} href="/discover?sort=rating" />
        </div>
      </div>
    </main>
    </EpisodeAvailabilityProvider>
  )
}
