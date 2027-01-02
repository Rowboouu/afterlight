"use client"

import Image from "next/image"
import Link from "next/link"
import { Check, Clapperboard, Star } from "lucide-react"
import type { AnimeDetail, Item } from "@/lib/contracts"
import { LibraryQuickActions, usePersonalLibraryStatus } from "@/components/catalog/library-quick-actions"

const titleOf = (anime: Item) => anime.english || anime.title || anime.romaji || anime.native || "Untitled anime"
const yearOf = (anime: Item) => anime.year || (anime.startDate ? Number(anime.startDate.slice(0, 4)) : undefined)
const scoreOf = (score: number) => (score / 10).toFixed(1)

function CompactAnimeCard({ anime }: { anime: Item }) {
  const title = titleOf(anime)
  const completed = usePersonalLibraryStatus(anime.id) === "completed"
  const metadata = [anime.format?.replaceAll("_", " "), yearOf(anime)].filter(Boolean).join(" · ")

  return (
    <div className="flex min-w-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--background)]/45 p-2 transition-colors hover:border-[var(--accent)]">
    <Link href={`/anime/${anime.id}`} prefetch={false} aria-label={`View ${title}${completed ? " · Completed" : ""}`} className="group flex min-w-0 flex-1 items-center gap-3 focus-visible:outline-offset-2">
      <span className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-md bg-linear-to-br from-neutral-800 to-neutral-950 text-[var(--muted)]">
        {anime.cover ? <Image src={anime.cover} alt="" fill sizes="56px" className="object-cover transition-transform group-hover:scale-105" /> : <Clapperboard size={19} aria-hidden="true" />}
        {completed && <span className="absolute right-1.5 bottom-1.5 -rotate-[30deg] rounded-xs border-2 border-current bg-neutral-950/35 p-0.5 text-red-400 shadow-sm shadow-black/70" title="Completed"><Check size={12} aria-hidden="true" /></span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block line-clamp-2 text-sm font-semibold leading-snug text-[var(--foreground)]">{title}</span>
        {metadata && <span className="mt-1 block truncate text-xs capitalize text-[var(--muted)]">{metadata}</span>}
      </span>
    </Link>
    <LibraryQuickActions className="library-quick-actions--inline" anime={anime} />
    </div>
  )
}

function RelatedSection({ title, items }: { title: string; items: Item[] }) {
  if (!items.length) return null
  const initialCount = 4
  return (
    <section aria-label={title} className="border-t border-[var(--border)] pt-5 first:border-0 first:pt-0">
      <h2 className="mb-3 font-[family-name:var(--font-display,Georgia,serif)] text-xl">{title}</h2>
      <div className="grid gap-2">
        {items.slice(0, initialCount).map((item, index) => <CompactAnimeCard anime={item} key={`${item.id}-${index}`} />)}
      </div>
      {items.length > initialCount && <details className="group/more mt-3">
        <summary className="w-fit cursor-pointer rounded px-1 py-1 text-xs font-semibold text-[var(--accent)] marker:text-[var(--accent)] hover:underline focus-visible:outline-offset-2">
          <span className="group-open/more:hidden">Show {items.length - initialCount} more</span>
          <span className="hidden group-open/more:inline">Show fewer</span>
        </summary>
        <div className="mt-2 grid gap-2">
          {items.slice(initialCount).map((item, index) => <CompactAnimeCard anime={item} key={`${item.id}-${index + initialCount}`} />)}
        </div>
      </details>}
    </section>
  )
}

export function WatchSidebar({ anime }: { anime: AnimeDetail }) {
  const related = anime.related ?? []
  const recommended = anime.recommendations ?? []
  if (!related.length && !recommended.length) return null

  return (
    <aside className="watch-sidebar h-fit rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4 sm:p-5">
      <div className="grid gap-5">
        <RelatedSection title="Related" items={related} />
        <RelatedSection title="Recommended" items={recommended} />
      </div>
    </aside>
  )
}

export function WatchAnimeInfo({ anime }: { anime: AnimeDetail }) {
  const title = titleOf(anime)
  const details = [anime.format?.replaceAll("_", " "), anime.status?.replaceAll("_", " "), anime.episodes ? `${anime.episodes} episodes` : undefined, anime.startDate || yearOf(anime)]
    .filter(Boolean)

  return (
    <section className="watch-info grid gap-5 rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4 sm:grid-cols-[112px_minmax(0,1fr)] sm:gap-6 sm:p-6">
      <Link href={`/anime/${anime.id}`} aria-label={`View ${title} details`} prefetch={false} className="relative mx-auto grid aspect-[2/3] w-28 place-items-center overflow-hidden rounded-lg bg-linear-to-br from-neutral-800 to-neutral-950 text-[var(--muted)] ring-1 ring-[var(--border)] sm:mx-0">
        {anime.cover ? <Image src={anime.cover} alt="" fill sizes="112px" className="object-cover" /> : <Clapperboard size={28} aria-hidden="true" />}
      </Link>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="font-[family-name:var(--font-serif,Georgia,serif)] text-2xl font-medium tracking-tight sm:text-3xl">{title}</h1>
          {anime.score != null && <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--accent)]" aria-label={`Catalog score ${scoreOf(anime.score)} out of 10`}><Star size={15} fill="currentColor" aria-hidden="true" />{scoreOf(anime.score)}<span className="font-normal text-[var(--muted)]">/ 10</span></span>}
        </div>
        {details.length > 0 && <p className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 text-xs capitalize text-[var(--muted)]">{details.map((detail, index) => <span key={`${detail}-${index}`}>{index > 0 && <span aria-hidden="true" className="mr-2 text-[var(--border)]">·</span>}{detail}</span>)}</p>}
        {anime.genres.length > 0 && <ul aria-label="Genres" className="mt-2 flex flex-wrap gap-2">{anime.genres.map(genre => <li key={genre} className="rounded-full border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--foreground)]">{genre}</li>)}</ul>}
        <p className="mt-4 text-sm leading-relaxed text-[var(--muted)]">{anime.description || "No synopsis is available for this title yet."}</p>
        <Link href={`/anime/${anime.id}`} prefetch={false} className="mt-4 inline-flex min-h-10 items-center rounded-md border border-[var(--border)] px-3 py-2 text-sm font-semibold transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] focus-visible:outline-offset-2">Anime details</Link>
        <LibraryQuickActions anime={anime} className="catalog-library-tools__quick mt-3" showFavorite />
      </div>
    </section>
  )
}
