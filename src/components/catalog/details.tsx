'use client'

import Image from 'next/image'
import Link from 'next/link'
import { Suspense, use, useEffect, useMemo, useState } from 'react'
import { Play, Star } from 'lucide-react'
import type { AnimeDetail, EpisodeGrid, EpisodePreview as EpisodePreviewData } from '@/lib/contracts'
import { loadEpisodeAvailability, preloadWatch } from '@/lib/watch-episodes'
import { CatalogPager } from './catalog-pager'
import { LibraryQuickActions } from './library-quick-actions'
import { PublisherLinks } from '@/components/playback/PublisherLinks'
import { useNavigationEntryState } from '@/components/navigation-restoration'
import { scoreOf, titleOf, yearOf } from './catalog'
import { refreshAvailability } from './availability-cache'

const episodeLoading = <p className="catalog-state" role="status" aria-busy="true">Loading episodes…</p>

type EpisodePreviews = Record<number, EpisodePreviewData>
type EpisodeGridData = EpisodeGrid & { cachedPreviews?: EpisodePreviews }
const episodesPerPage = 24

function EpisodeArtwork({ images, directImages }: {
  images: readonly (string | undefined)[]
  directImages?: readonly (string | undefined)[]
}) {
  const [unavailable, setUnavailable] = useState<string[]>([])
  const image = images.find(url => url && !unavailable.includes(url))
  return image ? <Image src={image} alt="" fill unoptimized={directImages?.includes(image)} sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, (max-width: 1536px) 25vw, 17vw"
    className="object-cover opacity-85 motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-[1.04]"
    onError={() => setUnavailable(previous => [...previous, image])} /> : null
}

function EpisodePreview({ episode, preview, official, artwork, direct }: {
  episode: number; preview?: EpisodePreviewData; official?: string; artwork?: string; direct?: boolean
}) {
  const thumbnails = [preview?.thumbnail, preview?.alternateThumbnail]
  return <>
    <EpisodeArtwork images={[...thumbnails, official, artwork]} directImages={direct ? thumbnails : undefined} />
    {preview?.title && preview.title.toLowerCase() !== `episode ${episode}` && <span title={preview.title} className="absolute inset-x-0 bottom-0 z-10 truncate bg-linear-to-t from-black/90 to-transparent px-2 pb-2 pt-6 text-xs font-medium text-white sm:px-3">{preview.title}</span>}
  </>
}

function LiveEpisodePreview({ episode, previews, official, artwork }: { episode: number; previews: Promise<EpisodePreviews>; official?: string; artwork?: string }) {
  return <EpisodePreview episode={episode} preview={use(previews)[episode]} official={official} artwork={artwork} />
}

function EpisodeLinks({ animeId, malId, episodeGrid, previews, officialArtwork, artwork }: {
  animeId: number
  malId?: number
  episodeGrid: Promise<EpisodeGridData>
  previews?: Promise<EpisodePreviews>
  officialArtwork: Record<number, string>
  artwork?: string
}) {
  const { list: initial, knownSources: initialKnown, cachedPreviews } = use(episodeGrid)
  const [discovered, setDiscovered] = useState<number[]>()
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [savedPage, setPage] = useNavigationEntryState(`episode-range-${animeId}`, 0)
  const list = useMemo(() => [...new Set([...initial, ...(discovered ?? [])])].sort((a, b) => a - b), [initial, discovered])
  const known = useMemo(() => new Set([...initialKnown, ...(discovered ?? [])]), [initialKnown, discovered])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(() => {
      void loadEpisodeAvailability(animeId, signal, { refresh: attempt > 0, waitForRefresh: true }).then(episodes => {
        if (signal.aborted) return
        setDiscovered(episodes)
        if (malId) refreshAvailability(animeId, malId)
      }).catch(() => {
        if (!signal.aborted) setFailed(true)
      }).finally(() => {
        if (!signal.aborted) setPending(false)
      })
    }, 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [animeId, malId, attempt])

  function retry() {
    setFailed(false)
    setPending(true)
    setAttempt(value => value + 1)
  }

  if (!list.length) return <div className="catalog-state" role={failed ? 'alert' : 'status'}>
    {pending ? 'Checking available episodes…' : failed ? <>Episodes could not be checked. <button type="button" className="catalog-button catalog-detail-control" onClick={retry}>Retry</button></> : <>No episode numbers are listed yet. <button type="button" className="catalog-button catalog-detail-control" onClick={retry}>Check sources</button> <Link href="/settings#sources">Manage sources</Link></>}
  </div>
  const pageCount = Math.ceil(list.length / episodesPerPage)
  const lastPage = pageCount - 1
  const page = Math.min(savedPage, lastPage)
  const pageStart = page * episodesPerPage
  return <>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 2xl:grid-cols-6">
      {list.slice(pageStart, pageStart + episodesPerPage).map(episode => {
        const fallback = <EpisodeArtwork images={[officialArtwork[episode], artwork]} />
        return <Link className="group block w-full max-w-[22rem] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--panel)] transition-colors hover:border-[var(--accent)]" href={`/watch/${animeId}/${episode}`} key={episode} prefetch={false}
          onNavigate={() => {
            preloadWatch(animeId, episode)
          }}>
          <div className="relative isolate aspect-video overflow-hidden bg-linear-to-br from-neutral-800 to-neutral-950">
            {previews ? <Suspense fallback={fallback}><LiveEpisodePreview episode={episode} previews={previews} official={officialArtwork[episode]} artwork={artwork} /></Suspense>
              : <EpisodePreview episode={episode} preview={cachedPreviews?.[episode]} official={officialArtwork[episode]} artwork={artwork} direct />}
            {known.has(episode) ? <span className="pointer-events-none absolute inset-0 z-20 grid place-items-center" aria-hidden="true">
              <span className="grid size-9 place-items-center rounded-full bg-black/65 text-white ring-1 ring-white/40 transition-colors group-hover:bg-[var(--accent)] group-hover:text-[var(--accent-foreground)] sm:size-11"><Play size={17} fill="currentColor" /></span>
            </span> : <span className="absolute bottom-2 left-2 z-20 rounded bg-black/75 px-2 py-1 text-xs text-white">Source unconfirmed</span>}
          </div>
          <span className="block px-3 py-2 text-sm font-semibold">Episode {episode}</span>
        </Link>
      })}
    </div>
    {pending && <p className="catalog-state" role="status" aria-busy="true">Checking for more available episodes…</p>}
    {failed && <p className="catalog-state" role="alert">Episode availability could not be refreshed. <button type="button" className="catalog-button catalog-detail-control" onClick={retry}>Retry</button></p>}
    {pageCount > 1 && <CatalogPager label="Episode pages" pageLabel="Episode range" page={page} firstPage={0} lastPage={lastPage} onChange={setPage}
      options={Array.from({ length: pageCount }, (_, index) => {
        const start = index * episodesPerPage
        return { value: index, label: `Episodes ${list[start]}–${list[Math.min(start + episodesPerPage, list.length) - 1]}` }
      })} />}
  </>
}

export function AnimeDetails({ anime, episodeGrid, previews, officialArtwork }: {
  anime: AnimeDetail
  episodeGrid: Promise<EpisodeGridData>
  previews?: Promise<EpisodePreviews>
  officialArtwork: Record<number, string>
}) {
  const summary=[anime.format,anime.status?.replaceAll('_',' '),anime.episodes?`${anime.episodes} episodes`:undefined,yearOf(anime)].filter(Boolean)
  const alternateTitles = [...new Set([anime.native, anime.romaji, anime.english])].filter(title => title && title !== titleOf(anime))
  const synopsis = anime.description || 'No synopsis is available for this title yet.'
  return <>{anime.banner && <div className="catalog-detail__banner"><Image src={anime.banner} alt="" fill sizes="100vw" /></div>}<section className="catalog-detail"><div className="catalog-detail__poster max-h-[420px] w-full max-w-[280px] self-start">{anime.cover&&<Image src={anime.cover} alt="" fill sizes="(max-width: 380px) 80px, (max-width: 767px) 92px, 280px" preload/>}</div><div className="catalog-detail__copy"><div className="catalog-detail__intro"><h1>{titleOf(anime)}</h1>{alternateTitles.length > 0 && <p className="catalog-alternate-titles">{alternateTitles.join(' · ')}</p>}<div className="catalog-meta">{anime.score!=null&&<span><Star size={14} fill="currentColor"/> {scoreOf(anime)} / 10</span>}{summary.map((s,i)=><span key={i}>{s}</span>)}</div><div className="catalog-tags">{anime.genres.map(g=><span className="catalog-tag" key={g}>{g}</span>)}</div>
    <div className="catalog-library-tools"><LibraryQuickActions anime={anime} className="catalog-library-tools__quick" showFavorite /></div></div><div className="catalog-detail__body">
      <p className="catalog-detail__description catalog-detail__description--desktop">{synopsis}</p>
      <details className="catalog-detail__synopsis"><summary>Synopsis</summary><p className="catalog-detail__description">{synopsis}</p></details>
      <div className="catalog-meta">{anime.startDate&&<span>First aired {anime.startDate}</span>}{Boolean(anime.studios?.length)&&<span>Studio {anime.studios?.join(', ')}</span>}</div></div>
    </div></section>
    <section className="catalog-section"><div className="catalog-section__head"><h2>Watch episodes</h2></div><Suspense fallback={episodeLoading}><EpisodeLinks animeId={anime.id} malId={anime.malId} episodeGrid={episodeGrid} previews={previews} officialArtwork={officialArtwork} artwork={anime.banner || anime.cover} /></Suspense><PublisherLinks links={anime.publisherLinks} /></section>
    {anime.characters.length>0&&<section className="catalog-section"><div className="catalog-section__head"><h2>Characters</h2></div><div className="catalog-cast">{anime.characters.map(c=><div className="catalog-cast__item" key={c.id}>{c.image&&<Image src={c.image} alt="" width={74} height={74}/>}<strong>{c.name}</strong>{c.role&&<div className="catalog-notice">{c.role}</div>}</div>)}</div></section>}</>
}
