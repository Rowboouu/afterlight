'use client'

import { Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Item, SearchFilters } from '@/lib/contracts'
import { Dropdown } from '@/components/ui/dropdown'
import { replaceAppHistoryUrl, useAppHistoryQuery, useNavigationEntryState } from '@/components/navigation-restoration'
import { Poster } from './catalog'

const genres = ['Action','Adventure','Comedy','Drama','Fantasy','Horror','Mahou Shoujo','Mecha','Music','Mystery','Psychological','Romance','Sci-Fi','Slice of Life','Sports','Supernatural','Thriller','Ecchi']
const seasons = ['WINTER','SPRING','SUMMER','FALL']
const formats = ['TV','TV_SHORT','MOVIE','SPECIAL','OVA','ONA','MUSIC']
const statuses = ['RELEASING','FINISHED','NOT_YET_RELEASED','CANCELLED','HIATUS']

function readFilters(query: string): SearchFilters {
  const params = new URLSearchParams(query)
  const year = Number(params.get('year'))
  const page = Number(params.get('page'))
  const sort = params.get('sort')
  return {
    q: params.get('q')?.slice(0, 120) || undefined,
    genre: genres.includes(params.get('genre') || '') ? params.get('genre')! : undefined,
    year: Number.isInteger(year) && year >= 1900 && year <= new Date().getFullYear() ? year : undefined,
    season: seasons.includes(params.get('season') || '') ? params.get('season')! : undefined,
    format: formats.includes(params.get('format') || '') ? params.get('format')! : undefined,
    status: statuses.includes(params.get('status') || '') ? params.get('status')! : undefined,
    sort: sort === 'rating' || sort === 'release' ? sort : 'popularity',
    page: Number.isInteger(page) && page > 0 && page <= 500 ? page : 1,
  }
}

function writeFilters(filters: SearchFilters) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '' && !(key === 'page' && value === 1) && !(key === 'sort' && value === 'popularity')) params.set(key, String(value))
  }
  const query = params.toString()
  replaceAppHistoryUrl(`${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`)
}

function label(value: string) {
  if (['TV', 'OVA', 'ONA'].includes(value)) return value
  if (value === 'TV_SHORT') return 'TV short'
  return value.replaceAll('_', ' ').toLowerCase().replace(/^\w/, letter => letter.toUpperCase())
}

type SearchResult = { items: Item[]; hasNext: boolean }

export function Discover() {
  const query = useAppHistoryQuery()
  const [filtersOpen, setFiltersOpen] = useNavigationEntryState('discover-filters-open', false)
  const filters = useMemo(() => readFilters(query), [query])
  const [result, setResult] = useState<{ query: string; attempt: number; data?: SearchResult }>()
  const [attempt, retry] = useState(0)
  const current = result?.query === query && result.attempt === attempt ? result : undefined
  const loading = !current
  const error = current && !current.data ? 'Search is temporarily unavailable.' : ''
  const items = current?.data?.items ?? []
  const hasNext = current?.data?.hasNext ?? false
  const yearOptions = useMemo(() => Array.from({ length: new Date().getFullYear() - 1899 }, (_, i) => new Date().getFullYear() - i), [])

  const update = (key: keyof SearchFilters, value: string) => writeFilters({ ...filters, [key]: value ? key === 'year' ? Number(value) : value : undefined, page: 1 })

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams()
        for (const [key, value] of Object.entries(filters)) if (value !== undefined) params.set(key, String(value))
        const response = await fetch(`/api/catalog/search?${params}`, { signal })
        if (!response.ok) throw new Error()
        const data = await response.json() as SearchResult
        if (!signal.aborted) setResult({ query, attempt, data })
      } catch {
        if (!signal.aborted) setResult({ query, attempt })
      }
    }, filters.q ? 300 : 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [query, filters, attempt])

  const filterOptions = [
    { key: 'genre' as const, label: 'Genre', value: filters.genre ?? '', options: [{ value: '', label: 'Every genre' }, ...genres.map(value => ({ value, label: value }))] },
    { key: 'year' as const, label: 'Year', value: String(filters.year ?? ''), options: [{ value: '', label: 'Any year' }, ...yearOptions.map(value => ({ value: String(value), label: String(value) }))] },
    { key: 'season' as const, label: 'Season', value: filters.season ?? '', options: [{ value: '', label: 'Any season' }, ...seasons.map(value => ({ value, label: label(value) }))] },
    { key: 'format' as const, label: 'Format', value: filters.format ?? '', options: [{ value: '', label: 'Any format' }, ...formats.map(value => ({ value, label: label(value) }))] },
    { key: 'status' as const, label: 'Status', value: filters.status ?? '', options: [{ value: '', label: 'Any status' }, ...statuses.map(value => ({ value, label: label(value) }))] },
  ]

  const page = filters.page ?? 1
  const hasFilters = Boolean(filters.q || filters.genre || filters.year || filters.season || filters.format || filters.status)
  const activeFilterCount = [filters.genre, filters.year, filters.season, filters.format, filters.status].filter(Boolean).length
  return <div className="discover">
    <header className="catalog-heading discover__heading">
      <h1>Discover anime</h1>
    </header>

    <section className={`discover__controls${filtersOpen ? ' discover__controls--open' : ''}`} aria-label="Search and filter anime">
      <label className="catalog-search discover__search">
        <Search size={19} aria-hidden="true" />
        <input type="search" aria-label="Search anime" placeholder="Search anime titles" maxLength={120} value={filters.q || ''} onChange={event => update('q', event.target.value)} />
      </label>
      <button type="button" className="discover__filter-toggle" aria-expanded={filtersOpen} aria-controls="discover-filter-options" onClick={() => setFiltersOpen(value => !value)}>
        Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
      </button>
      <div id="discover-filter-options" className="catalog-filters discover__filters" aria-label="Catalog filters">
        {filterOptions.map(filter => <Dropdown key={filter.key} label={filter.label} value={filter.value} options={filter.options} onChange={value => update(filter.key, String(value))} className="catalog-button discover__select" />)}
        <Dropdown label="Sort results" value={filters.sort || 'popularity'} options={[{ value: 'popularity', label: 'Most popular' }, { value: 'rating', label: 'Top rated' }, { value: 'release', label: 'Newest' }]} onChange={value => update('sort', String(value))} className="catalog-button discover__select discover__sort" />
      </div>
    </section>

    <section aria-label="Anime results" aria-busy={loading}>
      <div className="discover__results-heading"><h2>{filters.q ? `Results for “${filters.q}”` : 'Browse titles'}</h2>{!loading && !error && items.length > 0 && <span>{items.length} {items.length === 1 ? 'title' : 'titles'} on this page</span>}</div>
      {loading ? <div className="catalog-grid discover__grid" role="status" aria-label="Loading anime results">{Array.from({ length: 12 }, (_, i) => <div className="catalog-skeleton" key={i} />)}</div>
        : error ? <div className="catalog-state" role="alert">{error} <button type="button" className="catalog-button catalog-button--small" onClick={() => retry(value => value + 1)}>Retry</button></div>
        : !items.length ? <div className="catalog-state discover__empty"><h3>No titles found</h3><p>Try a different title or broaden your filters.</p>{hasFilters && <button type="button" className="catalog-button catalog-button--small" onClick={() => writeFilters({ sort: filters.sort, page: 1 })}>Clear filters</button>}</div>
        : <div className="catalog-grid discover__grid">{items.map(item => <Poster key={item.id} item={item} />)}</div>}
    </section>

    {!loading && !error && (items.length > 0 || page > 1 || hasNext) && <nav className="catalog-pagination discover__pagination" aria-label="Anime result pages">
      <button type="button" className="catalog-button" disabled={page <= 1} onClick={() => writeFilters({ ...filters, page: page - 1 })}>Previous</button>
      <span aria-current="page">Page {page}</span>
      <button type="button" className="catalog-button" disabled={!hasNext || page >= 500} onClick={() => writeFilters({ ...filters, page: page + 1 })}>Next</button>
    </nav>}
  </div>
}
