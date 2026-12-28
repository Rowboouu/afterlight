'use client'

import { Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { CatalogSearchResult, SearchFilters } from '@/lib/contracts'
import { Dropdown } from '@/components/ui/dropdown'
import { replaceAppHistoryUrl, useAppHistoryQuery, useNavigationEntryState } from '@/components/navigation-restoration'
import { AiredEpisodePoster, Poster } from './catalog'
import { CatalogPager } from './catalog-pager'

const genres = ['Action','Adventure','Comedy','Drama','Fantasy','Horror','Mahou Shoujo','Mecha','Music','Mystery','Psychological','Romance','Sci-Fi','Slice of Life','Sports','Supernatural','Thriller','Ecchi']
const seasons = ['WINTER','SPRING','SUMMER','FALL']
const formats = ['TV','TV_SHORT','MOVIE','SPECIAL','OVA','ONA','MUSIC']
const statuses = ['RELEASING','FINISHED','NOT_YET_RELEASED','CANCELLED','HIATUS']

const weeklyLabel = 'New episodes this week'

function defaultSort(airing: SearchFilters['airing']) {
  return airing === 'week' ? 'airing' : 'popularity'
}

function sortAfterAiringChange(filters: SearchFilters, airing: SearchFilters['airing']) {
  return filters.sort === defaultSort(filters.airing) ? defaultSort(airing) : filters.sort
}

function readFilters(query: string): SearchFilters {
  const params = new URLSearchParams(query)
  const year = Number(params.get('year'))
  const page = Number(params.get('page'))
  const sort = params.get('sort')
  const airing = params.get('airing') === 'week' ? 'week' : undefined
  return {
    q: params.get('q')?.slice(0, 120) || undefined,
    genre: genres.includes(params.get('genre') || '') ? params.get('genre')! : undefined,
    year: Number.isInteger(year) && year >= 1900 && year <= new Date().getFullYear() ? year : undefined,
    season: seasons.includes(params.get('season') || '') ? params.get('season')! : undefined,
    format: formats.includes(params.get('format') || '') ? params.get('format')! : undefined,
    status: statuses.includes(params.get('status') || '') ? params.get('status')! : undefined,
    airing,
    sort: sort === 'popularity' || sort === 'rating' || sort === 'release' ? sort : defaultSort(airing),
    page: Number.isInteger(page) && page > 0 && page <= 500 ? page : 1,
  }
}

function writeFilters(filters: SearchFilters) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '' && !(key === 'page' && value === 1) && !(key === 'sort' && value === defaultSort(filters.airing))) params.set(key, String(value))
  }
  const query = params.toString()
  replaceAppHistoryUrl(`${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`)
}

function label(value: string) {
  if (['TV', 'OVA', 'ONA'].includes(value)) return value
  if (value === 'TV_SHORT') return 'TV short'
  return value.replaceAll('_', ' ').toLowerCase().replace(/^\w/, letter => letter.toUpperCase())
}

export function Discover() {
  const query = useAppHistoryQuery()
  const [filtersOpen, setFiltersOpen] = useNavigationEntryState('discover-filters-open', false)
  const filters = useMemo(() => readFilters(query), [query])
  const [result, setResult] = useState<{ query: string; attempt: number; filterKey: string; lastPage?: number; data?: CatalogSearchResult }>()
  const [attempt, retry] = useState(0)
  const filterKey = JSON.stringify({ ...filters, page: undefined })
  const current = result?.query === query && result.attempt === attempt ? result : undefined
  const loading = !current
  const error = current && !current.data ? 'Search is temporarily unavailable.' : ''
  const items = current?.data?.items ?? []
  const hasNext = current?.data?.hasNext ?? false
  const yearOptions = useMemo(() => Array.from({ length: new Date().getFullYear() - 1899 }, (_, i) => new Date().getFullYear() - i), [])
  const weekly = filters.airing === 'week'

  const update = (key: keyof SearchFilters, value: string) => writeFilters({ ...filters, [key]: value ? key === 'year' ? Number(value) : value : undefined, page: 1 })
  const updateAiring = (value: string) => {
    const airing = value === 'week' ? 'week' : undefined
    writeFilters({ ...filters, airing, sort: sortAfterAiringChange(filters, airing), page: 1 })
  }

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams()
        for (const [key, value] of Object.entries(filters)) if (value !== undefined) params.set(key, String(value))
        const response = await fetch(`/api/catalog/search?${params}`, { signal })
        if (!response.ok) throw new Error()
        const data = await response.json() as CatalogSearchResult
        if (!signal.aborted) {
          setResult(previous => {
            const remembered = previous?.filterKey === filterKey ? previous.lastPage : undefined
            const stillValid = remembered !== undefined && (!data.hasNext || data.page < remembered)
            const lastPage = data.lastPage === null && stillValid ? remembered : data.lastPage || undefined
            return { query, attempt, filterKey, lastPage, data }
          })
        }
      } catch {
        if (!signal.aborted) setResult({ query, attempt, filterKey })
      }
    }, filters.q ? 300 : 0)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [query, filters, attempt, filterKey])

  const filterOptions = [
    { key: 'genre' as const, label: 'Genre', value: filters.genre ?? '', options: [{ value: '', label: 'Every genre' }, ...genres.map(value => ({ value, label: value }))] },
    { key: 'year' as const, label: 'Year', value: String(filters.year ?? ''), options: [{ value: '', label: 'Any year' }, ...yearOptions.map(value => ({ value: String(value), label: String(value) }))] },
    { key: 'season' as const, label: 'Season', value: filters.season ?? '', options: [{ value: '', label: 'Any season' }, ...seasons.map(value => ({ value, label: label(value) }))] },
    { key: 'format' as const, label: 'Format', value: filters.format ?? '', options: [{ value: '', label: 'Any format' }, ...formats.map(value => ({ value, label: label(value) }))] },
    { key: 'status' as const, label: 'Status', value: filters.status ?? '', options: [{ value: '', label: 'Any status' }, ...statuses.map(value => ({ value, label: label(value) }))] },
  ]
  const sortOptions = [
    ...(weekly ? [{ value: 'airing', label: 'Recently aired' }] : []),
    { value: 'popularity', label: 'Most popular' },
    { value: 'rating', label: 'Top rated' },
    { value: 'release', label: weekly ? 'Newest series' : 'Newest' },
  ]

  const page = filters.page ?? 1
  const lastPage = current?.lastPage
  const pageOptions = Array.from({ length: lastPage ?? (hasNext ? page + 1 : page) }, (_, index) => {
    const value = index + 1
    return { value, label: lastPage === undefined ? `Page ${value}` : `Page ${value} of ${lastPage}` }
  })
  if (lastPage !== undefined && page > lastPage) pageOptions.push({ value: page, label: `Page ${page}` })
  const activeFilterCount = [filters.airing, filters.genre, filters.year, filters.season, filters.format, filters.status].filter(Boolean).length
  const hasFilters = Boolean(filters.q || activeFilterCount)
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
        <Dropdown label="Episode activity" value={filters.airing ?? ''} options={[{ value: '', label: 'Any time' }, { value: 'week', label: weeklyLabel }]} onChange={updateAiring} className={`catalog-button discover__select${weekly ? ' discover__select--active' : ''}`} />
        {filterOptions.map(filter => <Dropdown key={filter.key} label={filter.label} value={filter.value} options={filter.options} onChange={value => update(filter.key, String(value))} className="catalog-button discover__select" />)}
        <Dropdown label="Sort results" value={filters.sort ?? defaultSort(filters.airing)} options={sortOptions} onChange={value => update('sort', value)} className="catalog-button discover__select discover__sort" />
      </div>
    </section>

    <section aria-label="Anime results" aria-busy={loading}>
      <div className="discover__results-heading">
        <div>
          <h2>{filters.q ? `Results for “${filters.q}”` : weekly ? weeklyLabel : 'Browse titles'}</h2>
          {weekly && <p>Latest episode aired in the past 7 days for series with recorded AniKoto episodes or a known playback source.</p>}
        </div>
        {!loading && !error && items.length > 0 && <span>{items.length} {items.length === 1 ? 'title' : 'titles'} on this page</span>}
      </div>
      {loading ? <div className="catalog-grid discover__grid" role="status" aria-label="Loading anime results">{Array.from({ length: 12 }, (_, i) => <div className="discover__skeleton-card" key={i}>
        <div className="catalog-skeleton discover__skeleton-poster" />
        <div className="discover__skeleton-copy"><div className="catalog-skeleton discover__skeleton-title" /><div className="catalog-skeleton discover__skeleton-subtitle" /></div>
      </div>)}</div>
        : error ? <div className="catalog-state" role="alert">{error} <button type="button" className="catalog-button catalog-button--small" onClick={() => retry(value => value + 1)}>Retry</button></div>
        : !items.length ? <div className="catalog-state discover__empty"><h3>{weekly ? 'No matching episodes' : 'No titles found'}</h3><p>Try a different title or broaden your filters.</p>{hasFilters && <button type="button" className="catalog-button catalog-button--small" onClick={() => writeFilters({ sort: sortAfterAiringChange(filters, undefined), page: 1 })}>Clear filters</button>}</div>
        : <div className="catalog-grid discover__grid discover__grid--loaded">{items.map(item => item.airedEpisode ? <AiredEpisodePoster key={item.id} item={item} {...item.airedEpisode} /> : <Poster key={item.id} item={item} />)}</div>}
    </section>

    {!loading && !error && (items.length > 0 || page > 1 || hasNext) && <CatalogPager
      label="Anime result pages"
      pageLabel="Page"
      page={page}
      firstPage={1}
      lastPage={lastPage}
      hasNext={hasNext && (lastPage === undefined || page < lastPage)}
      options={pageOptions}
      onChange={nextPage => writeFilters({ ...filters, page: nextPage })}
      className="discover__pagination"
    />}
  </div>
}
