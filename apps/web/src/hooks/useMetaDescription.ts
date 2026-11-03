import { useEffect } from 'react';

/**
 * Sets `<meta name="description">` for the current page and puts the site default (from
 * index.html) back when the page unmounts. Phase 10 adds server-side meta for crawlers.
 */
export function useMetaDescription(description: string | null | undefined): void {
  useEffect(() => {
    if (!description) return;
    const existing = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const meta = existing ?? document.createElement('meta');
    if (!existing) {
      meta.name = 'description';
      document.head.append(meta);
    }
    const previous = meta.content;
    meta.content = description;
    return () => {
      if (existing) meta.content = previous;
      else meta.remove();
    };
  }, [description]);
}
