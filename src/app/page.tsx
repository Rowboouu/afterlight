import { Suspense } from "react"
import { getHome, openFilm } from "@/server/catalog"
import { getLibraryForRequest } from "@/server/hosted/library"
import { getAnikotoRankings } from "@/server/providers/anikoto-ranking"
import { Strip } from "@/components/catalog/catalog"
import { Featured } from "@/components/catalog/featured"
import { RecentlyWatched } from "@/components/catalog/recently-watched"
import { HomeTopAnime } from "@/components/catalog/home-top-anime"
import { TopAnimeLoading } from "@/components/catalog/top-anime"
import { EpisodeAvailabilityProvider } from "@/components/catalog/episode-availability"
import { mostRecentPerAnime } from "@/lib/watch-history"
import "@/components/catalog/catalog.css"

export const dynamic = "force-dynamic"

export default async function HomePage() {
  const rankingRequest = getAnikotoRankings().catch(() => undefined)
  const [data, { history, entries }] = await Promise.all([
    getHome().catch(() => undefined),
    getLibraryForRequest(),
  ])
  const recent = mostRecentPerAnime(history, 12)
  const watchlist = entries.filter(entry => entry.status || entry.favorite).map(entry => entry.anime).slice(0, 12)
  const rankingCatalog = [...Object.values(data ?? {}).flat(), ...recent.map(entry => entry.anime), ...watchlist]
  return (
    <EpisodeAvailabilityProvider>
    <main className="catalog-page catalog-page--wide">
      <Featured items={data?.featured.length ? data.featured : [openFilm]} />
      {!data && <p className="catalog-notice" role="status">The anime catalog is temporarily unavailable. Your library and the open film are still accessible.</p>}
      <div className="grid gap-x-8 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,23rem)] lg:items-start">
        <div className="min-w-0">
          <RecentlyWatched initialHistory={recent} />
          <Strip title="Trending now" items={data?.trending} />
        </div>
        <Suspense fallback={<TopAnimeLoading />}>
          <HomeTopAnime request={rankingRequest} catalog={rankingCatalog} />
        </Suspense>
      </div>
      <Strip title="Your watchlist" items={watchlist} href="/library" />
      <Strip title="Popular picks" items={data?.popular} href="/discover?sort=popularity" />
      <Strip title="Currently airing" items={data?.airing} href="/discover?status=RELEASING" />
      <Strip title="Coming soon" items={data?.upcoming} href="/discover?status=NOT_YET_RELEASED" />
      <Strip title="Top rated" items={data?.top} href="/discover?sort=rating" />
    </main>
    </EpisodeAvailabilityProvider>
  )
}
