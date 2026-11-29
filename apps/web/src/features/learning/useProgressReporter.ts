import type { LessonProgressResponse } from '@avp/shared';
import { PROGRESS_HEARTBEAT_INTERVAL_SECONDS } from '@avp/shared';
import { useEffect, useRef } from 'react';
import { getCsrfToken, isApiError } from '../../lib/api-client';
import { reportProgress, sendProgressBeacon } from './api';
import type { PlayerAdapter } from './player/types';

export const HEARTBEAT_INTERVAL_MS = PROGRESS_HEARTBEAT_INTERVAL_SECONDS * 1000;

interface ProgressReporterOptions {
  lessonId: string;
  adapter: PlayerAdapter | null;
  /** Only enrolled students report; visitors and admin previews never do. */
  enabled: boolean;
  onReport?: (result: LessonProgressResponse) => void;
}

/**
 * Reports the player's position (docs/PRD.md §4.8): once when playback starts (or when reporting
 * starts while it already plays), every 15 s while playing, on pause/end, when the lesson
 * changes, and with `navigator.sendBeacon` when the page is hidden or unloaded. The server
 * decides what counts as watched; the client only says where the player is.
 */
export function useProgressReporter({
  lessonId,
  adapter,
  enabled,
  onReport,
}: ProgressReporterOptions): void {
  const onReportRef = useRef(onReport);
  useEffect(() => {
    onReportRef.current = onReport;
  });

  // sendBeacon has to be called synchronously while the page goes away, so the CSRF token is
  // fetched ahead of time.
  const tokenRef = useRef<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    getCsrfToken().then(
      (token) => {
        if (active) tokenRef.current = token;
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [enabled]);

  useEffect(() => {
    if (!adapter || !enabled) return;
    let refused = false;
    // Playback happened since the last report (so a report has something to say).
    let dirty = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    const position = () => Math.max(0, Math.floor(adapter.getCurrentTime()));

    const send = (playing: boolean, keepalive = false) => {
      if (refused) return;
      dirty = false;
      reportProgress(lessonId, { positionSeconds: position(), playing }, { keepalive }).then(
        (result) => onReportRef.current?.(result),
        (error: unknown) => {
          // Signed out or access ended: stop reporting for this lesson.
          if (isApiError(error) && (error.status === 401 || error.status === 403)) {
            refused = true;
            stopTimer();
          }
        },
      );
    };

    const stopTimer = () => {
      if (timer !== undefined) clearInterval(timer);
      timer = undefined;
    };

    const beacon = (playing: boolean) => {
      if (refused || !(dirty || adapter.isPlaying())) return;
      const input = { positionSeconds: position(), playing };
      const token = tokenRef.current;
      if (token && sendProgressBeacon(lessonId, input, token)) {
        dirty = false;
        return;
      }
      send(playing, true);
    };

    const startReporting = () => {
      send(true);
      stopTimer();
      timer = setInterval(() => send(true), HEARTBEAT_INTERVAL_MS);
    };

    const offPlayPause = adapter.onPlayPause((playing) => {
      if (playing) {
        startReporting();
      } else {
        stopTimer();
        send(false);
      }
    });
    const offTime = adapter.onTimeUpdate(() => {
      if (adapter.isPlaying()) dirty = true;
    });
    // Reporting switched on, or a new player took over (e.g. reloaded with a renewed token and
    // autoplaying), while the video was already playing: no play event is coming for it.
    if (adapter.isPlaying()) startReporting();

    const onVisibilityChange = () => {
      // The video may keep playing in a background tab, so say so.
      if (document.visibilityState === 'hidden') beacon(adapter.isPlaying());
    };
    const onPageHide = () => beacon(false);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      offPlayPause();
      offTime();
      stopTimer();
      // Leaving the lesson (or the player reloading): one last report of where it stopped.
      if (dirty || adapter.isPlaying()) send(false);
    };
  }, [adapter, enabled, lessonId]);
}
