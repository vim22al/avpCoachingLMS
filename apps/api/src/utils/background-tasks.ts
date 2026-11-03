import type { Logger } from 'pino';

const pending = new Set<Promise<void>>();

/**
 * Runs work after the response has been sent. Used where response timing must not reveal what
 * the work found (forgot-password / device-reset: known and unknown emails answer equally fast).
 * Failures are logged, never thrown. The process waits for pending tasks on shutdown.
 */
export function runInBackground(logger: Logger, name: string, work: () => Promise<void>): void {
  const task: Promise<void> = Promise.resolve()
    .then(work)
    .catch((err: unknown) => {
      logger.error({ err, task: name }, 'Background task failed');
    })
    .finally(() => {
      pending.delete(task);
    });
  pending.add(task);
}

/** Resolves once every background task (including ones started meanwhile) has finished. */
export async function settleBackgroundTasks(): Promise<void> {
  while (pending.size > 0) {
    await Promise.allSettled([...pending]);
  }
}
