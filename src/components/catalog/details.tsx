'use client'

import Image from 'next/image'
import Link from 'next/link'
import { Suspense, use, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Heart, Play, Star, type LucideIcon } from 'lucide-react'
import type { AnimeDetail, EpisodePreview as EpisodePreviewData, LibraryEntry, LibraryStatus } from '@/lib/contracts'
import { preloadWatch, rememberWatchEpisodes } from '@/lib/watch-episodes'
import { libraryStatusOptions } from '@/lib/library-statuses'
import { Dropdown } from '@/components/ui/dropdown'
import { scoreOf, titleOf, yearOf } from './catalog'

const statuses = [{ value: '' as const, label: 'Set library status' }, ...libraryStatusOptions]
const episodeLoading = <p className="catalog-state" role="status">Loading episodes…</p>

type EpisodePreviews = Record<number, EpisodePreviewData>
type EpisodeGridData = { list: number[] | null; cachedPreviews?: EpisodePreviews }
const episodesPerPage = 24

function EpisodePageButton({ icon: Icon, label, disabled, onClick }: {
  icon: LucideIcon
  label: string
  disabled: boolean
  onClick: () => void
}) {
  return <button className="catalog-button catalog-button--small catalog-episode-arrow" type="button"
    aria-label={label} title={label} disabled={disabled} onClick={onClick}>
    <Icon size={16} aria-hidden="true" />
  </button>
}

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

function EpisodeLinks({ animeId, episodeGrid, previews, officialArtwork, artwork }: {
  animeId: number
  episodeGrid: Promise<EpisodeGridData>
  previews?: Promise<EpisodePreviews>
  officialArtwork: Record<number, string>
  artwork?: string
}) {
  const { list: initial, cachedPreviews } = use(episodeGrid)
  const [retried, setRetried] = useState<number[] | null | undefined>()
  const [pending, setPending] = useState(false)
  const [page, setPage] = useState(0)
  const list = retried === undefined ? initial : retried

  async function retry() {
    setPending(true)
    try {
      const response = await fetch(`/api/store/episodes?animeId=${animeId}`)
      if (!response.ok) throw new Error('Episodes unavailable')
      const data = await response.json()
      setRetried(data.episodes)
      setPage(0)
    } catch { setRetried(null) }
    finally { setPending(false) }
  }

  if (pending) return episodeLoading
  if (!list) return <div className="catalog-state" role="alert">Episodes could not be loaded. <button type="button" className="catalog-button catalog-detail-control" onClick={retry}>Retry</button></div>
  if (!list.length) return <div className="catalog-state">No playable episodes found. <Link href="/settings#sources">Add a source in Settings</Link>.</div>
  const pageCount = Math.ceil(list.length / episodesPerPage)
  const lastPage = pageCount - 1
  const pageStart = page * episodesPerPage
  return <>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 2xl:grid-cols-6">
      {list.slice(pageStart, pageStart + episodesPerPage).map(episode => {
        const fallback = <EpisodeArtwork images={[officialArtwork[episode], artwork]} />
        return <Link className="group block w-full max-w-[22rem] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--panel)] transition-colors hover:border-[var(--accent)]" href={`/watch/${animeId}/${episode}`} key={episode} prefetch={false}
          onNavigate={() => {
            rememberWatchEpisodes(animeId, list)
            preloadWatch(animeId, episode)
          }}>
          <div className="relative isolate aspect-video overflow-hidden bg-linear-to-br from-neutral-800 to-neutral-950">
            {previews ? <Suspense fallback={fallback}><LiveEpisodePreview episode={episode} previews={previews} official={officialArtwork[episode]} artwork={artwork} /></Suspense>
              : <EpisodePreview episode={episode} preview={cachedPreviews?.[episode]} official={officialArtwork[episode]} artwork={artwork} direct />}
            <span className="pointer-events-none absolute inset-0 z-20 grid place-items-center" aria-hidden="true">
              <span className="grid size-9 place-items-center rounded-full bg-black/65 text-white ring-1 ring-white/40 transition-colors group-hover:bg-[var(--accent)] group-hover:text-[var(--accent-foreground)] sm:size-11"><Play size={17} fill="currentColor" /></span>
            </span>
          </div>
          <span className="block px-3 py-2 text-sm font-semibold">Episode {episode}</span>
        </Link>
      })}
    </div>
    {pageCount > 1 && <nav aria-label="Episode pages" className="catalog-episode-pagination mx-auto mt-4 flex w-fit max-w-full items-stretch gap-px">
      <EpisodePageButton icon={ChevronsLeft} label="First episode range" disabled={page === 0} onClick={() => setPage(0)} />
      <EpisodePageButton icon={ChevronLeft} label="Previous episode range" disabled={page === 0} onClick={() => setPage(current => Math.max(0, current - 1))} />
      <Dropdown label="Episode range" value={page} onChange={setPage} className="catalog-button catalog-button--small catalog-episode-range"
        options={Array.from({ length: pageCount }, (_, index) => {
          const start = index * episodesPerPage
          return { value: index, label: `Episodes ${list[start]}–${list[Math.min(start + episodesPerPage, list.length) - 1]}` }
        })} />
      <EpisodePageButton icon={ChevronRight} label="Next episode range" disabled={page === lastPage} onClick={() => setPage(current => Math.min(lastPage, current + 1))} />
      <EpisodePageButton icon={ChevronsRight} label="Last episode range" disabled={page === lastPage} onClick={() => setPage(lastPage)} />
    </nav>}
  </>
}

export function AnimeDetails({ anime, episodeGrid, previews, officialArtwork }: {
  anime: AnimeDetail
  episodeGrid: Promise<EpisodeGridData>
  previews?: Promise<EpisodePreviews>
  officialArtwork: Record<number, string>
}) {
  const [entry,setEntry] = useState<LibraryEntry | null>(null); const [notice,setNotice] = useState(''); const [busy,setBusy] = useState(false)
  useEffect(()=>{ let live=true;
    fetch('/api/store/library').then(r=>r.ok?r.json():{entries:[]}).catch(()=>({entries:[]})).then(lib=>{if(live)setEntry(lib.entries?.find((e:LibraryEntry)=>e.anime.id===anime.id)||null)});return()=>{live=false} },[anime.id])
  async function save(values: {status?: LibraryStatus|null;favorite?:boolean}) { setBusy(true);setNotice('');try{const res=await fetch('/api/store/library',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({anime,...values})});if(!res.ok)throw new Error('Could not update your library.');const fresh=await fetch('/api/store/library').then(r=>r.json());setEntry(fresh.entries?.find((e:LibraryEntry)=>e.anime.id===anime.id)||null);setNotice('Library updated.')}catch(e){setNotice(e instanceof Error?e.message:'Could not update your library.')}finally{setBusy(false)} }
  const summary=[anime.format,anime.status?.replaceAll('_',' '),anime.episodes?`${anime.episodes} episodes`:undefined,yearOf(anime)].filter(Boolean)
  const alternateTitles = [...new Set([anime.native, anime.romaji, anime.english])].filter(title => title && title !== titleOf(anime))
  return <>{anime.banner && <div className="catalog-detail__banner"><Image src={anime.banner} alt="" fill sizes="100vw" /></div>}<section className="catalog-detail"><div className="catalog-detail__poster max-h-[420px] w-full max-w-[280px] self-start">{anime.cover&&<Image src={anime.cover} alt="" fill sizes="(max-width:700px) 120px,280px" preload/>}</div><div className="catalog-detail__copy"><h1>{titleOf(anime)}</h1>{alternateTitles.length > 0 && <p className="catalog-alternate-titles">{alternateTitles.join(' · ')}</p>}<div className="catalog-meta">{anime.score!=null&&<span><Star size={14} fill="currentColor"/> {scoreOf(anime)} / 10</span>}{summary.map((s,i)=><span key={i}>{s}</span>)}</div><div className="catalog-tags">{anime.genres.map(g=><span className="catalog-tag" key={g}>{g}</span>)}</div><p className="catalog-detail__description">{anime.description || 'No synopsis is available for this title yet.'}</p><div className="catalog-meta">{anime.startDate&&<span>First aired {anime.startDate}</span>}{Boolean(anime.studios?.length)&&<span>Studio {anime.studios?.join(', ')}</span>}</div>
    <div className="catalog-library-tools">
      <Dropdown label="Library status" value={entry?.status ?? ''} options={statuses} disabled={busy} className="catalog-button catalog-detail-control" onChange={status => void save({ status: status || null })} />
      <button className="catalog-button catalog-detail-control" disabled={busy} aria-pressed={entry?.favorite||false} onClick={()=>void save({favorite:!entry?.favorite})}><Heart size={16} fill={entry?.favorite?'currentColor':'none'}/>{entry?.favorite?'Favorited':'Add to favorites'}</button>
    </div>{notice&&<p role="status" className="catalog-notice">{notice}</p>}
    </div></section>
    <section className="catalog-section"><div className="catalog-section__head"><h2>Watch episodes</h2></div><Suspense fallback={episodeLoading}><EpisodeLinks animeId={anime.id} episodeGrid={episodeGrid} previews={previews} officialArtwork={officialArtwork} artwork={anime.banner || anime.cover} /></Suspense></section>
    {anime.characters.length>0&&<section className="catalog-section"><div className="catalog-section__head"><h2>Characters</h2></div><div className="catalog-cast">{anime.characters.map(c=><div className="catalog-cast__item" key={c.id}>{c.image&&<Image src={c.image} alt="" width={74} height={74}/>}<strong>{c.name}</strong>{c.role&&<div className="catalog-notice">{c.role}</div>}</div>)}</div></section>}</>
}
