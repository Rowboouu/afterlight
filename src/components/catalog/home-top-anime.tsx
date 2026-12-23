import type { AnikotoRankEntry, AnikotoRankings, Item, TopAnimeEntry } from "@/lib/contracts"
import { TopAnime } from "./top-anime"

function titleKey(title: string) {
  return title.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
}

function indexTitles(items: Item[]) {
  const titles = new Map<string, Item | null>()
  for (const item of items) {
    for (const name of [item.title, item.english, item.romaji, item.native]) {
      if (!name) continue
      const key = titleKey(name)
      if (!key) continue
      const existing = titles.get(key)
      if (existing === undefined) titles.set(key, item)
      else if (existing && existing.id !== item.id && !(item.malId && item.malId === existing.malId)) titles.set(key, null)
    }
  }
  return titles
}

export async function HomeTopAnime({ request, catalog }: {
  request: Promise<AnikotoRankings | undefined>
  catalog: Item[]
}) {
  const result = await request
  if (!result) return <TopAnime />

  const titles = indexTitles(catalog)
  function resolveEntry(entry: AnikotoRankEntry): TopAnimeEntry {
    const item = titles.get(titleKey(entry.title))
    return {
      ...entry,
      href: item ? `/anime/${item.id}` : `/discover?q=${encodeURIComponent(entry.title)}`,
      animeId: item?.id,
      malId: item?.malId,
      poster: item?.cover ?? entry.poster,
      expected: item?.episodes,
      format: item?.format ?? entry.format,
      description: item?.description,
      year: item?.year,
      genres: item?.genres,
      banner: item?.banner,
    }
  }

  return <TopAnime rankings={{
    today: result.today.map(resolveEntry),
    week: result.week.map(resolveEntry),
    month: result.month.map(resolveEntry),
  }} />
}
