import { useAccountQuery } from '../../account/useAccountQuery'
import { expirationAlertQueryKeys, getExpirationAlerts } from '../../api/expirationAlerts'

/** Hourly quote pulls, MCP entries and 16:00 / 17:30 / midnight change alerts without a click. */
export const ALERTS_POLL_MS = 5 * 60_000

export const ALERTS_FAILED = '提醒加载失败'

/**
 * FEAT-065: shared by the home card and the header badge, so both show the same answer from one
 * request. Polling pauses in a background tab, hence the reload when the tab is shown again.
 * After a failed request (polls too) callers must show the failure, not the old `data`.
 */
export function useExpirationAlerts() {
  return useAccountQuery({
    queryKey: expirationAlertQueryKeys.all,
    queryFn: ({ signal }) => getExpirationAlerts(signal),
    refetchInterval: ALERTS_POLL_MS,
    refetchOnWindowFocus: true,
  })
}
