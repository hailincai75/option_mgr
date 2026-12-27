import { apiRequest } from './client'
import type { AccountValueHistoryParams, AccountValueHistoryResponse } from './types'

/**
 * FEAT-064 账户表现. Invalidated by `refreshAfterChange` (every write: past days are recalculated
 * from the current records) and by `refreshQuotes` (立即刷新 / manual values can fill in a close).
 */
export const accountValueHistoryQueryKeys = {
  all: ['account-value-history'] as const,
  range: (params: AccountValueHistoryParams) => ['account-value-history', params] as const,
}

/** `GET /api/account-value-history?range=…` → 200; dates are sent only with `CUSTOM` (else 400). */
export function getAccountValueHistory(
  params: AccountValueHistoryParams,
  signal?: AbortSignal,
): Promise<AccountValueHistoryResponse> {
  const query = new URLSearchParams({ range: params.range })
  if (params.range === 'CUSTOM') {
    if (params.startDate) query.append('startDate', params.startDate)
    if (params.endDate) query.append('endDate', params.endDate)
  }
  return apiRequest<AccountValueHistoryResponse>(`/api/account-value-history?${query.toString()}`, { signal })
}
