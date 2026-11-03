import type { PublicSite } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { BRAND } from '../../config/brand';
import { fetchSite } from './api';
import { siteKeys } from './query-keys';

/** Site content changes rarely; one fetch per visit is plenty (the server caches it too). */
const SITE_STALE_TIME = 5 * 60_000;

/**
 * The public website content (GET /site). Undefined while loading or when the request failed,
 * so callers always need a fallback: the site must render without it.
 */
export function useSite(): PublicSite | undefined {
  const site = useQuery({
    queryKey: siteKeys.site,
    queryFn: fetchSite,
    staleTime: SITE_STALE_TIME,
  });
  return site.data;
}

/** Brand name and tagline: the admin's, or the placeholder until /site answers. */
export function useBrand(): { name: string; tagline: string } {
  const site = useSite();
  return {
    name: site?.brand.name || BRAND.name,
    tagline: site?.brand.tagline ?? BRAND.tagline,
  };
}

export interface SiteFeatures {
  quizzes: boolean;
  certificates: boolean;
}

/**
 * The optional features the admin has switched on (GET /site `features`). Everything is off
 * until /site answers (or when an older API leaves the field out), so their UI never flashes in.
 * The API still enforces the flags: its routes answer 404 while a feature is off.
 */
export function useFeatures(): SiteFeatures {
  const site = useSite();
  return {
    quizzes: site?.features?.quizzes === true,
    certificates: site?.features?.certificates === true,
  };
}
