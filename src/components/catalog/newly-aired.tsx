import Link from "next/link"
import { getNewlyAiredEpisodesForAvailableAnime } from "@/server/newly-aired"
import { AiredEpisodePoster } from "./catalog"

const initialCount = 12

export async function NewlyAiredEpisodes() {
  const result = await getNewlyAiredEpisodesForAvailableAnime(1)
  if (result.status === "unavailable") return <section className="catalog-section">
    <div className="catalog-section__head"><h2>Newly aired episodes</h2></div>
    <div className="catalog-state" role="status">Airing schedule is temporarily unavailable.</div>
  </section>
  return <section className="catalog-section">
    <div className="catalog-section__head">
      <div><h2>Newly aired episodes</h2><p>Latest episode aired in the past 7 days for series with recorded AniKoto episodes or a known playback source.</p></div>
      <Link className="catalog-button catalog-button--small" href="/discover?airing=week">View all</Link>
    </div>
    {result.items.length
      ? <div className="catalog-strip" data-afterlight-scroll-region="Newly aired episodes">
        {result.items.slice(0, initialCount).map(({ anime, episode, airingAt }) => <AiredEpisodePoster key={anime.id} item={anime} episode={episode} airingAt={airingAt} />)}
      </div>
      : <div className="catalog-state">No newly aired episodes with recorded availability in this preview.</div>}
  </section>
}
