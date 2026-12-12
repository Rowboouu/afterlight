import Link from "next/link"
import { getPlayableNewlyAiredEpisodes } from "@/server/newly-aired"
import { AiredEpisodePoster } from "./catalog"

const initialCount = 12

export async function NewlyAiredEpisodes() {
  const result = await getPlayableNewlyAiredEpisodes()
  if (result.status === "unavailable") return <section className="catalog-section">
    <div className="catalog-section__head"><h2>Newly aired episodes</h2></div>
    <div className="catalog-state" role="status">Airing schedule is temporarily unavailable.</div>
  </section>
  if (!result.items.length) return <section className="catalog-section">
    <div className="catalog-section__head"><h2>Newly aired episodes</h2></div>
    <div className="catalog-state">No playable episodes from the past 7 days.</div>
  </section>

  return <section className="catalog-section">
    <div className="catalog-section__head">
      <div><h2>Newly aired episodes</h2><p>Latest playable episode per series from the past 7 days.</p></div>
      <Link className="catalog-button catalog-button--small" href="/discover?airing=week">View all</Link>
    </div>
    <div className="catalog-strip" data-afterlight-scroll-region="Newly aired episodes">
      {result.items.slice(0, initialCount).map(({ anime, episode, airingAt }) => <AiredEpisodePoster key={anime.id} item={anime} episode={episode} airingAt={airingAt} />)}
    </div>
  </section>
}
