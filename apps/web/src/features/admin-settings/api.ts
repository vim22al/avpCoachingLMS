import type { AdminSettings, UpdateAdminSettingsRequest } from '@avp/shared';
import { apiData } from '../../lib/api-client';

// Platform settings (docs/API.md §8). Never part of the public GET /site.

export function fetchAdminSettings(): Promise<AdminSettings> {
  return apiData<AdminSettings>('/admin/settings');
}

/** Only the fields sent change. */
export function updateAdminSettings(input: UpdateAdminSettingsRequest): Promise<AdminSettings> {
  return apiData<AdminSettings>('/admin/settings', { method: 'PATCH', json: input });
}

export const adminSettingsKeys = { settings: ['admin', 'settings'] as const };
