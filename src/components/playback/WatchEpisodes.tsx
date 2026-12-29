'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Search } from 'lucide-react';
import { Dropdown } from '@/components/ui/dropdown';

type EpisodeRange = { start: number; end: number; label: string };

export function WatchEpisodes({ episodes, knownEpisodes, episode, loading, pendingEpisode, onSelect }: {
  episodes: number[];
  knownEpisodes: ReadonlySet<number>;
  episode: number;
  loading: boolean;
  pendingEpisode?: number | null;
  onSelect: (episode: number) => void;
}) {
  const [search, setSearch] = useState('');
  const [missing, setMissing] = useState(false);
  const [browsingRange, setBrowsingRange] = useState<number>();
  const episodeList = useRef<HTMLDivElement>(null);
  const ranges = useMemo<EpisodeRange[]>(() => {
    const starts = [...new Set(episodes.map(number => Math.floor((number - 1) / 100) * 100 + 1))].sort((a, b) => a - b);
    const last = episodes.at(-1) ?? 0;
    return starts.map(start => {
      const end = Math.min(start + 99, last);
      return { start, end, label: `${String(start).padStart(3, '0')}–${String(end).padStart(3, '0')}` };
    });
  }, [episodes]);
  const selectedRange = browsingRange ?? ranges.find(range => episode >= range.start && episode <= range.end)?.start
    ?? ranges[0]?.start;
  const visibleEpisodes = episodes.filter(number => selectedRange === undefined
    || (number >= selectedRange && number < selectedRange + 100));
  const unconfirmed = visibleEpisodes.some(number => !knownEpisodes.has(number));

  useEffect(() => {
    const panel = episodeList.current;
    if (!panel || getComputedStyle(panel).overflowY !== 'auto') return;
    const active = panel.querySelector('[data-pending="true"]') ?? panel.querySelector('[aria-current="true"]');
    if (!active) { panel.scrollTop = 0; return; }
    const bounds = panel.getBoundingClientRect();
    const target = active.getBoundingClientRect();
    if (target.top < bounds.top || target.bottom > bounds.bottom) {
      panel.scrollTop += target.top - bounds.top - (panel.clientHeight - target.height) / 2;
    }
  }, [episode, episodes, loading, pendingEpisode, selectedRange]);

  function findEpisode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingEpisode != null) return;
    const number = Number(search);
    if (!search.trim()) return;
    const available = Number.isSafeInteger(number) && episodes.includes(number);
    setMissing(!available);
    if (available) {
      setBrowsingRange(ranges.find(range => number >= range.start && number <= range.end)?.start);
      onSelect(number);
    }
  }

  return <aside className="watch-episodes" aria-label="Episodes">
    <div className="watch-episode-tools">
      {selectedRange !== undefined && <Dropdown
        label="Episode range"
        value={selectedRange}
        options={ranges.map(range => ({ value: range.start, label: range.label }))}
        onChange={setBrowsingRange}
        className="watch-range-button"
      />}
      <form onSubmit={findEpisode} className="watch-episode-find">
        <label className="sr-only" htmlFor="watch-find-episode">Find episode by number</label>
        <input id="watch-find-episode" inputMode="numeric" pattern="[0-9]*" value={search} disabled={!episodes.length || pendingEpisode != null}
          onChange={event => { setSearch(event.target.value); setMissing(false); }} placeholder="Find #" />
        <button type="submit" aria-label="Find episode" disabled={!search.trim() || !episodes.length || pendingEpisode != null}>
          <Search size={13} aria-hidden="true" />
        </button>
      </form>
    </div>
    <div ref={episodeList} className="watch-episode-numbers">
      {missing && <p role="status" className="mb-3 text-xs text-[var(--muted)]">Episode {search} is unavailable.</p>}
      {episodes.length === 0 ? <p role="status" className="py-4 text-sm text-[var(--muted)]">{loading ? 'Checking episode sources…' : 'No episodes to list.'}</p>
        : <>
          {unconfirmed && <p role="status" className="mb-2 text-xs text-[var(--muted)]">{loading ? 'Checking episode sources…' : 'Some episode sources are unconfirmed.'}</p>}
          <div className="watch-episode-grid grid grid-cols-5 gap-[3px]">
            {visibleEpisodes.map(number => <button key={number} type="button" onClick={() => onSelect(number)} disabled={pendingEpisode != null}
              aria-label={`Episode ${number}`} aria-current={number === episode ? 'true' : undefined}
              aria-description={number === pendingEpisode ? 'Loading this episode' : knownEpisodes.has(number) ? undefined : 'Playback source unconfirmed'}
              data-pending={number === pendingEpisode ? 'true' : undefined}
              title={knownEpisodes.has(number) ? undefined : 'Source unconfirmed'}
              className={`watch-episode-number${number === pendingEpisode ? ' is-pending' : ''}`}>
              {number}
            </button>)}
          </div>
        </>}
    </div>
  </aside>;
}
