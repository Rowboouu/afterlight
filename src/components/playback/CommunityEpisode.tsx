const MEGAPLAY_EPISODE_URL = /^https:\/\/megaplay\.buzz\/stream\/s-2\/\d+\/(?:sub|dub)$/;

export function CommunityEpisode({ url, title }: { url: string; title: string }) {
  if (!MEGAPLAY_EPISODE_URL.test(url)) {
    return <div className="video-message" role="status">This community episode link is unsupported.</div>;
  }

  return (
    <iframe
      title={title}
      src={url}
      className="absolute inset-0 size-full border-0"
      referrerPolicy="strict-origin-when-cross-origin"
      allow="fullscreen; picture-in-picture"
      allowFullScreen
    />
  );
}
