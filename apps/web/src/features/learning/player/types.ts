/**
 * What the lesson page needs from a video player, whatever the provider: the position, play /
 * pause and time events (for progress reports) and seeking. One adapter per provider:
 * YouTube (IFrame Player API), Cloudflare Stream (its Player SDK) and a mock timeline for
 * development (`provider: 'mock'`).
 */
export interface PlayerAdapter {
  /** Seconds from the start; the last known value once the player is gone. */
  getCurrentTime(): number;
  isPlaying(): boolean;
  seekTo(seconds: number): void;
  /** Called as playback advances (roughly every second). Returns an unsubscribe function. */
  onTimeUpdate(listener: (seconds: number) => void): () => void;
  /** Called with true when playback starts and false on pause or end. */
  onPlayPause(listener: (playing: boolean) => void): () => void;
  /** Stops timers and listeners. The adapter must not be used afterwards. */
  destroy(): void;
}

/** A tiny listener list shared by the adapters. */
export function createEmitter<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    on: (listener: (value: T) => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit: (value: T): void => {
      for (const listener of [...listeners]) listener(value);
    },
    clear: (): void => {
      listeners.clear();
    },
  };
}
