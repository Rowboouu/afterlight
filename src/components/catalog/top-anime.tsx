"use client"

import Image from "next/image"
import { AnimePreviewLink } from "./anime-preview-link"
import { useNavigationEntryState } from "@/components/navigation-restoration"
import { Clapperboard } from "lucide-react"
import type { RankingPeriod, TopAnimeEntry, TopAnimeRankings } from "@/lib/contracts"
import { EpisodeCountBadge, useAvailabilityCounts } from "@/components/catalog/episode-availability"

const periods: { id: RankingPeriod; label: string }[] = [
  { id: "today", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
]

function Poster({ entry, large = false }: { entry: TopAnimeEntry; large?: boolean }) {
  return <span data-preview-artwork className={`relative block shrink-0 overflow-hidden rounded-md bg-[var(--background)] ${large ? "h-[92px] w-[66px]" : "h-[54px] w-[40px]"}`}>
    {entry.poster ? <Image src={entry.poster} alt="" fill sizes={large ? "66px" : "40px"} className="object-cover" /> : <span className="grid h-full place-items-center text-[var(--muted)]" aria-hidden="true"><Clapperboard size={18} /></span>}
  </span>
}

function EntryMeta({ entry }: { entry: TopAnimeEntry }) {
  const counts = useAvailabilityCounts(entry.animeId, entry.malId, entry.counts)
  return <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-[var(--muted)]">
    <EpisodeCountBadge counts={counts} expected={entry.expected} />
    {entry.format && <span>{entry.format.replaceAll("_", " ")}</span>}
  </span>
}

export function TopAnime({ rankings }: { rankings?: TopAnimeRankings }) {
  const [period, setPeriod] = useNavigationEntryState<RankingPeriod>("top-anime-period", "today")
  const entries = rankings?.[period] ?? []
  const leader = entries[0]

  return <aside aria-labelledby="top-anime-title" className="rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4 shadow-[0_12px_34px_-28px_rgba(0,0,0,.8)]">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="top-anime-title" className="text-xl font-bold tracking-tight">Top Anime</h2>
      <div aria-label="Ranking period" role="group" className="flex rounded-lg border border-[var(--border)] bg-[var(--background)] p-0.5">
        {periods.map(item => <button key={item.id} type="button" aria-pressed={period === item.id} onClick={() => setPeriod(item.id)} className={`rounded-md px-2 py-1 text-[10px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] max-[760px]:min-h-11 max-[760px]:px-3 max-[760px]:text-xs ${period === item.id ? "bg-[var(--accent)] text-[var(--accent-foreground)]" : "text-[var(--muted)] hover:text-[var(--foreground)]"}`}>
          {item.label}
        </button>)}
      </div>
    </div>

    {!rankings ? <p className="mt-5 rounded-lg border border-dashed border-[var(--border)] px-3 py-5 text-center text-xs text-[var(--muted)]" role="status">Rankings are temporarily unavailable.</p> : !leader ? <p className="mt-5 rounded-lg border border-dashed border-[var(--border)] px-3 py-5 text-center text-xs text-[var(--muted)]">No rankings for this period yet.</p> : <>
      <AnimePreviewLink href={leader.href} prefetch={false} preview={{ title: leader.title, description: leader.description, year: leader.year, format: leader.format, genres: leader.genres, banner: leader.banner, cover: leader.poster }} className="group mt-4 flex min-w-0 gap-3 rounded-lg bg-[linear-gradient(110deg,color-mix(in_srgb,var(--accent)_12%,var(--panel)),var(--panel)_72%)] p-2.5 outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
        <span className="relative grid h-[92px] w-6 shrink-0 place-items-center self-center text-xl font-black tabular-nums text-[var(--accent)]" aria-label={`Rank ${leader.rank}`}>
          {leader.rank}
        </span>
        <Poster entry={leader} large />
        <span className="min-w-0 self-center">
          <span className="line-clamp-2 block text-base font-bold leading-snug text-[var(--foreground)] group-hover:text-[var(--accent)]">{leader.title}</span>
          <EntryMeta entry={leader} />
        </span>
      </AnimePreviewLink>
      {entries.length > 1 && <ol start={entries[1].rank} className="mt-2 divide-y divide-[var(--border)]">
        {entries.slice(1).map(entry => <li key={`${entry.rank}-${entry.slug}`}>
          <AnimePreviewLink href={entry.href} prefetch={false} preview={{ title: entry.title, description: entry.description, year: entry.year, format: entry.format, genres: entry.genres, banner: entry.banner, cover: entry.poster }} className="group flex min-w-0 items-center gap-2.5 rounded-md px-1.5 py-2 outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
            <span className="w-5 shrink-0 text-center text-xs font-bold tabular-nums text-[var(--muted)]">{entry.rank}</span>
            <Poster entry={entry} />
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)]">{entry.title}</span><EntryMeta entry={entry} /></span>
          </AnimePreviewLink>
        </li>)}
      </ol>}
    </>}
  </aside>
}

export function TopAnimeLoading() {
  return <aside aria-label="Top anime loading" aria-busy="true" className="motion-safe:animate-pulse rounded-xl border border-[var(--border)] bg-[var(--panel)] p-4">
    <div className="h-4 w-24 rounded bg-[var(--border)]" />
    <div className="mt-4 flex gap-3"><div className="h-[92px] w-[66px] rounded-md bg-[var(--border)]" /><div className="flex-1 space-y-3 py-2"><div className="h-3 w-3/4 rounded bg-[var(--border)]" /><div className="h-3 w-1/2 rounded bg-[var(--border)]" /></div></div>
    <span className="sr-only">Loading rankings</span>
  </aside>
}
