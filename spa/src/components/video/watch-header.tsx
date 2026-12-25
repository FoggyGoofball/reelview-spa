'use client';

import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, ExternalLink, Monitor } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DownloadButton } from '@/components/video/download-button';
import { AudioBoostControl } from '@/components/video/audio-boost-control';
import { StreamSourceSelector, type ResolvedStream } from '@/components/video/stream-source-selector';
import type { Video } from '@/lib/data';

export interface WatchHeaderProps {
  video: Video;
  currentSeason: number;
  currentEpisode: number;
  onNext: () => void;
  onPrev: () => void;
  onOpenEpisodes: () => void;
  hasNext: boolean;
  hasPrev: boolean;
  playerUrl: string;
  resolvedStreams?: ResolvedStream[];
  selectedStreamUrl?: string | null;
  /** Original unproxied stream URL (for external playback in VLC, etc.) */
  rawUrl?: string | null;
  onStreamSelect?: (url: string) => void;
  isResolving?: boolean;
  showStreamSelector?: boolean;

}

export function WatchHeader({
  video,
  currentSeason,
  currentEpisode,
  onNext,
  onPrev,
  onOpenEpisodes,
  hasNext,
  hasPrev,
  playerUrl,
  resolvedStreams = [],
  selectedStreamUrl = null,
  rawUrl = null,
  onStreamSelect,
  isResolving = false,
  showStreamSelector = false,
}: WatchHeaderProps) {
  const navigate = useNavigate();
  const isSeries = video.media_type === 'tv' || video.media_type === 'anime';

  const handleGoBack = () => {
    const state = (window.history.state && window.history.state.usr) || {};
    const fromPath = typeof state.from === 'string' ? state.from : '';
    const detailFallback = video && video.id ? `/media/${video.media_type}/${video.id}` : '';
    const isSeries = video.media_type === 'tv' || video.media_type === 'anime';

    if (fromPath && fromPath.startsWith('/media/')) {
      navigate(fromPath);
      return;
    }
    if (isSeries && detailFallback && fromPath !== '/') {
      navigate(detailFallback);
      return;
    }
    if (
      fromPath &&
      (fromPath === '/' ||
        fromPath.startsWith('/history') ||
        fromPath.startsWith('/tv') ||
        fromPath.startsWith('/anime') ||
        fromPath.startsWith('/movies'))
    ) {
      navigate(fromPath);
      return;
    }
    if (detailFallback) {
      navigate(detailFallback);
      return;
    }
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

  return (
    <header className="absolute top-0 left-0 right-0 z-50 bg-gradient-to-b from-black/90 to-transparent p-2 sm:p-3 lg:p-4 text-white">
      <div className="flex flex-col gap-2 sm:gap-3">
        {/* Top Row: Back + Title + Controls */}
        <div className="flex items-center justify-between gap-2 min-h-[40px]">
          {/* Back Button */}
          <Button
            variant="outline"
            size="icon"
            onClick={handleGoBack}
            className="rounded-full flex-shrink-0 h-8 w-8 sm:h-10 sm:w-10"
            aria-label="Go back"
          >
            <ChevronLeft className="h-4 w-4 sm:h-5 sm:w-5" />
          </Button>

          {/* Title - Flexible, truncates if needed */}
          <div className="flex-1 min-w-0 px-2">
            <h1 className="text-sm sm:text-base lg:text-lg font-bold text-white truncate">{video.title}</h1>
            {isSeries && (
              <p className="text-xs sm:text-sm text-gray-300 truncate">
                S{currentSeason}E{currentEpisode}
              </p>
            )}
          </div>

          {/* Stream Action Buttons (Open in VLC / Download) */}
          <div className="flex items-center gap-1 flex-shrink-0">
            {playerUrl && /^https?:\/\//i.test(playerUrl) && (
              <a
                href={playerUrl}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                data-allow-external="true"
                onClick={(e) => {
                  const api = (window as any).electronDownload;
                  if (api && typeof api.openExternal === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    api.openExternal(playerUrl);
                    return;
                  }
                  const capBrowser = (window as any).Capacitor?.Plugins?.ExternalBrowser;
                  if (capBrowser && typeof capBrowser.open === 'function') {
                    e.preventDefault();
                    e.stopPropagation();
                    capBrowser.open({ url: playerUrl });
                    return;
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-blue-700/80 text-white hover:bg-blue-600 transition-colors"
                title="Open video in default browser (no referrer)"
                aria-label="Open video in default browser"
              >
                <ExternalLink className="h-3 w-3" />
                <span className="hidden sm:inline">Browser</span>
              </a>
            )}
            {rawUrl && (
              <a
                href={`vlc://${rawUrl}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-green-700/80 text-white hover:bg-green-600 transition-colors"
                title="Open stream in VLC media player (vlc:// protocol)"
              >
                <ExternalLink className="h-3 w-3" />
                <span className="hidden sm:inline">VLC</span>
              </a>
            )}
            <AudioBoostControl />
            <DownloadButton />
          </div>
        </div>

        {/* Bottom Row: Series Controls - Always visible inline, never wraps to hamburger menu */}
        {isSeries && (
          <div className="flex items-center justify-end gap-1 sm:gap-2 flex-wrap">
            <Button
              size="xs"
              variant="outline"
              onClick={(e) => { e.stopPropagation(); onPrev(); }}
              disabled={!hasPrev}
              aria-label="Previous episode"
              className="text-xs py-1 px-2 h-7 sm:h-8"
            >
              <ChevronLeft className="h-3 w-3 sm:h-4 sm:w-4" />
              <span className="hidden sm:inline ml-1">Prev</span>
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={(e) => { e.stopPropagation(); onOpenEpisodes(); }}
              aria-label="Select episode"
              className="text-xs py-1 px-2 h-7 sm:h-8 whitespace-nowrap"
            >
              Episodes
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={(e) => { e.stopPropagation(); onNext(); }}
              disabled={!hasNext}
              aria-label="Next episode"
              className="text-xs py-1 px-2 h-7 sm:h-8"
            >
              <span className="hidden sm:inline mr-1">Next</span>
              <ChevronRight className="h-3 w-3 sm:h-4 sm:w-4" />
            </Button>
            {showStreamSelector && (
              <StreamSourceSelector
                sources={resolvedStreams}
                selectedUrl={selectedStreamUrl}
                onSelect={(url) => onStreamSelect?.(url)}
                isResolving={isResolving}
              />
            )}
          </div>
        )}
      </div>
    </header>
  );
}
