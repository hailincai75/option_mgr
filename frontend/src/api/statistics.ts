import { apiRequest } from './client'
import { reportRangeQuery } from './reportRange'
import type {
  ReportRangeParams,
  StatisticsExpirationWeeksResponse,
  StatisticsResponse,
} from './types'

/**
 * FEAT-031 statistics: `charts` is the 交易分析 tab, `expirationWeeks` is on the positions page.
 * Both live under `['statistics']`, which `refreshAfterChange` invalidates after every write
 * (trades, closes, expirations / assignments / exercises, edits, deletes, stock trades, cash).
 */
export const statisticsQueryKeys = {
  all: ['statistics'] as const,
  charts: (params: ReportRangeParams) => ['statistics', 'charts', params] as const,
  expirationWeeks: ['statistics', 'expiration-weeks'] as const,
}

/** `GET /api/statistics?range=&startDate=&endDate=` → 200. */
export function getStatistics(params: ReportRangeParams, signal?: AbortSignal): Promise<StatisticsResponse> {
  return apiRequest<StatisticsResponse>(`/api/statistics?${reportRangeQuery(params)}`, { signal })
}

/** `GET /api/statistics/expiration-weeks` → 200 (not affected by any range). */
export function getExpirationWeeks(signal?: AbortSignal): Promise<StatisticsExpirationWeeksResponse> {
  return apiRequest<StatisticsExpirationWeeksResponse>('/api/statistics/expiration-weeks', {
    signal,
  })
}
