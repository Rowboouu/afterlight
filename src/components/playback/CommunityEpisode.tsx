'use client';

import Image from 'next/image';
import { Play } from 'lucide-react';
import { useState } from 'react';
import { flixCloudEmbedUrl } from '@/lib/community-embed';

const MEGAPLAY_EPISODE_URL = /^https:\/\/megaplay\.buzz\/stream\/s-2\/\d+\/(?:sub|dub)$/;

export function CommunityEpisode({ url, title, autoplay, artwork, onStart }: {
  url: string;
  title: string;
  autoplay: boolean;
  artwork?: string;
  onStart: () => void;
}) {
  const [started, setStarted] = useState(false);
  const isMegaPlay = MEGAPLAY_EPISODE_URL.test(url);
  const flixCloudUrl = flixCloudEmbedUrl(url);
  if (!isMegaPlay && !flixCloudUrl) {
    return <div className="video-message" role="status">This community episode link is unsupported.</div>;
  }

  if (!autoplay && !started) return (
    <button type="button" aria-label={`Play ${title}`} onClick={() => { setStarted(true); onStart(); }}
      className="group absolute inset-0 grid size-full place-items-center bg-[var(--panel)] text-[var(--accent-foreground)] focus-visible:outline-offset-[-4px]">
      {artwork && <Image src={artwork} alt="" fill sizes="(max-width: 1024px) 100vw, 70vw" className="pointer-events-none object-cover opacity-70" />}
      <span className="relative grid size-14 place-items-center rounded-full bg-[var(--accent)] shadow-lg motion-safe:transition-transform motion-safe:group-hover:scale-105">
        <Play size={24} fill="currentColor" aria-hidden="true" />
      </span>
    </button>
  );

  return (
    <iframe
      title={title}
      src={flixCloudUrl?.toString() ?? url}
      className="absolute inset-0 size-full border-0"
      referrerPolicy={isMegaPlay ? 'strict-origin-when-cross-origin' : 'no-referrer'}
      sandbox={isMegaPlay ? undefined : 'allow-scripts allow-same-origin allow-presentation'}
      allow={flixCloudUrl && autoplay ? 'fullscreen; picture-in-picture; autoplay' : 'fullscreen; picture-in-picture'}
      allowFullScreen
    />
  );
}
