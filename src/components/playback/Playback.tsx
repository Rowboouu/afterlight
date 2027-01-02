'use client';

import { PublisherLinks } from './PublisherLinks';

import { startTransition, useCallback, useEffect, useMemo, useOptimistic, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Captions, ChevronLeft, ChevronRight, LoaderCircle, Maximize2, Mic, Minimize2, PictureInPicture2, X } from 'lucide-react';
import type { AnimeDetail, Item, ProviderLookup, Source, Settings } from '@/lib/contracts';
import { notifyWatchHistoryChanged } from '@/lib/watch-history';
import { defaultSourceIndex, defaultSourceSettingsHref, sourcePreferenceLabel } from '@/lib/source-preference';
import { loadDeferredAnivexa, loadEpisodeAvailability, loadWatch, preloadWatch } from '@/lib/watch-episodes';
import { youtubeVideoId } from '@/lib/youtube';
import YouTubeEpisode from './YouTubeEpisode';
import { CommunityEpisode } from './CommunityEpisode';
import { WatchEpisodes } from './WatchEpisodes';
import { WatchAnimeInfo, WatchSidebar } from './WatchContext';
import type Artplayer from 'artplayer';
import type Hls from 'hls.js';
import './playback.css';

type SaveState = 'idle' | 'saved' | 'saving' | 'error';
type ProgressUpdate = { position: number; duration: number } | { started: true };
type AnivexaLookup = 'idle' | 'loading' | 'unavailable';

export default function Playback({ anime, episode, episodes, knownEpisodes }: {
  anime: AnimeDetail; episode: number; episodes: number[]; knownEpisodes: number[];
}) {
  const router = useRouter();
  const [pendingEpisode, setPendingEpisode] = useOptimistic<number | null>(null);
  const openingEpisode = pendingEpisode !== null;
  const videoRef = useRef<HTMLVideoElement>(null);
  const artRef = useRef<Artplayer | null>(null);
  const playerHostRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTimeRef = useRef<() => void>(() => {});
  const endedRef = useRef<() => void>(() => {});
  const metadataRef = useRef<() => void>(() => {});
  const playbackPositionRef = useRef<number | null>(null);
  const saveClock = useRef<{ serverTime: number; receivedAt: number } | null>(null);
  const saveSession = useRef('');
  const saveSequence = useRef(0);
  const lastProgressSave = useRef('');
  const [sources, setSources] = useState<Source[]>([]);
  const sourcesRef = useRef<Source[]>([]);
  const [deferredEpisodes, setDeferredEpisodes] = useState<number[]>([]);
  const [discoveredEpisodes, setDiscoveredEpisodes] = useState<number[]>([]);
  const [checkingEpisodes, setCheckingEpisodes] = useState(true);
  const confirmedEpisodes = useMemo(() => new Set([
    ...knownEpisodes, ...discoveredEpisodes, ...deferredEpisodes, ...(sources.length ? [episode] : []),
  ]), [knownEpisodes, discoveredEpisodes, deferredEpisodes, sources.length, episode]);
  const availableEpisodes = useMemo(() => [...new Set([...episodes, ...confirmedEpisodes])].sort((a, b) => a - b), [episodes, confirmedEpisodes]);
  const [anivexaLookup, setAnivexaLookup] = useState<AnivexaLookup>('idle');
  const anivexaPending = anivexaLookup === 'loading';
  const [providerLookups, setProviderLookups] = useState<ProviderLookup[]>([]);
  const pendingProvidersRef = useRef<string[]>([]);
  const preferredAnivexaUrlsRef = useRef(new Set<string>());
  const visibleLookups: ProviderLookup[] = anivexaLookup === 'idle' ? providerLookups : [
    ...providerLookups, { id: 'anivexa', label: 'Anivexa', status: anivexaPending ? 'pending' : 'unavailable' },
  ];
  const anivexaPendingRef = useRef(false);
  const anikotoPendingRef = useRef(false);
  const sourcesPendingRef = useRef(false);
  const [sourcesPending, setSourcesPending] = useState(false);
  const [selected, setSelected] = useState(-1);
  const selectedRef = useRef(-1);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [resume, setResume] = useState<number | null>(null);
  const [theater, setTheater] = useState(false);
  const [showSkip, setShowSkip] = useState<'intro' | 'outro' | null>(null);
  const [caption, setCaption] = useState('');
  const [qualityLevels, setQualityLevels] = useState<{ level: number; label: string }[]>([]);
  const [qualityLevel, setQualityLevel] = useState(-1);
  const [audioTracks, setAudioTracks] = useState<{ id: number; label: string }[]>([]);
  const [audioTrack, setAudioTrack] = useState(-1);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const failedSources = useRef<Set<string>>(new Set());
  const source = sources[selected];
  const selectSourceIndex = useCallback((index: number) => {
    selectedRef.current = index;
    setSelected(index);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let unsubscribe = () => {};
    async function loadEpisode() {
      if (signal.aborted) return;
      setError('');
      setSources([]);
      sourcesRef.current = [];
      selectSourceIndex(-1);
      failedSources.current.clear();
      setDeferredEpisodes([]);
      anivexaPendingRef.current = false;
      anikotoPendingRef.current = false;
      setAnivexaLookup('idle');
      setProviderLookups([]);
      pendingProvidersRef.current = [];
      preferredAnivexaUrlsRef.current.clear();
      sourcesPendingRef.current = false;
      setSourcesPending(false);
      setLoading(true);
      try {
        const request = loadWatch(anime.id, episode, signal);
        const data = await request.initial;
        if (signal.aborted) return;
        saveClock.current = { serverTime: data.serverTime, receivedAt: data.receivedAt };
        setSources(data.sources);
        sourcesRef.current = data.sources;
        setProviderLookups(data.providerLookups);
        pendingProvidersRef.current = data.pendingProviders ?? [];
        anikotoPendingRef.current = data.anikotoPending;
        selectSourceIndex(defaultSourceIndex(data.sources, failedSources.current, data.settings.provider, data));
        sourcesPendingRef.current = data.status === 'pending';
        setSourcesPending(sourcesPendingRef.current);
        anivexaPendingRef.current = Boolean(data.anivexaPending);
        setAnivexaLookup(data.anivexaPending ? 'loading' : 'idle');
        setSettings(data.settings);
        setPlaybackSpeed(data.settings.speed);
        if (data.settings.subtitle !== 'off') setCaption(data.settings.subtitle);
        const progress = data.progress;
        if (progress && progress.position > 0 && progress.position < progress.duration - 2) {
          setResume(progress.position);
          playbackPositionRef.current = progress.position;
        }
        if (!data.sources.length && !data.anivexaPending && data.status !== 'pending') {
          setError(data.status === 'unavailable' ? 'Some playback providers are temporarily unavailable.' : 'No playback source was found for this episode.');
        }
        if (data.status === 'pending') {
          const receive: Parameters<typeof request.onSources>[0] = update => {
            if (signal.aborted) return;
            anikotoPendingRef.current = update.anikotoPending;
            setProviderLookups(update.providerLookups);
            pendingProvidersRef.current = update.pendingProviders ?? [];
            const current = sourcesRef.current[selectedRef.current];
            const viableCurrent = current && !failedSources.current.has(current.id);
            const ranked = update.sources.map(item => viableCurrent && item.url === current.url ? current : item);
            if (viableCurrent && current.provider !== 'anivexa' && !ranked.includes(current)) {
              if (ranked.length >= 5) ranked.pop();
              ranked.push(current);
            }
            const additions = sourcesRef.current.filter(item => item.provider === 'anivexa' && !ranked.some(source => source.url === item.url));
            const merged = [...ranked, ...additions];
            sourcesRef.current = merged;
            setSources(merged);
            const preferredIndex = defaultSourceIndex(merged, failedSources.current, data.settings.provider, {
              ...update,
              anivexaPending: anivexaPendingRef.current,
              preferredUrls: preferredAnivexaUrlsRef.current,
            });
            const next = viableCurrent ? merged.indexOf(current) : preferredIndex;
            selectSourceIndex(next);
            if (next >= 0) setError('');
            else if (update.status !== 'pending' && !anivexaPendingRef.current) setError(update.status === 'empty' ? 'No playback source was found for this episode.' : 'Some playback providers are temporarily unavailable.');
          };
          unsubscribe = request.onSources(receive);
          void request.completion.then(receive).catch(() => {
            if (signal.aborted) return;
            anikotoPendingRef.current = false;
            pendingProvidersRef.current = [];
            setProviderLookups(current => current.map(lookup => ({ ...lookup, status: 'unavailable' })));
            const current = sourcesRef.current[selectedRef.current];
            if (current && !failedSources.current.has(current.id)) return;
            const fallback = defaultSourceIndex(sourcesRef.current, failedSources.current, data.settings.provider, {
              anivexaPending: anivexaPendingRef.current, preferredUrls: preferredAnivexaUrlsRef.current,
            });
            selectSourceIndex(fallback);
            if (fallback >= 0) setError('');
            else if (!anivexaPendingRef.current) {
              setError('The remaining playback sources could not be loaded.');
            }
          }).finally(() => {
            unsubscribe();
            if (!signal.aborted) {
              sourcesPendingRef.current = false;
              setSourcesPending(false);
            }
          });
        }
      } catch {
        if (!signal.aborted) setError('Could not load episode sources. Check your connection and try again.');
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    // A mount discarded before the next microtask does not start an upstream lookup.
    queueMicrotask(() => void loadEpisode());
    return () => { controller.abort(); unsubscribe(); };
  }, [anime.id, episode, selectSourceIndex]);

  useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    void loadEpisodeAvailability(anime.id, controller.signal).then(available => {
      if (!controller.signal.aborted) setDiscoveredEpisodes(available);
    }).catch(() => {}).finally(() => {
      if (!controller.signal.aborted) setCheckingEpisodes(false);
    });
    return () => controller.abort();
  }, [anime.id, loading]);

  useEffect(() => {
    if (!anivexaPending) return;
    const controller = new AbortController();
    let outcome: AnivexaLookup = 'unavailable';
    const selectAfterLookup = () => {
      const current = sourcesRef.current[selectedRef.current];
      if (current && !failedSources.current.has(current.id)) return;
      const next = defaultSourceIndex(sourcesRef.current, failedSources.current, settings?.provider ?? '', {
        anikotoPending: anikotoPendingRef.current,
        pendingProviders: pendingProvidersRef.current,
        preferredUrls: preferredAnivexaUrlsRef.current,
      });
      if (next < 0) {
        if (!sourcesPendingRef.current) setError('Playback is unavailable from the configured sources.');
        return;
      }
      selectSourceIndex(next);
      setResume(playbackPositionRef.current);
      setQualityLevels([]);
      setQualityLevel(-1);
      setAudioTracks([]);
      setAudioTrack(-1);
      setError('');
    };
    void loadDeferredAnivexa(anime.id, episode, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if (data.sources.length) outcome = 'idle';
      if (settings?.provider === 'anivexa') preferredAnivexaUrlsRef.current = new Set(data.sources.map(item => item.url));
      const seen = new Set(sourcesRef.current.map(item => item.url));
      const additions = data.sources.filter(item => !seen.has(item.url));
      if (additions.length) {
        const merged = [...sourcesRef.current, ...additions];
        sourcesRef.current = merged;
        setSources(merged);
      }
      selectAfterLookup();
      if (data.episodes.length) setDeferredEpisodes(current => [...new Set([...current, ...data.episodes])].sort((a, b) => a - b));
    }).catch(() => {
      if (!controller.signal.aborted) selectAfterLookup();
    }).finally(() => {
      if (!controller.signal.aborted) {
        anivexaPendingRef.current = false;
        setAnivexaLookup(outcome);
      }
    });
    return () => controller.abort();
  }, [anime.id, episode, anivexaPending, selectSourceIndex, settings?.provider]);

  const artwork = anime.banner || anime.cover;
  const videoId = source?.type === 'youtube' ? youtubeVideoId(source.url) : undefined;
  const animeSnapshot = useMemo<Item>(() => ({
    id: anime.id, malId: anime.malId, title: anime.title, cover: anime.cover, genres: anime.genres,
    english: anime.english, romaji: anime.romaji, year: anime.year, format: anime.format, episodes: anime.episodes,
  }), [anime]);
  const saveUpdate = useCallback(async (update: ProgressUpdate) => {
    const sequence = ++saveSequence.current;
    let revision: string | undefined;
    let snapshot: string | undefined;
    if ('position' in update && saveClock.current) {
      const { serverTime, receivedAt } = saveClock.current;
      saveSession.current ||= crypto.randomUUID().replaceAll('-', '');
      const capturedAt = Math.floor(serverTime + performance.now() - receivedAt);
      revision = `${String(capturedAt).padStart(13, '0')}:${saveSession.current}:${String(sequence).padStart(10, '0')}`;
      snapshot = `${update.position}:${update.duration}`;
      if (lastProgressSave.current === snapshot) {
        saveSequence.current--;
        return;
      }
      lastProgressSave.current = snapshot;
    }
    setSaveState('saving');
    try {
      const response = await fetch('/api/store/progress', {
        method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ anime: animeSnapshot, episode, ...update, revision }),
      });
      if (!response.ok) throw new Error('save failed');
      if (saveSequence.current === sequence) {
        setSaveState('saved');
        notifyWatchHistoryChanged();
      }
    } catch {
      if (saveSequence.current === sequence) {
        if (snapshot) lastProgressSave.current = '';
        setSaveState('error');
      }
    }
  }, [animeSnapshot, episode]);
  const saveAt = useCallback((position: number, duration: number) => {
    if (!Number.isFinite(duration) || !Number.isFinite(position) || duration <= 0 || position <= 0) return;
    playbackPositionRef.current = position;
    void saveUpdate({ position, duration });
  }, [saveUpdate]);
  const saveProgress = useCallback(() => {
    const video = videoRef.current;
    if (video) void saveAt(video.currentTime, video.duration);
  }, [saveAt]);
  const failSource = useCallback(() => {
    const failed = source;
    if (!failed) return;
    failedSources.current.add(failed.id);
    const alternate = defaultSourceIndex(sourcesRef.current, failedSources.current, settings?.provider ?? '', {
      anikotoPending: anikotoPendingRef.current,
      pendingProviders: pendingProvidersRef.current,
      anivexaPending: anivexaPendingRef.current,
      preferredUrls: preferredAnivexaUrlsRef.current,
    });
    if (alternate >= 0) {
      setResume(playbackPositionRef.current);
      selectSourceIndex(alternate);
      setQualityLevels([]);
      setQualityLevel(-1);
      setAudioTracks([]);
      setAudioTrack(-1);
    } else if (sourcesPendingRef.current || anivexaPendingRef.current) {
      setResume(playbackPositionRef.current);
      selectSourceIndex(-1);
    } else {
      if (!anivexaPendingRef.current && !sourcesPendingRef.current) setError('Playback is unavailable from the configured sources.');
    }
  }, [source, selectSourceIndex, settings?.provider]);

  useEffect(() => {
    const host = playerHostRef.current;
    if (!host || !source || source.type === 'youtube' || source.type === 'embed') return;
    let disposed = false;
    let art: Artplayer | undefined;
    let activeVideo = false;
    const deadline = window.setTimeout(() => fallback(), 20_000);
    const fallback = () => {
      window.clearTimeout(deadline);
      if (!disposed) failSource();
    };
    void import('artplayer').then(async ({ default: Artplayer }) => {
      if (disposed) return;
      const Hls = source.type === 'hls' ? (await import('hls.js')).default : undefined;
      if (disposed) return;
      const customType = Hls ? {
        m3u8: (video: HTMLVideoElement, url: string) => {
          if (!Hls.isSupported()) {
            if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = url;
            else fallback();
            return;
          }
          const hls = new Hls({ enableWorker: true });
          hlsRef.current = hls;
          hls.loadSource(url); hls.attachMedia(video);
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            const levels = hls.levels.map((level, index) => ({ level: index, label: level.height ? `${level.height}p` : `${Math.round(level.bitrate / 1000)} kbps` }));
            setQualityLevels(levels);
            if (settings?.quality && settings.quality !== 'auto') {
              const preferred = levels.find((item) => item.label.toLowerCase() === settings.quality.toLowerCase());
              if (preferred) { hls.currentLevel = preferred.level; setQualityLevel(preferred.level); }
            }
            setAudioTracks(hls.audioTracks.map((track, index) => ({ id: index, label: track.name || track.lang || `Track ${index + 1}` })));
            const preferredAudio = source.audio ? hls.audioTracks.findIndex((track) => track.name === source.audio || track.lang === source.audio) : -1;
            if (preferredAudio >= 0) { hls.audioTrack = preferredAudio; setAudioTrack(preferredAudio); }
            else setAudioTrack(hls.audioTrack);
          });
          hls.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) fallback(); });
        },
      } : {};
      const instance = new Artplayer({ container: host, url: source.url, type: source.type === 'hls' ? 'm3u8' : source.type,
        poster: artwork,
        autoplay: settings?.autoplay ?? false, playbackRate: true, setting: true, pip: true, hotkey: false,
        fullscreen: true, fullscreenWeb: true, aspectRatio: true, theme: 'oklch(0.84249992 0.12795868 71.81301135)', customType,
      });
      art = instance;
      artRef.current = instance;
      videoRef.current = instance.video;
      instance.video.playbackRate = settings?.speed ?? 1;
      instance.video.addEventListener('timeupdate', () => onTimeRef.current());
      instance.video.addEventListener('play', () => { activeVideo = true; });
      instance.video.addEventListener('pause', () => { if (activeVideo) saveProgress(); });
      instance.video.addEventListener('ended', () => { saveProgress(); endedRef.current(); });
      instance.video.addEventListener('loadedmetadata', () => {
        window.clearTimeout(deadline);
        if (playbackPositionRef.current !== null && playbackPositionRef.current < instance.video.duration - 1) instance.video.currentTime = playbackPositionRef.current;
        else metadataRef.current();
      });
      instance.video.addEventListener('error', fallback, { once: true });
      const preferred = source.subtitles?.find(track => track.language === settings?.subtitle);
      if (preferred) void instance.subtitle.switch(preferred.url, { name: preferred.label, type: preferred.type, escape: true }).catch(() => {});
    }).catch(fallback);
    const flush = () => { if (activeVideo) saveProgress(); };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.clearTimeout(deadline);
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
      flush();
      disposed = true;
      hlsRef.current?.destroy(); hlsRef.current = null; art?.destroy(); videoRef.current = null; artRef.current = null;
    };
  }, [source, artwork, settings?.autoplay, settings?.speed, settings?.quality, settings?.subtitle, saveProgress, failSource]);

  useEffect(() => {
    const player = artRef.current;
    if (!player) return;
    const track = source?.subtitles?.find(item => item.language === caption);
    player.subtitle.show = Boolean(track);
    if (track) void player.subtitle.switch(track.url, { name: track.label, type: track.type, escape: true }).catch(() => {});
  }, [caption, source]);

  useEffect(() => {
    if (openingEpisode) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement)?.closest('input, textarea, select, button, a, [role=listbox], [contenteditable=true]')) return;
      const video = videoRef.current;
      if (!video) return;
      if (event.code === 'Space') { event.preventDefault(); if (video.paused) void video.play().catch(() => {}); else video.pause(); }
      if (event.key.toLowerCase() === 'f' && artRef.current) artRef.current.fullscreen = !artRef.current.fullscreen;
      if (event.key.toLowerCase() === 'm') video.muted = !video.muted;
      if (event.key === 'ArrowRight') { event.preventDefault(); video.currentTime += 10; }
      if (event.key === 'ArrowLeft') { event.preventDefault(); video.currentTime = Math.max(0, video.currentTime - 10); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openingEpisode]);

  const goEpisode = (num: number) => {
    if (num === episode || openingEpisode) return;
    videoRef.current?.pause();
    startTransition(() => {
      setPendingEpisode(num);
      preloadWatch(anime.id, num);
      router.push(`/watch/${anime.id}/${num}`);
    });
  };
  const previous = availableEpisodes.filter((n) => n < episode).at(-1) ?? null;
  const next = availableEpisodes.find((n) => n > episode) ?? null;
  const togglePiP = async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } catch {
      if (artRef.current) artRef.current.notice.show = 'Start playback before using picture in picture.';
    }
  };
  const onTime = () => {
    const video = videoRef.current;
    if (!video || !source) return;
    const skip = settings?.autoSkip && source.intro && video.currentTime >= source.intro.start && video.currentTime < source.intro.end;
    if (skip && source.intro) { video.currentTime = source.intro.end; return; }
    const skipOutro = settings?.autoSkip && source.outro && video.currentTime >= source.outro.start && video.currentTime < source.outro.end;
    if (skipOutro && source.outro) { video.currentTime = source.outro.end; return; }
    const marker = (['intro', 'outro'] as const).find(kind => {
      const segment = source[kind];
      return segment && video.currentTime >= segment.start && video.currentTime < segment.end;
    });
    setShowSkip(!settings?.autoSkip && marker ? marker : null);
    if (!saveTimer.current) saveTimer.current = setTimeout(() => { saveTimer.current = null; void saveProgress(); }, 15000);
  };
  useEffect(() => {
    onTimeRef.current = onTime;
    endedRef.current = () => { if (next && settings?.autoNext) goEpisode(next); };
    metadataRef.current = () => {
      if (resume && videoRef.current) videoRef.current.currentTime = resume;
      playbackPositionRef.current = null;
    };
  });

  const optionalSkip = showSkip && source ? source[showSkip] : undefined;
  const community = source?.type === 'embed';
  const nativePlayer = source && !community && !videoId;
  const saveLaunch = () => { void saveUpdate({ started: true }); };
  const playerTitle = `${anime.title} · Episode ${episode}`;
  const grouped = {
    sub: [] as { source: Source; index: number }[],
    dub: [] as { source: Source; index: number }[],
    other: [] as { source: Source; index: number }[],
  };
  sources.forEach((item, index) => {
    const audio = item.audio?.trim().toLowerCase();
    const group = audio === 'sub' || audio === 'dub' ? audio : 'other';
    grouped[group].push({ source: item, index });
  });

  function selectSource(index: number) {
    if (index === selected) return;
    selectSourceIndex(index);
    setResume(playbackPositionRef.current);
    setError('');
    failedSources.current.clear();
    setQualityLevels([]);
    setAudioTracks([]);
    setQualityLevel(-1);
    setAudioTrack(-1);
  }

  return (
    <main className={`watch-page${theater ? ' is-theater' : ''}`}>
      <div className="watch-top">
        <Link href={`/anime/${anime.id}`} aria-label={`Anime details for ${anime.title}`} className="watch-back inline-flex min-w-0 items-center gap-2"><ArrowLeft size={16} className="shrink-0" aria-hidden="true" /><span className="truncate">{anime.title}</span></Link>
        <span className="watch-save" aria-live="polite">{saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Watch history could not be saved' : saveState === 'saved' ? community ? 'Added to watch history' : 'Progress saved' : ''}</span>
      </div>
      <div className="watch-grid">
        <section className="watch-main" aria-label={playerTitle}>
          <div className="watch-player">
            <div className="video-frame">
              {videoId ? !openingEpisode && <YouTubeEpisode key={source.id} videoId={videoId} title={playerTitle} autoplay={settings?.autoplay ?? false} speed={settings?.speed ?? 1} resume={resume ?? 0} onSave={saveAt} onEnded={() => endedRef.current()} onError={failSource} />
                : community ? !openingEpisode && <CommunityEpisode key={source.id} url={source.url} title={playerTitle} autoplay={settings?.autoplay ?? false} artwork={artwork} onStart={saveLaunch} />
                : <div ref={playerHostRef} className="artplayer-mount" inert={openingEpisode} />}
              {(openingEpisode || loading || (!source && sourcesPending)) && artwork && <Image src={artwork} alt="" fill sizes="(max-width: 760px) 100vw, 70vw" className="object-cover" />}
              {openingEpisode || loading ? <div className="video-message video-message--loading" role="status">
                <LoaderCircle className="motion-safe:animate-spin" size={21} aria-hidden="true" />
                {openingEpisode ? `Opening episode ${pendingEpisode}…` : `Loading episode ${episode}…`}
              </div> : <>
                {(anivexaPending || sourcesPending) && !source && !error && <div className="video-message video-message--loading" role="status">Checking for episode sources…</div>}
                {error && <div className="video-message" role="status"><p>{error}</p>{videoId ? <a href={source.url} target="_blank" rel="noreferrer">Open the episode on YouTube</a> : <Link href="/settings#sources">Manage sources</Link>}</div>}
                {optionalSkip && <button className="skip-chip" type="button" onClick={() => { if (videoRef.current) videoRef.current.currentTime = optionalSkip.end; setShowSkip(null); }}>Skip {showSkip}</button>}
              </>}
            </div>
            <div className="watch-toolbar">
              <div className="episode-arrows" role="group" aria-label="Episode navigation">
                <button type="button" disabled={openingEpisode || previous === null} onClick={() => previous !== null && goEpisode(previous)}><ChevronLeft size={16} aria-hidden="true" />Previous</button>
                <button type="button" disabled={openingEpisode || next === null} onClick={() => next !== null && goEpisode(next)}>Next<ChevronRight size={16} aria-hidden="true" /></button>
              </div>
              <div className="watch-preferences">
                {nativePlayer && <button type="button" onClick={() => void togglePiP()}><PictureInPicture2 size={15} aria-hidden="true" />Picture in picture</button>}
                {source && <button type="button" aria-pressed={theater} onClick={() => setTheater(value => !value)}>
                  {theater ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
                  {theater ? 'Exit theater' : 'Theater mode'}
                </button>}
              </div>
            </div>
          </div>
          {(settings || sources.length > 0 || visibleLookups.length > 0) && <section className="watch-sources" aria-label="Playback sources">
            <div className="watch-source-note">
              <p>{source && <>You&rsquo;re watching </>}<strong>Episode {episode}</strong>{source && '.'}</p>
              {settings && <p>Your default source is <Link href={defaultSourceSettingsHref} scroll={false}>{sourcePreferenceLabel(settings.provider)}</Link>.</p>}
              {sources.length > 1 && <p>If the current source doesn&rsquo;t work, try another one.</p>}
            </div>
            <div className="watch-source-options">
              {([
                { key: 'sub', label: 'Sub', icon: Captions },
                { key: 'dub', label: 'Dub', icon: Mic },
                { key: 'other', label: 'Other', icon: null },
              ] as const).map(({ key, label, icon: Icon }) => grouped[key].length > 0 && (
                <div className="watch-source-group" key={key} role="group" aria-label={key === 'other' ? 'Other sources' : `${label} sources`}>
                  <span className="watch-source-label">
                    {Icon && <Icon size={14} aria-hidden="true" />}{label}
                  </span>
                  <div className="watch-source-choices">
                    {grouped[key].map(({ source: item, index }) => <button type="button" key={item.id} disabled={openingEpisode} aria-pressed={index === selected} onClick={() => selectSource(index)}>
                      {item.label}{item.quality ? ` · ${item.quality}` : ''}
                    </button>)}
                  </div>
                </div>
              ))}
              {sourcesPending && sources.length > 0 && !providerLookups.some(lookup => lookup.status === 'pending') && <span className="watch-save" role="status">Checking for more sources…</span>}
              {visibleLookups.map(({ id, label, status }) => (
                <div className="watch-source-status" key={id} role="status">
                  <button type="button" disabled>
                    {status === 'pending' ? <LoaderCircle className="motion-safe:animate-spin" size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}
                    {label} <span>· {status === 'pending' ? 'Loading…' : 'Unavailable'}</span>
                  </button>
                </div>
              ))}
              {nativePlayer && <div className="playback-controls">
                <label>Speed<select value={playbackSpeed} onChange={event => { const speed = Number(event.target.value); setPlaybackSpeed(speed); if (videoRef.current) videoRef.current.playbackRate = speed; }}>{[0.75, 1, 1.25, 1.5, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}</select></label>
                {audioTracks.length > 0 && <label>Audio<select value={audioTrack} onChange={event => { const track = Number(event.target.value); setAudioTrack(track); if (hlsRef.current) hlsRef.current.audioTrack = track; }}><option value={-1}>Default</option>{audioTracks.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
                {Boolean(source.subtitles?.length) && <label>Captions<select value={caption} onChange={event => setCaption(event.target.value)}><option value="">Off</option>{source.subtitles?.map(track => <option key={track.url} value={track.language}>{track.label}</option>)}</select></label>}
                {qualityLevels.length > 0 && <label>Quality<select value={qualityLevel} onChange={event => { const level = Number(event.target.value); setQualityLevel(level); if (hlsRef.current) hlsRef.current.currentLevel = level; }}><option value={-1}>Auto</option>{qualityLevels.map(item => <option key={item.level} value={item.level}>{item.label}</option>)}</select></label>}
              </div>}
              {videoId && <a className="watch-back underline underline-offset-4" href={source.url} target="_blank" rel="noreferrer">Watch on YouTube</a>}
              {community && <div className="flex items-center gap-3">
                <p className="watch-save pl-3">Resume timing is unavailable for this player.{settings?.autoNext && ' Use Next to continue after this episode.'}</p>
                {(settings?.autoplay || saveState === 'error') && saveState !== 'saved' && (
                  <button type="button" className="watch-save underline underline-offset-4" disabled={saveState === 'saving'} onClick={saveLaunch}>
                    {saveState === 'error' ? 'Retry adding to watch history' : 'Add to watch history'}
                  </button>
                )}
              </div>}
            </div>
          </section>}
          <PublisherLinks links={anime.publisherLinks} />
        </section>
        <WatchEpisodes episodes={availableEpisodes} knownEpisodes={confirmedEpisodes} episode={episode} pendingEpisode={pendingEpisode} loading={checkingEpisodes || anivexaPending}
          onSelect={number => { if (number !== episode) goEpisode(number); }} />
        <WatchAnimeInfo anime={anime} />
        <WatchSidebar anime={anime} />
      </div>
    </main>
  );
}

