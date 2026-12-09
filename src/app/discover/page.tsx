import { Discover } from '@/components/catalog/discover'
import type { SearchFilters } from '@/lib/contracts'
import { EpisodeAvailabilityProvider } from '@/components/catalog/episode-availability'
import '@/components/catalog/catalog.css'
import '@/components/catalog/discover.css'

export const dynamic = 'force-dynamic'

export default async function DiscoverPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams
  const q = typeof query.q === 'string' ? query.q.trim().slice(0, 120) : undefined
  const sort = query.sort === 'rating' || query.sort === 'release' ? query.sort : 'popularity'
  const status = query.status === 'RELEASING' || query.status === 'NOT_YET_RELEASED' ? query.status : undefined
  const filters: SearchFilters = { page: 1, q, sort, status }
  return <EpisodeAvailabilityProvider><main className="catalog-page catalog-page--wide"><Discover key={`${sort}-${status ?? ''}-${q ?? ''}`} initialFilters={filters} /></main></EpisodeAvailabilityProvider>
}
