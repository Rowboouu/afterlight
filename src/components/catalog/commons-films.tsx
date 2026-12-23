import Image from "next/image"
import type { Item } from "@/lib/contracts"
import { AnimePreviewLink } from "./anime-preview-link"
import { AvailabilityLabel } from "./episode-availability"
import { LibraryQuickActions } from "./library-quick-actions"
import "./commons-films.css"

function filmTitle(film: Item) {
  return film.title || film.english || film.romaji || film.native || "Untitled film"
}

export function CommonsFilms({ films }: { films: Item[] }) {
  if (!films.length) return null

  return (
    <section className="commons-films catalog-section" aria-labelledby="commons-films-title">
      <div className="catalog-section__head">
        <div>
          <h2 id="commons-films-title">Japanese animation from the Commons</h2>
        </div>
      </div>
      <div className="commons-films__rail">
        {films.map(film => {
          const title = filmTitle(film)
          const year = film.year || (film.startDate ? Number(film.startDate.slice(0, 4)) : undefined)

          return (
            <article className="commons-film relative max-h-64 w-full max-w-[280px]" key={film.id}>
              <AnimePreviewLink className="commons-film__link" href={`/watch/${film.id}/1`} aria-label={`Watch ${title}`} prefetch={false} preview={{ title, description: film.description, year, format: film.format, genres: film.genres, banner: film.banner, cover: film.cover }}>
                <div className="commons-film__art w-full max-h-[158px]" data-preview-artwork>
                  {film.cover ? <Image src={film.cover} alt="" fill sizes="(max-width: 600px) 68vw, 280px" /> : <span aria-hidden="true">Film</span>}
                  <span className="commons-film__play" aria-hidden="true">▶</span>
                  <AvailabilityLabel id={film.id} malId={film.malId} expected={film.episodes} onArtwork />
                </div>
                <div className="commons-film__copy">
                  <h3>{title}</h3>
                  {year && <span>{year}</span>}
                </div>
              </AnimePreviewLink>
              <LibraryQuickActions anime={film} />
            </article>
          )
        })}
      </div>
    </section>
  )
}
