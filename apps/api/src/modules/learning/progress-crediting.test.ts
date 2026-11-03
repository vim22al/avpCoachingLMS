import { describe, expect, it } from 'vitest';
import {
  creditProgress,
  DEFAULT_CREDIT_RULES,
  meetsCompletionThreshold,
  progressPercent,
  watchedPercent,
  type ProgressState,
} from './progress-crediting.js';

const T0 = new Date('2026-11-01T10:00:00.000Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

const fresh: ProgressState = {
  positionSeconds: 0,
  furthestSeconds: 0,
  watchedSeconds: 0,
  lastHeartbeatAt: null,
  completed: false,
};

function recorded(outcome: ReturnType<typeof creditProgress>) {
  if (!outcome.recorded) throw new Error('expected the report to be recorded');
  return outcome;
}

describe('creditProgress', () => {
  it('uses the first report as the baseline and credits nothing', () => {
    const out = recorded(creditProgress(fresh, { positionSeconds: 30, playing: true }, 600, T0));
    expect(out.creditedSeconds).toBe(0);
    expect(out.next).toMatchObject({ positionSeconds: 30, furthestSeconds: 30, watchedSeconds: 0 });
    expect(out.next.lastHeartbeatAt).toEqual(T0);
  });

  it('credits normal playback in full', () => {
    const state = { ...fresh, positionSeconds: 30, lastHeartbeatAt: T0 };
    const out = recorded(
      creditProgress(state, { positionSeconds: 45, playing: true }, 600, at(15)),
    );
    expect(out.creditedSeconds).toBe(15);
    expect(out.next.watchedSeconds).toBe(15);
  });

  it('never credits more than wall-clock time × the max playback rate', () => {
    const state = { ...fresh, positionSeconds: 0, lastHeartbeatAt: T0 };
    // 15 s later the player claims 10 minutes in (a seek): at most 15 × 2 = 30 s count.
    const out = recorded(
      creditProgress(state, { positionSeconds: 600, playing: true }, 1200, at(15)),
    );
    expect(out.creditedSeconds).toBe(30);
    expect(out.next.positionSeconds).toBe(600);
    expect(out.next.furthestSeconds).toBe(600);
  });

  it('caps one report at MAX_CREDIT_PER_REPORT however long the gap was', () => {
    const state = { ...fresh, lastHeartbeatAt: T0 };
    const out = recorded(
      creditProgress(state, { positionSeconds: 3000, playing: true }, 3600, at(3600)),
    );
    expect(out.creditedSeconds).toBe(DEFAULT_CREDIT_RULES.maxCreditPerReportSeconds);
  });

  it('credits nothing for time spent paused or for seeking back', () => {
    const state = {
      ...fresh,
      positionSeconds: 100,
      furthestSeconds: 100,
      watchedSeconds: 90,
      lastHeartbeatAt: T0,
    };
    const paused = recorded(
      creditProgress(state, { positionSeconds: 100, playing: false }, 600, at(600)),
    );
    expect(paused.creditedSeconds).toBe(0);
    const back = recorded(
      creditProgress(state, { positionSeconds: 20, playing: true }, 600, at(30)),
    );
    expect(back.creditedSeconds).toBe(0);
    expect(back.next).toMatchObject({ positionSeconds: 20, furthestSeconds: 100 });
  });

  it('clamps the position and the watched time to the duration', () => {
    const state = {
      ...fresh,
      positionSeconds: 590,
      furthestSeconds: 590,
      watchedSeconds: 595,
      lastHeartbeatAt: T0,
    };
    const out = recorded(
      creditProgress(state, { positionSeconds: 9999, playing: true }, 600, at(15)),
    );
    expect(out.next.positionSeconds).toBe(600);
    expect(out.next.watchedSeconds).toBe(600);
    expect(out.creditedSeconds).toBe(5);
  });

  it('rounds fractional positions down', () => {
    const state = { ...fresh, positionSeconds: 10, lastHeartbeatAt: T0 };
    const out = recorded(
      creditProgress(state, { positionSeconds: 24.9, playing: true }, 600, at(15)),
    );
    expect(out.next.positionSeconds).toBe(24);
    expect(out.creditedSeconds).toBe(14);
  });

  it('ignores reports closer than the minimum interval (and a clock that went back)', () => {
    const state = { ...fresh, positionSeconds: 10, lastHeartbeatAt: T0 };
    expect(creditProgress(state, { positionSeconds: 14, playing: true }, 600, at(4.9))).toEqual({
      recorded: false,
    });
    expect(creditProgress(state, { positionSeconds: 14, playing: true }, 600, at(-60))).toEqual({
      recorded: false,
    });
    expect(creditProgress(state, { positionSeconds: 15, playing: true }, 600, at(5)).recorded).toBe(
      true,
    );
  });

  it('completes exactly when watched time reaches the threshold, once', () => {
    const state = { ...fresh, positionSeconds: 500, watchedSeconds: 530, lastHeartbeatAt: T0 };
    // 90 % of 600 = 540 watched seconds.
    const below = recorded(
      creditProgress(state, { positionSeconds: 509, playing: true }, 600, at(15)),
    );
    expect(below.next.watchedSeconds).toBe(539);
    expect(below.next.completed).toBe(false);
    const reached = recorded(
      creditProgress(state, { positionSeconds: 510, playing: true }, 600, at(15)),
    );
    expect(reached.next.completed).toBe(true);
    expect(reached.justCompleted).toBe(true);

    const again = recorded(
      creditProgress(
        { ...reached.next, positionSeconds: 0 },
        { positionSeconds: 0, playing: true },
        600,
        at(60),
      ),
    );
    expect(again.next.completed).toBe(true);
    expect(again.justCompleted).toBe(false);
  });

  it('honours a configured threshold', () => {
    const state = { ...fresh, positionSeconds: 0, watchedSeconds: 290, lastHeartbeatAt: T0 };
    const out = recorded(
      creditProgress(state, { positionSeconds: 10, playing: true }, 600, at(15), {
        ...DEFAULT_CREDIT_RULES,
        completionThresholdPercent: 50,
      }),
    );
    expect(out.next.completed).toBe(true);
  });

  it('never completes or clamps when the duration is unknown', () => {
    const state = { ...fresh, positionSeconds: 0, lastHeartbeatAt: T0 };
    const out = recorded(
      creditProgress(state, { positionSeconds: 20_000, playing: true }, null, at(300)),
    );
    expect(out.next.positionSeconds).toBe(20_000);
    expect(out.creditedSeconds).toBe(300);
    expect(out.next.completed).toBe(false);
  });
});

describe('percentages', () => {
  it('rounds course progress down so 100 means everything is done', () => {
    expect(progressPercent(0, 0)).toBe(0);
    expect(progressPercent(2, 3)).toBe(66);
    expect(progressPercent(199, 200)).toBe(99);
    expect(progressPercent(3, 3)).toBe(100);
  });

  it('reports watched share and threshold checks', () => {
    expect(watchedPercent(300, 600)).toBe(50);
    expect(watchedPercent(700, 600)).toBe(100);
    expect(watchedPercent(10, null)).toBeNull();
    expect(meetsCompletionThreshold(540, 600, 90)).toBe(true);
    expect(meetsCompletionThreshold(539, 600, 90)).toBe(false);
    expect(meetsCompletionThreshold(10, 0, 90)).toBe(false);
  });
});
