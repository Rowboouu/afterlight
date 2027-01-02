'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { ConfiguredSource, ProviderControl, Settings, Source } from '@/lib/contracts';
import { defaultSourceSettingId, sourcePreferenceLabel } from '@/lib/source-preference';
import { invalidateWatchPreload } from '@/lib/watch-episodes';
import { applyTheme, defaultTheme, readTheme, subscribeTheme } from '@/lib/theme';
import './settings.css';

type ProviderInfo = { id: string; label: string; healthy: boolean };
type ProviderData = { providers: ProviderInfo[]; sources: ConfiguredSource[] };
type ProviderControls = { providers: ProviderControl[]; error?: string };
type SettingsKey = keyof Settings;
const defaults: Settings = { quality: 'auto', speed: 1, subtitle: 'off', autoplay: false, autoNext: true, provider: '', directory: '', autoSkip: false };
const settingsKeys = Object.keys(defaults) as SettingsKey[];
const historyHoldDuration = 1000;
const themeOptions = [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']] as const;
const freshSource = (): ConfiguredSource => ({ animeId: 1, episode: 1, label: '', type: 'hls', url: '', quality: 'Auto' });

function sourceSignature(source: ConfiguredSource) {
  const { animeId, episode, label, type, url, quality, audio, subtitles, intro, outro } = source;
  return JSON.stringify([
    animeId, episode, label, type, url, quality ?? '', audio ?? '',
    subtitles?.map(track => [track.label, track.language, track.url, track.type]) ?? [],
    [intro?.start ?? 0, intro?.end ?? 0], [outro?.start ?? 0, outro?.end ?? 0],
  ]);
}

export default function SettingsPanel({ hosted, invitationSection, providerControl }: { hosted: boolean; invitationSection?: ReactNode; providerControl?: ProviderControls }) {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => defaultTheme);
  const [prefs, setPrefs] = useState<Settings>(defaults);
  const [savedPrefs, setSavedPrefs] = useState<Settings | null>(null);
  const [highlightDefaultSource, setHighlightDefaultSource] = useState(false);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [sources, setSources] = useState<ConfiguredSource[]>([]);
  const [source, setSource] = useState<ConfiguredSource>(freshSource());
  const [editingId, setEditingId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [streamingProviders, setStreamingProviders] = useState<ProviderControl[]>(providerControl?.providers ?? []);
  const [providerBusy, setProviderBusy] = useState(false);
  const [providerNotice, setProviderNotice] = useState(providerControl?.error ?? '');
  const [notice, setNotice] = useState('');
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const [indexResult, setIndexResult] = useState('');
  const [indexAnime, setIndexAnime] = useState('');
  const [historyConfirm, setHistoryConfirm] = useState(false);
  const [holdingHistory, setHoldingHistory] = useState(false);
  const historyHold = useRef<{ pointer: number; timer: number } | null>(null);

  const cancelHistoryHold = useCallback(() => {
    if (!historyHold.current) return;
    window.clearTimeout(historyHold.current.timer);
    historyHold.current = null;
    setHoldingHistory(false);
  }, []);

  useEffect(() => {
    window.addEventListener('blur', cancelHistoryHold);
    return () => {
      window.removeEventListener('blur', cancelHistoryHold);
      if (historyHold.current) window.clearTimeout(historyHold.current.timer);
    };
  }, [cancelHistoryHold]);

  useEffect(() => {
    const scrollToDefaultSource = () => {
      const isTarget = window.location.hash === `#${defaultSourceSettingId}`;
      setHighlightDefaultSource(isTarget);
      const field = isTarget ? document.getElementById(defaultSourceSettingId) : null;
      if (!field) return;
      const { top, height } = field.getBoundingClientRect();
      window.scrollTo({ top: window.scrollY + top + (height - window.innerHeight) / 2, behavior: 'instant' });
    };
    const frame = window.requestAnimationFrame(scrollToDefaultSource);
    window.addEventListener('hashchange', scrollToDefaultSource);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', scrollToDefaultSource);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void fetch('/api/store/settings', { signal }).then(async response => {
      if (!response.ok) throw new Error();
      const saved = { ...defaults, ...await response.json() as Settings };
      if (!signal.aborted) {
        setSavedPrefs(saved);
        setPrefs(saved);
      }
    }).catch(() => { if (!signal.aborted) setNotice('Could not load saved settings.'); });
    void fetch('/api/store/providers', { signal }).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json() as ProviderData;
      if (!signal.aborted) { setProviders(data.providers ?? []); setSources(data.sources ?? []); }
    }).catch(() => { if (!signal.aborted) setNotice('Could not load streaming sources.'); });
    return () => controller.abort();
  }, []);

  const prefsChanged = savedPrefs !== null && settingsKeys.some(key => prefs[key] !== savedPrefs[key]);
  const defaultSourceOptions = providerControl && !providerControl.error
    ? streamingProviders.filter(provider => provider.configured && provider.enabled)
    : providers.filter(provider => provider.healthy);
  const sourceBaseline = (editingId ? sources.find(item => item.id === editingId) : undefined) ?? freshSource();
  const sourceChanged = sourceSignature(source) !== sourceSignature(sourceBaseline);
  const update = <K extends SettingsKey>(key: K, value: Settings[K]) => setPrefs((previous) => ({ ...previous, [key]: value }));
  const saveProvider = async (id: string, enabled: boolean) => {
    const target = streamingProviders.find(provider => provider.id === id);
    if (providerBusy || providerControl?.error || !target || (!target.configured && enabled)) return;
    if (!enabled && target.configured && streamingProviders.filter(provider => provider.configured && provider.enabled).length <= 1) {
      setProviderNotice('At least one configured streaming provider must stay enabled.');
      return;
    }
    setProviderBusy(true); setProviderNotice('Saving…');
    try {
      const response = await fetch('/api/admin/playback-providers', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, enabled }) });
      const data = await response.json().catch(() => ({})) as { providers?: ProviderControl[]; error?: unknown };
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not save provider setting.');
      if (!Array.isArray(data.providers)) throw new Error('Invalid provider setting response.');
      setStreamingProviders(data.providers);
      setProviderNotice('Saved.');
    } catch (error) { setProviderNotice(error instanceof Error ? error.message : 'Could not save provider setting.'); }
    finally { setProviderBusy(false); }
  };
  const saveSettings = async () => {
    if (!prefsChanged || busy) return;
    setBusy(true); setNotice('Saving preferences…');
    try {
      const submittedPrefs = prefs;
      const response = await fetch('/api/store/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(submittedPrefs) });
      if (!response.ok) throw new Error();
      const saved = await response.json() as Settings;
      if (saved.provider !== savedPrefs?.provider) invalidateWatchPreload();
      setSavedPrefs(saved);
      setPrefs(current => current === submittedPrefs ? saved : current);
      setNotice('Preferences saved.');
    } catch { setNotice('Could not save preferences. Please try again.'); }
    finally { setBusy(false); }
  };
  const persistSource = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!sourceChanged || busy) return;
    setBusy(true); setNotice('Saving source…');
    try {
      const response = await fetch('/api/store/providers', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...source, ...(editingId ? { id: editingId } : {}) }) });
      if (!response.ok) throw new Error();
      const saved = await response.json() as ConfiguredSource;
      setSources(current => [...current.filter(item => item.id !== saved.id), saved].sort((a, b) => a.animeId - b.animeId || a.episode - b.episode));
      setSource(freshSource()); setEditingId(undefined); setNotice('Source saved.');
    } catch { setNotice('Source could not be saved. Check the URL and try again.'); }
    finally { setBusy(false); }
  };
  const deleteSource = async (id?: string) => {
    if (!id) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/store/providers?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!response.ok) throw new Error();
      setSources(current => current.filter(item => item.id !== id));
      if (editingId === id) { setSource(freshSource()); setEditingId(undefined); }
      setNotice('Source removed.');
    }
    catch { setNotice('Could not remove this source.'); }
    finally { setBusy(false); }
  };
  const clearHistory = async () => {
    cancelHistoryHold();
    setHistoryConfirm(false);
    if (busy) return;
    setBusy(true);
    try { const response = await fetch('/api/store/history', { method: 'DELETE' }); if (!response.ok) throw new Error(); setNotice('Watch history cleared.'); }
    catch { setNotice('Could not clear watch history.'); }
    finally { setBusy(false); }
  };
  const indexMedia = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setIndexResult('Scanning local folder…'); setUnmatched([]);
    try {
      const response = await fetch('/api/store/index', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ directory: prefs.directory, ...(indexAnime ? { animeId: Number(indexAnime) } : {}) }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Folder scan failed.');
      setIndexResult(`${data.files} video files scanned · ${data.matched} matched to your library`); setUnmatched(data.unmatched ?? []);
      const indexed = await fetch('/api/store/settings').then(response => response.ok ? response.json() as Promise<Settings> : undefined).catch(() => undefined);
      if (indexed) {
        setSavedPrefs(current => current ? { ...current, directory: indexed.directory } : indexed);
        setPrefs(current => current.directory === prefs.directory ? { ...current, directory: indexed.directory } : current);
      }
    } catch (error) { setIndexResult(error instanceof Error ? error.message : 'Folder scan failed.'); }
    finally { setBusy(false); }
  };
  const setSegment = (kind: 'intro' | 'outro', edge: 'start' | 'end', value: string) => setSource(previous => {
    const segment = { start: 0, end: 0, ...previous[kind], [edge]: Number(value) || 0 };
    return { ...previous, [kind]: segment.start || segment.end ? segment : undefined };
  });

  return <main className="settings-page"><header className="settings-header"><h1>Settings</h1></header>
    <div className="settings-layout"><nav className="settings-nav"><a href="#playback">Playback</a><a href="#appearance">Appearance</a><a href="#sources">Streaming sources</a>{!hosted && <a href="#library">Local library</a>}<a href="#data">Data</a>{invitationSection && <a href="#invitations">Invitations</a>}</nav>
    <div className="settings-content">
      <section className="settings-card" id="playback"><div className="settings-card-heading"><div><h2>Playback</h2></div></div><fieldset disabled={!savedPrefs} className="settings-fields m-0 min-w-0 border-0 p-0"><label>Preferred quality<select value={prefs.quality} onChange={(e) => update('quality', e.target.value)}><option value="auto">Auto</option><option value="1080p">1080p</option><option value="720p">720p</option><option value="480p">480p</option></select></label><label>Playback speed<select value={prefs.speed} onChange={(e) => update('speed', Number(e.target.value))}>{[0.75, 1, 1.25, 1.5, 2].map((n) => <option key={n} value={n}>{n}×</option>)}</select></label><label>Subtitle preference<select value={prefs.subtitle} onChange={(e) => update('subtitle', e.target.value)}><option value="off">Off</option><option value="en">English</option><option value="ja">Japanese</option><option value="es">Spanish</option></select></label>
        <label className="field-wide" htmlFor={defaultSourceSettingId}>Default source for your account
          <select id={defaultSourceSettingId} data-source-highlight={highlightDefaultSource || undefined} value={prefs.provider} onChange={event => update('provider', event.target.value)}>
            <option value="">Automatic</option>
            {prefs.provider && !defaultSourceOptions.some(provider => provider.id === prefs.provider) &&
              <option value={prefs.provider}>{sourcePreferenceLabel(prefs.provider)} (unavailable)</option>}
            {defaultSourceOptions.map(provider => <option key={provider.id} value={provider.id}>{sourcePreferenceLabel(provider.id)}</option>)}
          </select>
        </label>
        <Toggle title="Autoplay episodes" note="Start playback when you open an episode." value={prefs.autoplay} onChange={(v) => update('autoplay', v)} /><Toggle title="Play next automatically" note="Move forward when an episode ends." value={prefs.autoNext} onChange={(v) => update('autoNext', v)} /><Toggle title="Skip intros and outros" note="Use timestamps included with a source." value={prefs.autoSkip} onChange={(v) => update('autoSkip', v)} /></fieldset></section>
      <section className="settings-card" id="appearance">
        <div className="settings-card-heading"><div><h2>Appearance</h2></div></div>
        <div className="theme-options">
          {themeOptions.map(([option, label]) => (
            <button key={option} type="button" aria-pressed={theme === option}
              className={`theme-option ${theme === option ? 'selected' : ''}`}
              onClick={() => applyTheme(option, hosted)}>
              <span className={`theme-swatch ${option}`} />
              <span>{label}</span>
              {theme === option && <b aria-hidden="true">✓</b>}
            </button>
          ))}
        </div>
      </section>
      <section className="settings-card" id="sources"><div className="settings-card-heading"><div><h2>Streaming sources</h2></div>{!hosted && <p>Add an authorized HLS, MP4, WebM, or official YouTube episode URL.</p>}</div>
        {providerControl && <div>
          {streamingProviders.map(provider => {
            const lastEnabled = provider.configured && provider.enabled && streamingProviders.filter(item => item.configured && item.enabled).length <= 1;
            const note = !provider.configured
              ? `Configure ${provider.label} before enabling it.`
              : lastEnabled
                ? 'At least one configured streaming provider must stay enabled.'
                : hosted ? `Include ${provider.label} in episode source searches for everyone.` : `Include ${provider.label} in episode source searches.`;
            return <Toggle key={provider.id} title={provider.label} note={note} value={provider.enabled}
              disabled={providerBusy || Boolean(providerControl.error) || (!provider.configured && !provider.enabled) || lastEnabled}
              onChange={value => void saveProvider(provider.id, value)} />;
          })}
          {providerNotice && <p className="operation-result" role="status">{providerNotice}</p>}
        </div>}
        {(!providerControl || providerControl.error) && <div className="provider-health">{providers.length ? providers.map((provider) => <div className="health-row" key={provider.id}><span className={provider.healthy ? 'health-dot healthy' : 'health-dot'} /><span>{provider.label}</span><small>{provider.healthy ? 'Available' : 'Needs attention'}</small></div>) : <p className="settings-help">No streaming providers are available.</p>}</div>}
        {!hosted && <>
        <div className="source-list">{sources.map((item) => <article className="source-item" key={item.id}><div><b>{item.label || `${item.type.toUpperCase()} source`}</b><small>Anime #{item.animeId} · Episode {item.episode} · {item.type.toUpperCase()}{item.quality ? ` · ${item.quality}` : ''}</small><small className="source-url">{item.url}</small></div><div className="source-actions"><button disabled={busy} onClick={() => { setSource(item); setEditingId(item.id); document.getElementById('source-form')?.scrollIntoView({ behavior: 'smooth' }); }}>Edit</button><button disabled={busy} onClick={() => void deleteSource(item.id)}>Remove</button></div></article>)}</div>
        <form id="source-form" className="source-form" onSubmit={persistSource}><h3>{editingId ? 'Edit source' : 'Add a source'}</h3><fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0"><div className="settings-fields"><label>Anime ID<input type="number" min="1" required value={source.animeId} onChange={(e) => setSource({ ...source, animeId: Number(e.target.value) })} /></label><label>Episode<input type="number" min="1" required value={source.episode} onChange={(e) => setSource({ ...source, episode: Number(e.target.value) })} /></label><label>Format<select value={source.type} onChange={(e) => setSource({ ...source, type: e.target.value as Source['type'] })}><option value="hls">HLS playlist</option><option value="mp4">MP4</option><option value="webm">WebM</option><option value="youtube">YouTube video</option></select></label><label>Quality<input value={source.quality ?? ''} placeholder="Auto / 1080p" onChange={(e) => setSource({ ...source, quality: e.target.value })} /></label><label className="field-wide">Display name<input required value={source.label} placeholder="English · 1080p" onChange={(e) => setSource({ ...source, label: e.target.value })} /></label><label className="field-wide">Authorized media URL<input type="url" required value={source.url} placeholder="https://…" onChange={(e) => setSource({ ...source, url: e.target.value })} /><small className="settings-help">Use a stable public URL only. Do not include credentials, access tokens, or signed URLs.</small></label><label className="field-wide">Audio track label<input value={source.audio ?? ''} placeholder="Japanese" onChange={(e) => setSource({ ...source, audio: e.target.value })} /></label></div>
          <details className="optional-source"><summary>Captions and skip timestamps</summary><div className="settings-fields"><label className="field-wide">Caption URL<input type="url" placeholder="https://…/captions.vtt" value={source.subtitles?.[0]?.url ?? ''} onChange={(e) => setSource({ ...source, subtitles: e.target.value ? [{ label: source.subtitles?.[0]?.label ?? 'English', language: source.subtitles?.[0]?.language ?? 'en', url: e.target.value, type: 'vtt' }] : [] })} /></label><label>Caption label<input value={source.subtitles?.[0]?.label ?? ''} placeholder="English" onChange={(e) => setSource({ ...source, subtitles: [{ label: e.target.value, language: source.subtitles?.[0]?.language ?? 'en', url: source.subtitles?.[0]?.url ?? '', type: 'vtt' }] })} /></label><label>Language code<input value={source.subtitles?.[0]?.language ?? ''} placeholder="en" onChange={(e) => setSource({ ...source, subtitles: [{ label: source.subtitles?.[0]?.label ?? 'English', language: e.target.value, url: source.subtitles?.[0]?.url ?? '', type: 'vtt' }] })} /></label>{(['intro', 'outro'] as const).flatMap((kind) => (['start', 'end'] as const).map((edge) => <label key={`${kind}-${edge}`}>{kind[0].toUpperCase() + kind.slice(1)} {edge} (seconds)<input type="number" min="0" step="1" value={source[kind]?.[edge] ?? ''} onChange={(e) => setSegment(kind, edge, e.target.value)} /></label>))}</div></details>
          {(sourceChanged || editingId) && <div className="form-actions">
            {sourceChanged && <button type="submit" className="button-primary" disabled={busy}>{editingId ? 'Update source' : 'Save source'}</button>}
            {editingId && <button type="button" disabled={busy} onClick={() => { setSource(freshSource()); setEditingId(undefined); }}>Cancel edit</button>}
          </div>}
        </fieldset></form>
        </>}
      </section>
      {!hosted && <section className="settings-card" id="library"><div className="settings-card-heading"><div><h2>Local library</h2></div><p>Index videos from a folder on this PC.</p></div><form className="index-form" onSubmit={indexMedia}><label>Windows media folder<input required disabled={!savedPrefs} value={prefs.directory} placeholder="D:\Anime" onChange={(e) => update('directory', e.target.value)} /></label><label>Optional AniList ID<input type="number" min="1" value={indexAnime} placeholder="Match one series" onChange={(e) => setIndexAnime(e.target.value)} /></label><p className="settings-help">Use an absolute folder path and filenames such as <code>Series Name - 04.mp4</code>. In a mixed folder, tag each series directory with its ID, such as <code>[anilist-1604]</code>.</p><button className="button-primary" disabled={busy || !prefs.directory}>Scan folder</button>{indexResult && <p className="operation-result" role="status">{indexResult}</p>}{unmatched.length > 0 && <details><summary>{unmatched.length} file(s) need matching</summary><ul>{unmatched.map((name) => <li key={name}>{name}</li>)}</ul></details>}</form></section>}
      <section className="settings-card" id="data">
        <div className="settings-card-heading"><div><h2>Data & privacy</h2></div><p>{hosted ? 'Your progress is saved to your account.' : 'Your progress stays in the local app database.'}</p></div>
        <div className="data-action">
          <div><b>Clear watch history</b><p id="history-clear-help">Remove saved episode progress from your history. Hold for one second, or activate twice with the keyboard or a screen reader.</p></div>
          <button type="button" className="button-danger history-clear-button" disabled={busy}
            aria-describedby="history-clear-help" data-holding={holdingHistory || undefined} data-confirming={historyConfirm || undefined}
            style={{ '--history-hold-duration': `${historyHoldDuration}ms` } as React.CSSProperties}
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary || historyHold.current) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setHistoryConfirm(false);
              setHoldingHistory(true);
              historyHold.current = { pointer: event.pointerId, timer: window.setTimeout(() => void clearHistory(), historyHoldDuration) };
            }}
            onPointerMove={event => {
              if (historyHold.current?.pointer !== event.pointerId) return;
              const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
              if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) cancelHistoryHold();
            }}
            onPointerUp={event => { if (historyHold.current?.pointer === event.pointerId) cancelHistoryHold(); }}
            onPointerLeave={event => { if (historyHold.current?.pointer === event.pointerId) cancelHistoryHold(); }}
            onPointerCancel={event => { if (historyHold.current?.pointer === event.pointerId) cancelHistoryHold(); }}
            onLostPointerCapture={event => { if (historyHold.current?.pointer === event.pointerId) cancelHistoryHold(); }}
            onContextMenu={event => { if (historyHold.current) event.preventDefault(); }}
            onClick={event => {
              if (event.detail !== 0 || historyHold.current) return;
              if (historyConfirm) void clearHistory();
              else setHistoryConfirm(true);
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' && event.repeat) event.preventDefault();
              if (event.key === 'Escape') {
                cancelHistoryHold();
                setHistoryConfirm(false);
              }
            }}
            onBlur={() => { cancelHistoryHold(); setHistoryConfirm(false); }}>
            {historyConfirm ? 'Confirm clear history' : 'Hold to clear history'}
          </button>
          <span className="sr-only" role="status">{historyConfirm ? 'Activate the button again to clear your watch history.' : ''}</span>
        </div>
      </section>
      {invitationSection}
      {(prefsChanged || notice) && <div className="settings-footer"><p role="status">{notice}</p>{prefsChanged && <button type="button" className="button-primary" onClick={() => void saveSettings()} disabled={busy}>Save preferences</button>}</div>}
    </div></div>
  </main>;
}

function Toggle({ title, note, value, onChange, disabled = false }: { title: string; note: string; value: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return <label className="toggle-row"><span><b>{title}</b><small>{note}</small></span><input type="checkbox" aria-label={title} checked={value} disabled={disabled} onChange={(event) => onChange(event.target.checked)} /><i aria-hidden="true" /></label>;
}
