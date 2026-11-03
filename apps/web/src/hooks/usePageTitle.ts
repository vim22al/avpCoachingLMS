import { useEffect } from 'react';
import { useBrand, useSite } from '../features/site/hooks';

/**
 * Sets a unique document title per page, e.g. "Courses | AVP Learning". The suffix and the home
 * page title come from the admin's SEO settings when they are set.
 */
export function usePageTitle(title?: string): void {
  const site = useSite();
  const brand = useBrand();
  const suffix = site?.seo.titleSuffix || `| ${brand.name}`;
  const fallback = site?.seo.defaultTitle || brand.name;
  useEffect(() => {
    document.title = title ? `${title} ${suffix}` : fallback;
  }, [title, suffix, fallback]);
}
