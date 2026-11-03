import { createEmitter, type PlayerAdapter } from './types';

/** Length of the fake timeline when the lesson has no known duration. */
export const MOCK_DEFAULT_DURATION_SECONDS = 10 * 60;
const TICK_MS = 1000;

export interface MockPlayerAdapter extends PlayerAdapter {
  play(): void;
  pause(): void;
  readonly durationSeconds: number;
}

/**
 * A fake player for development and tests (`provider: 'mock'`, where no video exists): a
 * timeline that advances one second per real second while "playing", so progress reports,
 * resume and completion can be exercised end to end.
 */
export function createMockAdapter(
  durationSeconds: number | null,
  startSeconds: number,
): MockPlayerAdapter {
  const duration =
    durationSeconds && durationSeconds > 0 ? durationSeconds : MOCK_DEFAULT_DURATION_SECONDS;
  const time = createEmitter<number>();
  const playPause = createEmitter<boolean>();
  let position = Math.min(Math.max(0, startSeconds), duration);
  let timer: ReturnType<typeof setInterval> | undefined;

  const stop = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };

  const adapter: MockPlayerAdapter = {
    durationSeconds: duration,
    getCurrentTime: () => position,
    isPlaying: () => timer !== undefined,
    seekTo: (seconds) => {
      position = Math.min(Math.max(0, seconds), duration);
      time.emit(position);
    },
    onTimeUpdate: time.on,
    onPlayPause: playPause.on,
    play: () => {
      if (timer !== undefined) return;
      if (position >= duration) position = 0;
      timer = setInterval(() => {
        position = Math.min(position + 1, duration);
        time.emit(position);
        if (position >= duration) adapter.pause();
      }, TICK_MS);
      playPause.emit(true);
    },
    pause: () => {
      if (timer === undefined) return;
      stop();
      playPause.emit(false);
    },
    destroy: () => {
      stop();
      time.clear();
      playPause.clear();
    },
  };
  return adapter;
}
