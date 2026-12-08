'use client'

import Image from 'next/image'
import Link from 'next/link'
import { Suspense, use, useEffect, useState } from 'react'
import { Heart, Play, Star } from 'lucide-react'
import type { AnimeDetail, LibraryEntry, LibraryStatus } from '@/lib/contracts'
import { scoreOf, titleOf, yearOf } from './catalog'

const statuses: { value: LibraryStatus | ''; label: string }[] = [{value:'',label:'Set library status'}, {value:'watching',label:'Watching'}, {value:'planned',label:'Plan to watch'}, {value:'completed',label:'Completed'}, {value:'on-hold',label:'On hold'}, {value:'dropped',label:'Dropped'}]
const episodeLoading = <p className="catalog-state" role="status">Loading episodes…</p>

function EpisodeLinks({ animeId, episodes }: { animeId: number; episodes: Promise<number[] | null> }) {
  const initial = use(episodes)
  const [retried, setRetried] = useState<number[] | null | undefined>()
  const [pending, setPending] = useState(false)
  const list = retried === undefined ? initial : retried

  async function retry() {
    setPending(true)
    try {
      const response = await fetch(`/api/store/episodes?animeId=${animeId}`)
      if (!response.ok) throw new Error('Episodes unavailable')
      const data = await response.json()
      setRetried(data.episodes)
    } catch { setRetried(null) }
    finally { setPending(false) }
  }

  if (pending) return episodeLoading
  if (!list) return <div className="catalog-state" role="alert">Episodes could not be loaded. <button type="button" className="catalog-button" onClick={retry}>Retry</button></div>
  if (!list.length) return <div className="catalog-state">No playable episodes found. <Link href="/settings#sources">Add a source in Settings</Link>.</div>
  return <div className="catalog-actions">{list.map(episode => <Link className="catalog-button catalog-button--primary" href={`/watch/${animeId}/${episode}`} key={episode} prefetch={false}><Play size={14} fill="currentColor" />Episode {episode}</Link>)}</div>
}

export function AnimeDetails({ anime, episodes }: { anime: AnimeDetail; episodes: Promise<number[] | null> }) {
  const [entry,setEntry] = useState<LibraryEntry | null>(null); const [notice,setNotice] = useState(''); const [busy,setBusy] = useState(false)
  useEffect(()=>{ let live=true;
    fetch('/api/store/library').then(r=>r.ok?r.json():{entries:[]}).catch(()=>({entries:[]})).then(lib=>{if(live)setEntry(lib.entries?.find((e:LibraryEntry)=>e.anime.id===anime.id)||null)});return()=>{live=false} },[anime.id])
  async function save(values: {status?: LibraryStatus|null;favorite?:boolean}) { setBusy(true);setNotice('');try{const res=await fetch('/api/store/library',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({anime,...values})});if(!res.ok)throw new Error('Could not update your library.');const fresh=await fetch('/api/store/library').then(r=>r.json());setEntry(fresh.entries?.find((e:LibraryEntry)=>e.anime.id===anime.id)||null);setNotice('Library updated.')}catch(e){setNotice(e instanceof Error?e.message:'Could not update your library.')}finally{setBusy(false)} }
  const summary=[anime.format,anime.status?.replaceAll('_',' '),anime.episodes?`${anime.episodes} episodes`:undefined,yearOf(anime)].filter(Boolean)
  const alternateTitles = [...new Set([anime.native, anime.romaji, anime.english])].filter(title => title && title !== titleOf(anime))
  return <>{anime.banner && <div className="catalog-detail__banner"><Image src={anime.banner} alt="" fill sizes="100vw" /></div>}<section className="catalog-detail"><div className="catalog-detail__poster max-h-[420px] w-full max-w-[280px] self-start">{anime.cover&&<Image src={anime.cover} alt="" fill sizes="(max-width:700px) 120px,280px" preload/>}</div><div className="catalog-detail__copy"><h1>{titleOf(anime)}</h1>{alternateTitles.length > 0 && <p className="catalog-alternate-titles">{alternateTitles.join(' · ')}</p>}<div className="catalog-meta">{anime.score!=null&&<span><Star size={14} fill="currentColor"/> {scoreOf(anime)} / 10</span>}{summary.map((s,i)=><span key={i}>{s}</span>)}</div><div className="catalog-tags">{anime.genres.map(g=><span className="catalog-tag" key={g}>{g}</span>)}</div><p className="catalog-detail__description">{anime.description || 'No synopsis is available for this title yet.'}</p><div className="catalog-meta">{anime.startDate&&<span>First aired {anime.startDate}</span>}{Boolean(anime.studios?.length)&&<span>Studio {anime.studios?.join(', ')}</span>}</div>
    <div className="catalog-library-tools"><select className="catalog-tab" aria-label="Library status" disabled={busy} value={entry?.status||''} onChange={e=>void save({status:(e.target.value||null) as LibraryStatus|null})}>{statuses.map(s=><option key={s.value} value={s.value}>{s.label}</option>)}</select><button className="catalog-button" disabled={busy} aria-pressed={entry?.favorite||false} onClick={()=>void save({favorite:!entry?.favorite})}><Heart size={16} fill={entry?.favorite?'currentColor':'none'}/>{entry?.favorite?'Favorited':'Add to favorites'}</button></div>{notice&&<p role="status" className="catalog-notice">{notice}</p>}
    </div></section>
    <section className="catalog-section"><div className="catalog-section__head"><div><h2>Watch episodes</h2><p>Anime ID {anime.id}</p></div></div><Suspense fallback={episodeLoading}><EpisodeLinks animeId={anime.id} episodes={episodes} /></Suspense></section>
    {anime.characters.length>0&&<section className="catalog-section"><div className="catalog-section__head"><h2>Characters</h2></div><div className="catalog-cast">{anime.characters.map(c=><div className="catalog-cast__item" key={c.id}>{c.image&&<Image src={c.image} alt="" width={74} height={74}/>}<strong>{c.name}</strong>{c.role&&<div className="catalog-notice">{c.role}</div>}</div>)}</div></section>}</>
}
