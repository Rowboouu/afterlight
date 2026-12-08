'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { AnimeDetail, Item, Progress, Source, Settings } from '@/lib/contracts';
import { youtubeVideoId } from '@/lib/youtube';
import YouTubeEpisode from './YouTubeEpisode';
import { CommunityEpisode } from './CommunityEpisode';
import type Artplayer from 'artplayer';
import type Hls from 'hls.js';
import './playback.css';

type WatchResponse = { sources: Source[]; episodes: number[]; settings: Settings; progress: Progress | null };
type SaveState = 'idle' | 'saved' | 'saving' | 'error';

export default function Playback({ anime, episode, autoplayNext }: { anime: AnimeDetail; episode: number; autoplayNext: boolean }) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const artRef = useRef<Artplayer | null>(null);
  const playerHostRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTimeRef = useRef<() => void>(() => {});
  const endedRef = useRef<() => void>(() => {});
  const metadataRef = useRef<() => void>(() => {});
  const playbackPositionRef = useRef<number | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [selected, setSelected] = useState(0);
  const [episodes, setEpisodes] = useState<number[]>([]);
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

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function loadWatch() {
      if (signal.aborted) return;
      try {
        const response = await fetch(`/api/store/watch?animeId=${anime.id}&episode=${episode}`, { signal });
        if (!response.ok) throw new Error('Could not load episode');
        const data = await response.json() as WatchResponse;
        if (signal.aborted) return;
        setSources(data.sources);
        setEpisodes(data.episodes);
        setSettings(data.settings);
        setPlaybackSpeed(data.settings.speed);
        if (data.settings.subtitle !== 'off') setCaption(data.settings.subtitle);
        const progress = data.progress;
        if (progress && progress.position > 0 && progress.position < progress.duration - 2) {
          setResume(progress.position);
          playbackPositionRef.current = progress.position;
        }
        if (!data.sources.length) setError('No playable source is configured for this episode. Add one in Settings.');
      } catch {
        if (!signal.aborted) setError('Could not load episode sources. Check your connection and try again.');
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    // A mount discarded before the next microtask does not start an upstream lookup.
    queueMicrotask(() => void loadWatch());
    return () => controller.abort();
  }, [anime.id, episode]);

  const source = sources[selected];
  const videoId = source?.type === 'youtube' ? youtubeVideoId(source.url) : undefined;
  const saveAt = useCallback(async (position: number, duration: number) => {
    if (!Number.isFinite(duration) || !Number.isFinite(position) || duration <= 0 || position <= 0) return;
    playbackPositionRef.current = position;
    setSaveState('saving');
    try {
      const snapshot: Item = { id: anime.id, malId: anime.malId, title: anime.title, cover: anime.cover, genres: anime.genres, english: anime.english, romaji: anime.romaji, year: anime.year, format: anime.format, episodes: anime.episodes };
      const response = await fetch('/api/store/progress', { method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ anime: snapshot, episode, position, duration }) });
      if (!response.ok) throw new Error('save failed');
      setSaveState('saved');
    } catch { setSaveState('error'); }
  }, [anime, episode]);
  const saveProgress = useCallback(() => {
    const video = videoRef.current;
    if (video) void saveAt(video.currentTime, video.duration);
  }, [saveAt]);
  const failSource = useCallback(() => {
    if (!source) return;
    failedSources.current.add(source.id);
    const alternate = sources.findIndex(candidate => !failedSources.current.has(candidate.id));
    if (alternate >= 0) {
      setResume(playbackPositionRef.current);
      setSelected(alternate);
      setQualityLevels([]);
      setQualityLevel(-1);
      setAudioTracks([]);
      setAudioTrack(-1);
    } else {
      setError('Playback is unavailable from the configured sources.');
    }
  }, [source, sources]);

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
        autoplay: autoplayNext || (settings?.autoplay ?? false), playbackRate: true, setting: true, pip: true, hotkey: false,
        fullscreen: true, fullscreenWeb: true, aspectRatio: true, theme: '#ffbd67', customType,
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
  }, [source, autoplayNext, settings?.autoplay, settings?.speed, settings?.quality, settings?.subtitle, saveProgress, failSource]);

  useEffect(() => {
    const player = artRef.current;
    if (!player) return;
    const track = source?.subtitles?.find(item => item.language === caption);
    player.subtitle.show = Boolean(track);
    if (track) void player.subtitle.switch(track.url, { name: track.label, type: track.type, escape: true }).catch(() => {});
  }, [caption, source]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement)?.closest('input, textarea, select, button, a, [contenteditable=true]')) return;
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
  }, []);

  const goEpisode = (num: number, autoplay = false) => { router.push(`/watch/${anime.id}/${num}${autoplay ? '?autoplay=1' : ''}`); };
  const previous = episodes.filter((n) => n < episode).at(-1) ?? null;
  const next = episodes.find((n) => n > episode) ?? null;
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
    endedRef.current = () => { if (next && settings?.autoNext) goEpisode(next, true); };
    metadataRef.current = () => {
      if (resume && videoRef.current) videoRef.current.currentTime = resume;
      playbackPositionRef.current = null;
    };
  });

  const optionalSkip = showSkip && source ? source[showSkip] : undefined;
  const community = source?.type === 'embed';
  const playerTitle = `${anime.title} · Episode ${episode}`;
  return (
    <main className={`watch-page${theater ? ' is-theater' : ''}`}>
      <div className="watch-top">
        <Link href={`/anime/${anime.id}`} className="watch-back">Anime details</Link>
        <span className="watch-save" aria-live="polite">{saveState === 'saving' ? 'Saving progress…' : saveState === 'error' ? 'Progress could not be saved' : saveState === 'saved' ? 'Progress saved' : ''}</span>
      </div>
      <div className="watch-grid">
        <section className="watch-main">
          <div className="video-frame">
            {videoId ? <YouTubeEpisode key={source.id} videoId={videoId} title={playerTitle} autoplay={autoplayNext || (settings?.autoplay ?? false)} speed={settings?.speed ?? 1} resume={resume ?? 0} onSave={saveAt} onEnded={() => endedRef.current()} onError={failSource} />
              : community ? <CommunityEpisode key={source.id} url={source.url} title={playerTitle} /> : <div ref={playerHostRef} className="artplayer-mount" />}
            {loading && <div className="video-message" role="status">Loading episode…</div>}
            {error && <div className="video-message" role="status"><p>{error}</p>{videoId ? <a href={source.url} target="_blank" rel="noreferrer">Open the episode on YouTube</a> : <Link href="/settings#sources">Manage sources</Link>}</div>}
            {optionalSkip && <button className="skip-chip" type="button" onClick={() => { if (videoRef.current) videoRef.current.currentTime = optionalSkip.end; setShowSkip(null); }}>Skip {showSkip}</button>}
          </div>
          <header className="watch-title">
            <div><p>Episode {episode}</p><h1>{anime.title}</h1></div>
            <div className="episode-arrows"><button disabled={!previous} onClick={() => previous && goEpisode(previous)}>Previous</button><button disabled={!next} onClick={() => next && goEpisode(next)}>Next</button></div>
          </header>
          <div className="playback-controls">
            {sources.length > 0 && <label>Source<select value={selected} onChange={event => { setSelected(Number(event.target.value)); setResume(playbackPositionRef.current); setError(''); failedSources.current.clear(); setQualityLevels([]); setAudioTracks([]); setQualityLevel(-1); setAudioTrack(-1); }}>{sources.map((item, index) => <option key={item.id} value={index}>{item.label}{item.quality ? ` · ${item.quality}` : ''}</option>)}</select></label>}
            {source && source.type !== 'embed' && !videoId && <>
              <label>Speed<select value={playbackSpeed} onChange={event => { const speed = Number(event.target.value); setPlaybackSpeed(speed); if (videoRef.current) videoRef.current.playbackRate = speed; }}>{[0.75, 1, 1.25, 1.5, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}</select></label>
              {audioTracks.length > 0 && <label>Audio<select value={audioTrack} onChange={event => { const track = Number(event.target.value); setAudioTrack(track); if (hlsRef.current) hlsRef.current.audioTrack = track; }}><option value={-1}>Default</option>{audioTracks.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
              {Boolean(source.subtitles?.length) && <label>Captions<select value={caption} onChange={event => setCaption(event.target.value)}><option value="">Off</option>{source.subtitles?.map(track => <option key={track.url} value={track.language}>{track.label}</option>)}</select></label>}
              {qualityLevels.length > 0 && <label>Quality<select value={qualityLevel} onChange={event => { const level = Number(event.target.value); setQualityLevel(level); if (hlsRef.current) hlsRef.current.currentLevel = level; }}><option value={-1}>Auto</option>{qualityLevels.map(item => <option key={item.level} value={item.level}>{item.label}</option>)}</select></label>}
              <button onClick={() => void togglePiP()}>Picture in picture</button>
            </>}
            {videoId && <a href={source.url} target="_blank" rel="noreferrer">Watch on YouTube</a>}
            {community && <span className="watch-save">Progress tracking is unavailable for MegaPlay.</span>}
            {source && <button onClick={() => setTheater(value => !value)}>{theater ? 'Exit theater' : 'Theater mode'}</button>}
          </div>
        </section>
        <aside className="episode-panel">
          <h2>Episodes</h2>
          <div className="episode-list">{episodes.map(number => <button className={number === episode ? 'episode-row active' : 'episode-row'} key={number} aria-current={number === episode ? 'true' : undefined} onClick={() => goEpisode(number)}><strong>Episode {number}</strong></button>)}
            {!loading && !episodes.length && <p className="episode-empty">No playable episodes are configured.</p>}
          </div>
        </aside>
      </div>
    </main>
  );
}

