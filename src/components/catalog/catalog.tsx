"use client"

import Image from "next/image"
import Link from "next/link"
import { Clapperboard, Star } from "lucide-react"
import type { ReactNode } from "react"
import type { Item, Progress } from "@/lib/contracts"
import { AvailabilityLabel, useEpisodeAvailability } from "./episode-availability"
import { AnimePreviewLink } from "./anime-preview-link"
import { LibraryQuickActions, usePersonalLibraryStatus } from "./library-quick-actions"
import "./catalog.css"

export function titleOf(item: Item) {
  return item.english || item.title || item.romaji || item.native
}

export function yearOf(item: Item) {
  return item.year || (item.startDate ? Number(item.startDate.slice(0, 4)) : undefined)
}

export const scoreOf = (item: Item) => ((item.score ?? 0) / 10).toFixed(1)

const airedDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "Asia/Manila" })

export function AiredEpisodePoster({ item, episode, airingAt }: { item: Item; episode: number; airingAt: number }) {
  const date = new Date(airingAt * 1000)
  return <Poster item={item} episode={episode} subtitle={<>Episode {episode} · <time dateTime={date.toISOString()}>{airedDate.format(date)}</time></>} />
}

export function Poster({ item, progress, episode, subtitle }: { item: Item; progress?: Progress; episode?: number; subtitle?: ReactNode }) {
  const showAvailability = useEpisodeAvailability()
  const completed = usePersonalLibraryStatus(item.id) === "completed"
  const title = titleOf(item) || "Untitled anime"
  const watchEpisode = progress?.episode ?? episode
  const heading = watchEpisode === undefined ? `View ${title}` : `Watch ${title}, episode ${watchEpisode}`
  const link = watchEpisode === undefined ? `/anime/${item.id}` : `/watch/${item.id}/${watchEpisode}`
  return (
    <article className="catalog-card relative max-h-[390px] w-full max-w-[180px]">
      <AnimePreviewLink className="catalog-card__link" href={link} aria-label={completed ? `${heading} · Completed` : heading} prefetch={false} preview={{ title, description: item.description, year: yearOf(item), format: item.format, genres: item.genres, banner: item.banner, cover: item.cover }}>
        <div className="catalog-card__poster w-full max-h-[270px]" data-preview-artwork>
          {item.cover ? <Image src={item.cover} alt="" fill sizes="(max-width: 700px) 45vw, 180px" /> : <Clapperboard className="catalog-image-fallback" aria-hidden="true" size={26} />}
          {completed && <span className="catalog-card__completed-overlay" aria-hidden="true" />}
          {!progress && item.score != null && <span className="catalog-card__score"><Star size={12} fill="currentColor" /> {scoreOf(item)}</span>}
          {completed && <span className="catalog-card__completed">Completed</span>}
          {progress && progress.duration > 0 && <span className="catalog-card__progress"><span style={{ width: `${Math.min(100, 100 * progress.position / progress.duration)}%` }} /></span>}
          <AvailabilityLabel id={item.id} malId={item.malId} expected={item.episodes} onArtwork />
        </div>
        <div className="catalog-card__body">
          <div className="catalog-card__title">{title}</div>
          <div className="catalog-card__sub">{subtitle ?? (watchEpisode === undefined ? [yearOf(item), item.format?.replaceAll("_", " "), !showAvailability && item.episodes && `${item.episodes} eps`].filter(Boolean).join(" · ") : `Episode ${watchEpisode}`)}</div>
        </div>
      </AnimePreviewLink>
      <LibraryQuickActions anime={item} />
    </article>
  )
}

export function Strip({ title, items, history, href, controls, emptyContent }: { title: string; items?: Item[]; history?: Progress[]; href?: string; controls?: ReactNode; emptyContent?: ReactNode }) {
  const isEmpty = !items?.length && !history?.length
  if (isEmpty && emptyContent === undefined) return null
  const viewAll = href && <Link className="catalog-button catalog-button--small" href={href}>View all</Link>
  return (
    <section className="catalog-section">
      <div className="catalog-section__head">
        <h2>{title}</h2>
        {controls ? <div className="flex flex-wrap items-center justify-end gap-2">
          {controls}
          {viewAll}
        </div> : viewAll}
      </div>
      {isEmpty ? emptyContent : (
        <div className="catalog-strip" data-afterlight-scroll-region={title}>
          {items?.map(item => <Poster item={item} key={item.id} />)}
          {history?.map(entry => <Poster item={entry.anime} progress={entry} key={`${entry.anime.id}-${entry.episode}`} />)}
        </div>
      )}
    </section>
  )
}
