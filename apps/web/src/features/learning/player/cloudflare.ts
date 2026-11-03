import { loadScript } from './load-script';
import { createEmitter, type PlayerAdapter } from './types';

// Cloudflare Stream Player API, as documented at
// https://developers.cloudflare.com/stream/viewing-videos/using-the-stream-player/using-the-player-api/
// (checked 2026-11-01): load https://embed.cloudflarestream.com/embed/sdk.latest.js, then
// `Stream(iframeElement)` returns a player for an existing Stream iframe. It exposes
// `currentTime` (seconds; setting it seeks), read-only `paused`, `play()`/`pause()`, and the
// standard media events via `addEventListener` ('play', 'playing', 'pause', 'ended',
// 'timeupdate', …). The start position is passed as the iframe's documented `startTime`
// query parameter instead (see LessonVideo), so nothing depends on SDK start-up timing.

export const CLOUDFLARE_SDK_SRC = 'https://embed.cloudflarestream.com/embed/sdk.latest.js';

export interface StreamPlayer {
  currentTime: number;
  readonly paused?: boolean;
  addEventListener(event: string, listener: () => void): void;
  removeEventListener?(event: string, listener: () => void): void;
}

declare global {
  interface Window {
    Stream?: (iframe: HTMLIFrameElement) => StreamPlayer;
  }
}

async function loadStreamSdk(): Promise<NonNullable<Window['Stream']>> {
  if (!window.Stream) await loadScript(CLOUDFLARE_SDK_SRC);
  if (!window.Stream) throw new Error('Cloudflare Stream player SDK missing');
  return window.Stream;
}

/** Attaches to a rendered Stream iframe (its `src` is the playback `iframeUrl`). */
export async function createCloudflareAdapter(
  iframe: HTMLIFrameElement,
  startSeconds: number,
): Promise<PlayerAdapter> {
  const Stream = await loadStreamSdk();
  const player = Stream(iframe);

  const time = createEmitter<number>();
  const playPause = createEmitter<boolean>();
  let playing = false;
  let lastTime = startSeconds;
  let destroyed = false;

  const readTime = () => {
    if (!destroyed) {
      // Typed as a number, but the SDK may report nothing before the player is ready.
      const value: unknown = player.currentTime;
      // Before metadata loads the SDK reports 0; keep the start position until it moves.
      if (typeof value === 'number' && Number.isFinite(value) && (value > 0 || playing))
        lastTime = value;
    }
    return lastTime;
  };

  const setPlaying = (next: boolean) => {
    if (next === playing) return;
    playing = next;
    playPause.emit(next);
  };

  const handlers: Record<string, () => void> = {
    play: () => setPlaying(true),
    playing: () => setPlaying(true),
    pause: () => setPlaying(false),
    ended: () => setPlaying(false),
    timeupdate: () => time.emit(readTime()),
  };
  for (const [event, handler] of Object.entries(handlers)) {
    player.addEventListener(event, handler);
  }

  return {
    getCurrentTime: readTime,
    isPlaying: () => playing,
    seekTo: (seconds) => {
      lastTime = seconds;
      player.currentTime = seconds;
    },
    onTimeUpdate: time.on,
    onPlayPause: playPause.on,
    destroy: () => {
      readTime();
      destroyed = true;
      for (const [event, handler] of Object.entries(handlers)) {
        player.removeEventListener?.(event, handler);
      }
      time.clear();
      playPause.clear();
    },
  };
}

/** The iframe URL with Cloudflare's documented `startTime` (seconds) and `autoplay` flags. */
export function cloudflareIframeSrc(
  iframeUrl: string,
  startSeconds: number,
  autoplay: boolean,
): string {
  let url: URL;
  try {
    url = new URL(iframeUrl);
  } catch {
    return iframeUrl;
  }
  const start = Math.floor(startSeconds);
  if (start > 0) url.searchParams.set('startTime', String(start));
  // The docs say to include the flag only when wanted (never `autoplay=false`).
  if (autoplay) url.searchParams.set('autoplay', 'true');
  return url.toString();
}
