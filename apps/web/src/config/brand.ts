import { SITE_DEFAULTS } from '@avp/shared';

// The brand shown until GET /site answers (or when it fails). The real name and tagline are
// admin-editable site content (Admin → Website content → Brand); see features/site/hooks.ts.
export const BRAND = SITE_DEFAULTS.brand;
