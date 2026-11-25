import { apiRequest } from './client'
import type {
  StatisticsExpirationWeeksResponse,
  StatisticsParams,
  StatisticsResponse,
} from './types'

/**
 * FEAT-031 统计. Both queries live under `['statistics']`, which `refreshAfterChange` invalidates
 * after every write (trades, closes, expirations / assignments / exercises, edits, deletes, stock
 * trades, cash). Changing the range only changes the `charts` key, so chart F (its own key) is not
 * requested again.
 */
export const statisticsQueryKeys = {
  all: ['statistics'] as const,
  charts: (params: StatisticsParams) => ['statistics', 'charts', params] as const,
  expirationWeeks: ['statistics', 'expiration-weeks'] as const,
}

/** Query string of `GET /api/statistics`; dates are sent only with `CUSTOM` (else 400). */
export function statisticsQuery(params: StatisticsParams): string {
  const query = new URLSearchParams()
  query.append('range', params.range)
  if (params.range === 'CUSTOM') {
    if (params.startDate) query.append('startDate', params.startDate)
    if (params.endDate) query.append('endDate', params.endDate)
  }
  return query.toString()
}

/** `GET /api/statistics?range=&startDate=&endDate=` → 200 (charts A–E). */
export function getStatistics(
  params: StatisticsParams,
  signal?: AbortSignal,
): Promise<StatisticsResponse> {
  return apiRequest<StatisticsResponse>(`/api/statistics?${statisticsQuery(params)}`, { signal })
}

/** `GET /api/statistics/expiration-weeks` → 200 (chart F, not affected by the range). */
export function getExpirationWeeks(signal?: AbortSignal): Promise<StatisticsExpirationWeeksResponse> {
  return apiRequest<StatisticsExpirationWeeksResponse>('/api/statistics/expiration-weeks', {
    signal,
  })
}
