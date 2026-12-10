import { Library } from '@/components/catalog/library'
import '@/components/catalog/catalog.css'

export const dynamic = 'force-dynamic'

export default function LibraryPage() {
  return <main className="catalog-page catalog-page--wide"><Library /></main>
}
