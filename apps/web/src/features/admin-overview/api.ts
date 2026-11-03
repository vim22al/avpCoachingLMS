import type { AdminOverview } from '@avp/shared';
import { apiData } from '../../lib/api-client';
import { queryString } from '../../lib/query-string';

/** Both `YYYY-MM-DD` days in India Standard Time, `to` included (docs/API.md §8). */
export interface OverviewRange {
  from: string;
  to: string;
}

export function fetchOverview(range: OverviewRange): Promise<AdminOverview> {
  return apiData<AdminOverview>(`/admin/overview${queryString({ ...range })}`);
}

export const overviewKeys = {
  all: ['admin', 'overview'] as const,
  range: (range: OverviewRange) => ['admin', 'overview', range] as const,
};
