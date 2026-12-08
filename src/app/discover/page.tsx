import { Discover } from '@/components/catalog/discover'
import type { SearchFilters } from '@/lib/contracts'
import '@/components/catalog/catalog.css'

export const dynamic = 'force-dynamic'

export default async function DiscoverPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams
  const sort = query.sort === 'rating' || query.sort === 'release' ? query.sort : 'popularity'
  const status = query.status === 'RELEASING' || query.status === 'NOT_YET_RELEASED' ? query.status : undefined
  const filters: SearchFilters = { page: 1, sort, status }
  return <main className="catalog-page"><Discover key={`${sort}-${status ?? ''}`} initialFilters={filters} /></main>
}
