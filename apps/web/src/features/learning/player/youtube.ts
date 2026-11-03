import { loadScript } from './load-script';
import { createEmitter, type PlayerAdapter } from './types';

// YouTube IFrame Player API (developers.google.com/youtube/iframe_api_reference): the script
// at https://www.youtube.com/iframe_api calls `window.onYouTubeIframeAPIReady` once `YT.Player`
// exists. The player is created on the privacy-enhanced youtube-nocookie.com host
// (ARCHITECTURE.md §5.2). The API has no time event, so the position is polled while playing.

export const YOUTUBE_API_SRC = 'https://www.youtube.com/iframe_api';
const YOUTUBE_HOST = 'https://www.youtube-nocookie.com';
const POLL_MS = 1000;

/** YT.PlayerState values. */
const STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 } as const;

export interface YouTubePlayer {
  getCurrentTime(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getIframe(): HTMLIFrameElement;
  destroy(): void;
}

export interface YouTubePlayerOptions {
  host: string;
  videoId: string;
  width: string;
  height: string;
  playerVars: Record<string, string | number>;
  events: {
    onReady: () => void;
    onStateChange: (event: { data: number }) => void;
    onError?: (event: { data: number }) => void;
  };
}

export interface YouTubeNamespace {
  Player: new (element: HTMLElement, options: YouTubePlayerOptions) => YouTubePlayer;
}

declare global {
  interface Window {
    YT?: YouTubeNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiReady: Promise<YouTubeNamespace> | null = null;

function loadYouTubeApi(): Promise<YouTubeNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiReady) return apiReady;
  apiReady = new Promise<YouTubeNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT?.Player) resolve(window.YT);
      else reject(new Error('YouTube player API missing'));
    };
    loadScript(YOUTUBE_API_SRC).catch((error: unknown) => {
      window.onYouTubeIframeAPIReady = previous;
      reject(error instanceof Error ? error : new Error('YouTube player API failed to load'));
    });
  });
  apiReady.catch(() => {
    apiReady = null;
  });
  return apiReady;
}

export interface YouTubeAdapterOptions {
  videoId: string;
  startSeconds: number;
  /** Accessible name of the player's iframe. */
  title: string;
}

/** Builds the player inside `host` (an empty element React does not render children into). */
export async function createYouTubeAdapter(
  host: HTMLElement,
  { videoId, startSeconds, title }: YouTubeAdapterOptions,
): Promise<PlayerAdapter> {
  const YT = await loadYouTubeApi();
  const target = document.createElement('div');
  host.append(target);

  const time = createEmitter<number>();
  const playPause = createEmitter<boolean>();
  let player: YouTubePlayer | null = null;
  let playing = false;
  let lastTime = startSeconds;
  let poll: ReturnType<typeof setInterval> | undefined;

  const readTime = () => {
    try {
      const value = player?.getCurrentTime();
      if (typeof value === 'number' && Number.isFinite(value)) lastTime = value;
    } catch {
      // The player is being torn down; keep the last known position.
    }
    return lastTime;
  };

  const stopPolling = () => {
    if (poll !== undefined) clearInterval(poll);
    poll = undefined;
  };

  const setPlaying = (next: boolean) => {
    if (next === playing) return;
    playing = next;
    stopPolling();
    if (next) poll = setInterval(() => time.emit(readTime()), POLL_MS);
    time.emit(readTime());
    playPause.emit(next);
  };

  const adapter: PlayerAdapter = {
    getCurrentTime: readTime,
    isPlaying: () => playing,
    seekTo: (seconds) => {
      lastTime = seconds;
      player?.seekTo(seconds, true);
    },
    onTimeUpdate: time.on,
    onPlayPause: playPause.on,
    destroy: () => {
      readTime();
      stopPolling();
      time.clear();
      playPause.clear();
      try {
        player?.destroy();
      } catch {
        // Already gone.
      }
      player = null;
      target.remove();
    },
  };

  return new Promise<PlayerAdapter>((resolve) => {
    player = new YT.Player(target, {
      host: YOUTUBE_HOST,
      videoId,
      width: '100%',
      height: '100%',
      playerVars: {
        start: Math.max(0, Math.floor(startSeconds)),
        rel: 0,
        playsinline: 1,
        origin: window.location.origin,
      },
      events: {
        onReady: () => {
          try {
            player?.getIframe().setAttribute('title', title);
          } catch {
            // Cosmetic only.
          }
          resolve(adapter);
        },
        onStateChange: ({ data }) => {
          // Buffering keeps the "playing" state so a stall doesn't send a pause report.
          if (data === STATE.PLAYING) setPlaying(true);
          else if (data === STATE.PAUSED || data === STATE.ENDED) setPlaying(false);
        },
      },
    });
  });
}
