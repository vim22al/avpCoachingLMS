import type { SiteContent, SiteSection, UpdateSiteRequest } from '@avp/shared';
import { SITE_SECTIONS, siteSectionSchemas } from '@avp/shared';
import { zodFieldErrors, type FieldErrors } from '../../lib/form-errors';

// PUT /admin/site replaces whole sections, so the editor sends only the sections that differ
// from what was loaded (never a section the admin didn't touch).

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The sections whose values differ from the saved ones, in display order. */
export function changedSections(saved: SiteContent, values: SiteContent): SiteSection[] {
  return SITE_SECTIONS.filter((section) => !same(saved[section], values[section]));
}

export type SiteParseResult =
  { ok: true; body: UpdateSiteRequest } | { ok: false; errors: FieldErrors };

/**
 * Checks the changed sections with the shared schemas. Errors are keyed like the API's
 * (`hero.ctaHref`, `faqs.2.answer`) so one map serves both.
 */
export function parseChangedSections(saved: SiteContent, values: SiteContent): SiteParseResult {
  const body: Record<string, unknown> = {};
  let errors: FieldErrors = {};
  for (const section of changedSections(saved, values)) {
    const parsed = siteSectionSchemas[section].safeParse(values[section]);
    if (parsed.success) {
      body[section] = parsed.data;
    } else {
      const sectionErrors = zodFieldErrors(parsed.error);
      for (const [path, message] of Object.entries(sectionErrors)) {
        errors = { ...errors, [path === 'form' ? section : `${section}.${path}`]: message };
      }
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, body };
}
