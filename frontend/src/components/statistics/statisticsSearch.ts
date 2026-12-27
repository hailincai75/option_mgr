import type { StatisticsParams, StatisticsRange } from '../../api/types'

/**
 * 统计 page (FEAT-031) state ↔ URL. Parameters have the API's names (`range`, `startDate`,
 * `endDate`); dates only appear with `range=CUSTOM` (the backend rejects them otherwise). Only date
 * shape checks here — every figure and the effective range come from the backend.
 */

export const STATISTICS_RANGES: readonly StatisticsRange[] = [
  'THIS_YEAR',
  'LAST_12_MONTHS',
  'ALL',
  'CUSTOM',
]

/** Q273 default (also the backend's default without `range`). */
export const DEFAULT_STATISTICS_RANGE: StatisticsRange = 'LAST_12_MONTHS'

export interface StatisticsSearch {
  /** Null when the URL holds a value that is not one of `STATISTICS_RANGES`. */
  range: StatisticsRange | null
  /** The URL's `range` as written (to show what was wrong). */
  rawRange: string
  startDate: string
  endDate: string
}

export type StatisticsField = 'range' | 'startDate' | 'endDate'

export type StatisticsFieldErrors = Partial<Record<StatisticsField, string>>

export type CustomDateErrors = Partial<Record<'startDate' | 'endDate', string>>

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** Same texts as the backend (contract FEAT-031, FEAT-008). */
export const STATISTICS_MESSAGES = {
  badRange: '范围只能是 THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM',
  badDate: '日期格式不正确（YYYY-MM-DD）',
  startRequired: '自定义范围需要开始日期',
  endRequired: '自定义范围需要结束日期',
  reversed: '开始日期不能晚于结束日期',
} as const

export function isStatisticsRange(value: string): value is StatisticsRange {
  return (STATISTICS_RANGES as readonly string[]).includes(value)
}

export function isStatisticsField(field: string): field is StatisticsField {
  return field === 'range' || field === 'startDate' || field === 'endDate'
}

export function parseStatisticsSearch(search: URLSearchParams): StatisticsSearch {
  const rawRange = (search.get('range') ?? '').trim()
  const range = rawRange === '' ? DEFAULT_STATISTICS_RANGE : isStatisticsRange(rawRange) ? rawRange : null
  return {
    range,
    rawRange,
    startDate: (search.get('startDate') ?? '').trim(),
    endDate: (search.get('endDate') ?? '').trim(),
  }
}

/** URL of a range; dates are kept only for `CUSTOM`. */
export function toStatisticsSearch(
  range: StatisticsRange,
  dates: { startDate?: string; endDate?: string } = {},
): URLSearchParams {
  const search = new URLSearchParams()
  search.set('range', range)
  if (range === 'CUSTOM') {
    const start = (dates.startDate ?? '').trim()
    const end = (dates.endDate ?? '').trim()
    if (start !== '') search.set('startDate', start)
    if (end !== '') search.set('endDate', end)
  }
  return search
}

/** Checks of a custom range's two dates (also used by the 账户表现 page, FEAT-064). */
export function validateCustomDates(dates: { startDate: string; endDate: string }): CustomDateErrors {
  const errors: CustomDateErrors = {}
  if (dates.startDate === '') errors.startDate = STATISTICS_MESSAGES.startRequired
  else if (!DATE_PATTERN.test(dates.startDate)) errors.startDate = STATISTICS_MESSAGES.badDate
  if (dates.endDate === '') errors.endDate = STATISTICS_MESSAGES.endRequired
  else if (!DATE_PATTERN.test(dates.endDate)) errors.endDate = STATISTICS_MESSAGES.badDate
  if (Object.keys(errors).length === 0 && dates.startDate > dates.endDate) {
    errors.endDate = STATISTICS_MESSAGES.reversed
  }
  return errors
}

/**
 * Client-side checks before any request (the backend checks again): a known range; with `CUSTOM`
 * both dates present, well-formed and not reversed (reported on `endDate`, as the backend does).
 * Dates in the URL of a preset range are ignored (not sent).
 */
export function validateStatisticsSearch(search: StatisticsSearch): StatisticsFieldErrors {
  if (search.range === null) return { range: STATISTICS_MESSAGES.badRange }
  return search.range === 'CUSTOM' ? validateCustomDates(search) : {}
}

/** API parameters of a valid search (call only when `validateStatisticsSearch` is empty). */
export function toStatisticsParams(search: StatisticsSearch): StatisticsParams {
  const range = search.range ?? DEFAULT_STATISTICS_RANGE
  return range === 'CUSTOM'
    ? { range, startDate: search.startDate, endDate: search.endDate }
    : { range }
}
