import { Library } from '@/components/catalog/library'
import '@/components/catalog/catalog.css'

export const dynamic = 'force-dynamic'

export default async function LibraryPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams
  const initialTab = tab === 'history' || tab === 'favorites' ? tab : 'watchlist'
  return <main className="catalog-page catalog-page--wide"><Library key={initialTab} initialTab={initialTab} /></main>
}
