import { apiRequest } from './client'
import type { ExpirationAlertsResponse } from './types'

/**
 * FEAT-065: one key for the home card and the header badge. Invalidated by `refreshAfterChange`,
 * `refreshQuotes` and account changes; also polled (`useExpirationAlerts`).
 */
export const expirationAlertQueryKeys = {
  all: ['expiration-alerts'] as const,
}

/** `GET /api/expiration-alerts` → 200 (single account or 全部账户). */
export function getExpirationAlerts(signal?: AbortSignal): Promise<ExpirationAlertsResponse> {
  return apiRequest<ExpirationAlertsResponse>('/api/expiration-alerts', { signal })
}
