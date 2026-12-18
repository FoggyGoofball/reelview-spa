'use client';

import { useEffect, useState } from 'react';
import type { Video } from '@/lib/data';
import { saveWatchProgress } from '@/lib/client-api';

interface VidlinkPlayerProps {
  video: Video;
  playerUrl: string;
  season?: number;
  episode?: number;
}

export function VidlinkPlayer({ video, playerUrl, season, episode }: VidlinkPlayerProps) {
  const [reloadCount, setReloadCount] = useState(0);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [showRetry, setShowRetry] = useState(false);

  useEffect(() => {
    setReloadCount(0);
    setFrameLoaded(false);
    setShowRetry(false);
  }, [playerUrl]);

  useEffect(() => {
    if (!video || !playerUrl || frameLoaded) return;
    const autoRetry =
      reloadCount === 0
        ? setTimeout(() => {
            setReloadCount((c) => (c === 0 ? 1 : c));
          }, 3000)
        : null;
    const showBtn = setTimeout(() => setShowRetry(true), 8000);
    return () => {
      if (autoRetry) clearTimeout(autoRetry);
      clearTimeout(showBtn);
    };
  }, [video, playerUrl, reloadCount, frameLoaded]);

  useEffect(() => {
    if (!video) return;
    const interval = setInterval(() => {
      saveWatchProgress({
        id: video.id,
        mal_id: video.mal_id,
        type: video.media_type,
        title: video.title,
        poster_path: video.poster_path,
        progress: { watched: Math.random() * 3600, duration: 3600 },
        last_season_watched: String(season),
        last_episode_watched: String(episode),
        last_updated: Date.now(),
        rating: video.rating,
        seasons: video.seasons,
        episodes: video.episodes,
      });
    }, 15000);
    return () => clearInterval(interval);
  }, [video, season, episode]);

  if (!video || !playerUrl) {
    return <div className="h-full w-full bg-black flex justify-center items-center text-white">Loading Player...</div>;
  }

  const referrerPolicy = (playerUrl.includes('vixsrc.to') || playerUrl.includes('xpass.top')) ? 'origin' : 'no-referrer';

  return (
    <div className="relative h-full w-full bg-black">
      <iframe
        key={`${playerUrl}::${reloadCount}`}
        title="Video Player"
        src={playerUrl}
        allowFullScreen
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
        className="h-full w-full border-none bg-black"
        style={{ backgroundColor: '#000000', colorScheme: 'dark' }}
        referrerPolicy={referrerPolicy}
        onLoad={() => {
          setFrameLoaded(true);
          setShowRetry(false);
        }}
        onError={() => setShowRetry(true)}
      />
      {!frameLoaded && showRetry && (
        <div className="pointer-events-auto absolute bottom-6 right-6 z-40 flex items-center gap-2 rounded-md bg-black/85 px-3 py-2 text-xs text-white border border-white/15">
          <span>Player frame stalled?</span>
          <button
            type="button"
            onClick={() => {
              setFrameLoaded(false);
              setShowRetry(false);
              setReloadCount((c) => c + 1);
            }}
            className="rounded bg-white/15 px-2.5 py-1 font-medium hover:bg-white/25"
          >
            Reload Player
          </button>
        </div>
      )}
    </div>
  );
}
