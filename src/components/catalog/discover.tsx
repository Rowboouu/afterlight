'use client'

import { Search } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { Item, SearchFilters } from '@/lib/contracts'
import { Poster } from './catalog'

const genres = ['Action','Adventure','Comedy','Drama','Fantasy','Horror','Mahou Shoujo','Mecha','Music','Mystery','Psychological','Romance','Sci-Fi','Slice of Life','Sports','Supernatural','Thriller','Ecchi']
const seasons = ['WINTER','SPRING','SUMMER','FALL']
const formats = ['TV','TV_SHORT','MOVIE','SPECIAL','OVA','ONA','MUSIC']
const statuses = ['RELEASING','FINISHED','NOT_YET_RELEASED','CANCELLED','HIATUS']

export function Discover({ initialFilters }: { initialFilters: SearchFilters }) {
  const [filters, setFilters] = useState(initialFilters)
  const [items, setItems] = useState<Item[]>([]); const [hasNext, setHasNext] = useState(false); const [loading, setLoading] = useState(true); const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const update = (key: keyof SearchFilters, value: string) => setFilters(old => ({ ...old, [key]: value ? key === 'year' ? Number(value) : value : undefined, page: 1 }))
  const load = useCallback(async (filters: SearchFilters, signal: AbortSignal) => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(filters)) if (value !== undefined) params.set(key, String(value))
      const response = await fetch(`/api/catalog/search?${params}`, { signal })
      if (!response.ok) throw new Error()
      const results = await response.json()
      if (!signal.aborted) { setItems(results.items); setHasNext(results.hasNext) }
    } catch {
      if (!signal.aborted) setError('Search is temporarily unavailable.')
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => void load(filters, controller.signal), filters.q ? 300 : 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [filters, load, attempt])
  return <><header className="catalog-heading"><h1>Discover anime</h1></header><label className="catalog-search"><Search size={19}/><input aria-label="Search anime" placeholder="Search anime titles" maxLength={120} value={filters.q || ''} onChange={e => update('q', e.target.value)} /></label>
    <div className="catalog-filters" aria-label="Catalog filters"><select aria-label="Genre" value={filters.genre || ''} onChange={e => update('genre', e.target.value)}><option value="">Every genre</option>{genres.map(v => <option key={v}>{v}</option>)}</select><select aria-label="Year" value={filters.year || ''} onChange={e => update('year', e.target.value)}><option value="">Any year</option>{Array.from({ length: new Date().getFullYear() - 1899 }, (_,i) => new Date().getFullYear()-i).map(y => <option key={y}>{y}</option>)}</select><select aria-label="Season" value={filters.season || ''} onChange={e => update('season', e.target.value)}><option value="">Any season</option>{seasons.map(v => <option key={v} value={v}>{v[0]+v.slice(1).toLowerCase()}</option>)}</select><select aria-label="Format" value={filters.format || ''} onChange={e => update('format', e.target.value)}><option value="">Any format</option>{formats.map(v => <option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select><select aria-label="Status" value={filters.status || ''} onChange={e => update('status', e.target.value)}><option value="">Any status</option>{statuses.map(v => <option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select><select aria-label="Sort results" value={filters.sort || 'popularity'} onChange={e => update('sort', e.target.value)}><option value="popularity">Most popular</option><option value="rating">Top rated</option><option value="release">Newest</option></select></div>
    {loading ? <div className="catalog-grid" aria-label="Loading results">{Array.from({length:12},(_,i)=><div className="catalog-skeleton" key={i}/>)}</div> : error ? <div className="catalog-state" role="alert">{error} <button className="catalog-button catalog-button--small" onClick={()=>retry(value => value + 1)}>Retry</button></div> : !items.length ? <div className="catalog-state">No titles match those filters.</div> : <div className="catalog-grid">{items.map(item=><Poster key={item.id} item={item}/>)}</div>}
    {!loading && !error && (items.length > 0 || (filters.page ?? 1) > 1 || hasNext) && <div className="catalog-pagination"><button className="catalog-button" disabled={(filters.page || 1) <= 1} onClick={()=>setFilters(f=>({...f,page:Math.max(1,(f.page||1)-1)}))}>Previous</button><span aria-current="page">Page {filters.page || 1}</span><button className="catalog-button" disabled={!hasNext} onClick={()=>setFilters(f=>({...f,page:(f.page||1)+1}))}>Next</button></div>}
  </>
}
