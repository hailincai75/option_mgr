import type { RollChainStatusFilter } from '../../api/types'

/** 策略 page state ↔ URL (FEAT-024): `tab=rolls` and, on that tab, `status`. */

export type StrategiesTab = 'underlying' | 'rolls'

/** Anything but `rolls` is the default 按标的 tab. */
export function parseStrategiesTab(search: URLSearchParams): StrategiesTab {
  return search.get('tab') === 'rolls' ? 'rolls' : 'underlying'
}

/** URL of a tab: other parameters are kept; the roll filter goes when leaving 展期链. */
export function withStrategiesTab(search: URLSearchParams, tab: StrategiesTab): URLSearchParams {
  const next = new URLSearchParams(search)
  next.delete('status')
  if (tab === 'rolls') next.set('tab', 'rolls')
  else next.delete('tab')
  return next
}

export const ROLL_STATUS_FILTERS: readonly RollChainStatusFilter[] = ['ALL', 'IN_PROGRESS', 'ENDED']

/** Same text as the backend. */
export const ROLL_BAD_STATUS = '状态只能是 ALL、IN_PROGRESS、ENDED'

/** Null when the URL holds an unknown value (no request is sent then). */
export function parseRollStatus(search: URLSearchParams): RollChainStatusFilter | null {
  const raw = (search.get('status') ?? '').trim()
  if (raw === '') return 'ALL'
  return ROLL_STATUS_FILTERS.find((status) => status === raw) ?? null
}

export function withRollStatus(
  search: URLSearchParams,
  status: RollChainStatusFilter,
): URLSearchParams {
  const next = new URLSearchParams(search)
  if (status === 'ALL') next.delete('status')
  else next.set('status', status)
  return next
}
