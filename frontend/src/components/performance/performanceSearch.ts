import type { AccountValueHistoryParams, AccountValueRange } from '../../api/types'
import { validateCustomDates, type StatisticsFieldErrors } from '../statistics/statisticsSearch'

/**
 * 账户表现 page (FEAT-064) state ↔ URL: `range`, `startDate`, `endDate`, the API's names. Dates
 * only appear with `range=CUSTOM` (the backend rejects them otherwise).
 */

export const PERFORMANCE_RANGES: readonly AccountValueRange[] = [
  'LAST_1_MONTH',
  'LAST_3_MONTHS',
  'THIS_YEAR',
  'ALL',
  'CUSTOM',
]

/** Q348 default (also the backend's default without `range`). */
export const DEFAULT_PERFORMANCE_RANGE: AccountValueRange = 'ALL'

/** Same text as the backend. */
export const PERFORMANCE_BAD_RANGE = '范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、ALL、CUSTOM'

export interface PerformanceSearch {
  /** Null when the URL holds an unknown value. */
  range: AccountValueRange | null
  startDate: string
  endDate: string
}

function isPerformanceRange(value: string): value is AccountValueRange {
  return (PERFORMANCE_RANGES as readonly string[]).includes(value)
}

export function parsePerformanceSearch(search: URLSearchParams): PerformanceSearch {
  const raw = (search.get('range') ?? '').trim()
  return {
    range: raw === '' ? DEFAULT_PERFORMANCE_RANGE : isPerformanceRange(raw) ? raw : null,
    startDate: (search.get('startDate') ?? '').trim(),
    endDate: (search.get('endDate') ?? '').trim(),
  }
}

/** URL of a range; empty dates are left out, so the page reports them as missing. */
export function toPerformanceSearch(
  range: AccountValueRange,
  dates: { startDate: string; endDate: string } = { startDate: '', endDate: '' },
): URLSearchParams {
  const search = new URLSearchParams({ range })
  if (range === 'CUSTOM') {
    if (dates.startDate !== '') search.set('startDate', dates.startDate)
    if (dates.endDate !== '') search.set('endDate', dates.endDate)
  }
  return search
}

const BREAKDOWN_PARAM = 'breakdown'

/** FEAT-066: the breakdown is open. In the URL, so it survives the remount on an account change. */
export function isBreakdownOpen(search: URLSearchParams): boolean {
  return search.get(BREAKDOWN_PARAM) === '1'
}

/** The same URL with the breakdown open or closed (closed = no parameter). */
export function withBreakdownOpen(search: URLSearchParams, open: boolean): URLSearchParams {
  const next = new URLSearchParams(search)
  if (open) next.set(BREAKDOWN_PARAM, '1')
  else next.delete(BREAKDOWN_PARAM)
  return next
}

/** Checks before any request; the backend checks again. */
export function validatePerformanceSearch(search: PerformanceSearch): StatisticsFieldErrors {
  if (search.range === null) return { range: PERFORMANCE_BAD_RANGE }
  return search.range === 'CUSTOM' ? validateCustomDates(search) : {}
}

/** API parameters of a valid search. */
export function toPerformanceParams(search: PerformanceSearch): AccountValueHistoryParams {
  const range = search.range ?? DEFAULT_PERFORMANCE_RANGE
  return range === 'CUSTOM'
    ? { range, startDate: search.startDate, endDate: search.endDate }
    : { range }
}
