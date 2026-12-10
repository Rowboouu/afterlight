import { Discover } from '@/components/catalog/discover'
import { EpisodeAvailabilityProvider } from '@/components/catalog/episode-availability'
import '@/components/catalog/catalog.css'
import '@/components/catalog/discover.css'

export const dynamic = 'force-dynamic'

export default function DiscoverPage() {
  return <EpisodeAvailabilityProvider><main className="catalog-page catalog-page--wide"><Discover /></main></EpisodeAvailabilityProvider>
}
