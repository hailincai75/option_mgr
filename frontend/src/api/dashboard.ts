import { apiRequest } from './client'
import { reportRangeQuery } from './reportRange'
import type { Dashboard, PnlSummary, ReportRangeParams } from './types'

/** Invalidate both after any trade or cash change (see `refreshAfterChange`). */
export const dashboardQueryKeys = {
  all: ['dashboard'] as const,
}

export const pnlSummaryQueryKeys = {
  all: ['pnl-summary'] as const,
  detail: (params: ReportRangeParams) => ['pnl-summary', params] as const,
}

/** `GET /api/dashboard` → 200 (FEAT-008 home page figures). */
export function getDashboard(signal?: AbortSignal): Promise<Dashboard> {
  return apiRequest<Dashboard>('/api/dashboard', { signal })
}

/** `GET /api/pnl-summary?range=&startDate=&endDate=` → 200 (FEAT-008, FEAT-069). */
export async function getPnlSummary(params: ReportRangeParams, signal?: AbortSignal): Promise<PnlSummary> {
  const summary = await apiRequest<PnlSummary>(`/api/pnl-summary?${reportRangeQuery(params)}`, { signal })
  // A backend older than FEAT-069 ignores `range`: its figures would be for the wrong dates.
  if (!('period' in summary)) throw new Error('后端版本较旧，不支持所选范围，请重启后端')
  return summary
}
