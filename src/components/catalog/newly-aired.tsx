import { getNewlyAiredEpisodes } from "@/server/catalog"
import { Poster } from "./catalog"

const airedDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "Asia/Manila" })

export async function NewlyAiredEpisodes() {
  const result = await getNewlyAiredEpisodes()
  if (result.status === "unavailable") return <section className="catalog-section">
    <div className="catalog-section__head"><h2>Newly aired episodes</h2></div>
    <div className="catalog-state" role="status">Airing schedule is temporarily unavailable.</div>
  </section>
  if (!result.items.length) return <section className="catalog-section">
    <div className="catalog-section__head"><h2>Newly aired episodes</h2></div>
    <div className="catalog-state">No anime episodes aired in the past 7 days.</div>
  </section>

  return <section className="catalog-section">
    <div className="catalog-section__head"><div><h2>Newly aired episodes</h2><p>Latest episode per series, from the past 7 days.</p></div></div>
    <div className="catalog-strip" data-afterlight-scroll-region="Newly aired episodes">
      {result.items.map(({ anime, episode, airingAt }) => {
        const date = new Date(airingAt * 1000)
        return <Poster key={anime.id} item={anime} subtitle={<>Episode {episode} · <time dateTime={date.toISOString()}>{airedDate.format(date)}</time></>} />
      })}
    </div>
  </section>
}
