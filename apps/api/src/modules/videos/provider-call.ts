import type { Logger } from 'pino';
import { AppError } from '../../utils/app-error.js';

export const providerUnavailable = () =>
  new AppError(
    502,
    'PROVIDER_ERROR',
    'The video service is not responding. Please try again in a moment.',
  );

/** Runs a provider call; any failure is logged and reported to the client as 502 PROVIDER_ERROR. */
export async function viaProvider<T>(
  logger: Logger,
  action: string,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    logger.error({ err, action }, 'Video provider call failed');
    throw providerUnavailable();
  }
}

/** The privacy-enhanced (or standard) YouTube embed for an id that passed validation. */
export function youtubeEmbedUrl(videoId: string, privacyMode: boolean): string {
  const host = privacyMode ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com';
  return `${host}/embed/${videoId}`;
}
