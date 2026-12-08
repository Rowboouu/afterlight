'use client';

import { useEffect, useRef } from 'react';

type YouTubePlayerState = {
  PLAYING: number;
  PAUSED: number;
  ENDED: number;
};

type YouTubePlayer = {
  destroy: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setPlaybackRate: (rate: number) => void;
};

type PlayerEvent = { target: YouTubePlayer; data: number };
type PlayerOptions = {
  height: string;
  width: string;
  videoId: string;
  playerVars: Record<string, string | number>;
  events: {
    onReady: (event: PlayerEvent) => void;
    onStateChange: (event: PlayerEvent) => void;
    onError: () => void;
  };
};

type YouTubeApi = {
  Player: new (element: HTMLElement, options: PlayerOptions) => YouTubePlayer;
  PlayerState: YouTubePlayerState;
};

declare global {
  interface Window {
    YT?: YouTubeApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
let apiPromise: Promise<YouTubeApi | null> | null = null;

function loadYouTubeApi(): Promise<YouTubeApi | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;

  apiPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (api: YouTubeApi | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      resolve(api);
    };
    const previousReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previousReady?.();
      finish(window.YT?.Player ? window.YT : null);
    };
    const timeout = window.setTimeout(() => finish(null), 10000);
    if (!document.querySelector('script[data-youtube-iframe-api]')) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.dataset.youtubeIframeApi = 'true';
      script.onerror = () => finish(null);
      document.head.appendChild(script);
    }
  });
  return apiPromise;
}

export type YouTubeEpisodeProps = {
  videoId: string;
  title: string;
  autoplay: boolean;
  speed: number;
  resume: number;
  onSave: (position: number, duration: number) => void;
  onEnded: () => void;
  onError: () => void;
};

export default function YouTubeEpisode({ videoId, title, autoplay, speed, resume, onSave, onEnded, onError }: YouTubeEpisodeProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const callbacksRef = useRef({ onSave, onEnded, onError });

  useEffect(() => { callbacksRef.current = { onSave, onEnded, onError }; }, [onSave, onEnded, onError]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.replaceChildren();
    if (!VIDEO_ID.test(videoId)) {
      callbacksRef.current.onError();
      return;
    }

    let disposed = false;
    let player: YouTubePlayer | null = null;
    let started = false;
    const save = () => {
      if (!player || !started) return;
      const position = player.getCurrentTime();
      const duration = player.getDuration();
      if (Number.isFinite(position) && Number.isFinite(duration) && duration > 0) callbacksRef.current.onSave(position, duration);
    };
    const frame = document.createElement('iframe');
    const url = new URL(`https://www.youtube.com/embed/${videoId}`);
    url.search = new URLSearchParams({
      controls: '1', playsinline: '1', enablejsapi: '1', fs: '1', origin: location.origin,
      autoplay: autoplay ? '1' : '0', start: String(Math.max(0, Math.floor(resume))),
    }).toString();
    frame.title = title;
    frame.src = url.href;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.allowFullscreen = true;
    frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0';
    host.replaceChildren(frame);

    const timer = window.setInterval(save, 15000);
    const pageHide = () => save();
    window.addEventListener('pagehide', pageHide);

    void loadYouTubeApi().then((api) => {
      if (disposed || !api?.Player) return;
      try {
        player = new api.Player(frame, {
          width: '100%', height: '100%', videoId,
          playerVars: { origin: location.origin },
          events: {
            onReady: ({ target }) => {
              if (disposed) { target.destroy(); return; }
              if (Number.isFinite(speed) && speed > 0) target.setPlaybackRate(speed);
            },
            onStateChange: ({ data }) => {
              if (data === api.PlayerState.PLAYING) started = true;
              if (data === api.PlayerState.PAUSED || data === api.PlayerState.ENDED) save();
              if (data === api.PlayerState.ENDED) callbacksRef.current.onEnded();
            },
            onError: () => callbacksRef.current.onError(),
          },
        });
      } catch { /* Native iframe controls remain available. */ }
    });

    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('pagehide', pageHide);
      save();
      player?.destroy();
      player = null;
      frame.remove();
    };
  }, [videoId, title, autoplay, speed, resume]);

  return <div ref={hostRef} title={title} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />;
}
