import type { AnimeDetail } from "@/lib/contracts"

export function PublisherLinks({ links }: { links: AnimeDetail["publisherLinks"] }) {
  if (!links?.length) return null
  return <section className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3" aria-label="Official streaming sites">
    <p className="mb-2 text-sm font-semibold">Watch on publisher sites</p>
    <div className="flex flex-wrap gap-2">
      {links.map(({ name, url }) => <a key={name} href={url} target="_blank" rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center rounded-md border border-[var(--border)] px-3 py-1.5 text-sm hover:border-[var(--accent)] hover:text-[var(--accent)]">{name}</a>)}
    </div>
  </section>
}
