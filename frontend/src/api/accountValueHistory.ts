import { apiRequest } from './client'
import { reportRangeQuery } from './reportRange'
import type { AccountValueHistoryResponse, ReportRangeParams } from './types'

/**
 * FEAT-064 account value at each close. Invalidated by `refreshAfterChange` (every write: past days are recalculated
 * from the current records) and by `refreshQuotes` (立即刷新 / manual values can fill in a close).
 */
export const accountValueHistoryQueryKeys = {
  all: ['account-value-history'] as const,
  range: (params: ReportRangeParams) => ['account-value-history', params] as const,
}

/** `GET /api/account-value-history?range=…` → 200. */
export function getAccountValueHistory(
  params: ReportRangeParams,
  signal?: AbortSignal,
): Promise<AccountValueHistoryResponse> {
  return apiRequest<AccountValueHistoryResponse>(`/api/account-value-history?${reportRangeQuery(params)}`, { signal })
}
