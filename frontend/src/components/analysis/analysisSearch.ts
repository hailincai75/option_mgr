import type { ReportRange, ReportRangeParams } from '../../api/types'

/**
 * 盈亏分析 page (FEAT-069) state ↔ URL: `tab`, `range`, `startDate`, `endDate` (the API's names)
 * and `breakdown=1`. Only date shape checks here; the dates of a range come from the backend.
 */

export const ANALYSIS_PATH = '/pnl-analysis'

export type AnalysisTab = 'overview' | 'realized' | 'trades'

const TABS: readonly AnalysisTab[] = ['overview', 'realized', 'trades']

export const REPORT_RANGES: readonly ReportRange[] = [
  'LAST_1_MONTH',
  'LAST_3_MONTHS',
  'THIS_YEAR',
  'LAST_12_MONTHS',
  'ALL',
  'CUSTOM',
]

const DEFAULT_RANGE: ReportRange = 'ALL'

export interface CustomDates {
  startDate: string
  endDate: string
}

export interface RangeSearch extends CustomDates {
  /** Null when the URL holds an unknown value. */
  range: ReportRange | null
}

export type RangeField = 'range' | keyof CustomDates

export type RangeFieldErrors = Partial<Record<RangeField, string>>

/** Same texts as the backend. */
export const RANGE_MESSAGES = {
  badRange: '范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM',
  badDate: '日期格式不正确（YYYY-MM-DD）',
  dateRequired: '自定义范围至少要填开始日期或结束日期',
  reversed: '开始日期不能晚于结束日期',
} as const

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

function param(search: URLSearchParams, name: string): string {
  return (search.get(name) ?? '').trim()
}

/** Anything unknown is the default tab. */
export function parseTab(search: URLSearchParams): AnalysisTab {
  return TABS.find((tab) => tab === param(search, 'tab')) ?? 'overview'
}

export function withTab(search: URLSearchParams, tab: string): URLSearchParams {
  const next = new URLSearchParams(search)
  next.set('tab', tab)
  return next
}

export function parseRange(search: URLSearchParams): RangeSearch {
  const raw = param(search, 'range')
  return {
    range: raw === '' ? DEFAULT_RANGE : (REPORT_RANGES.find((range) => range === raw) ?? null),
    startDate: param(search, 'startDate'),
    endDate: param(search, 'endDate'),
  }
}

/** The same URL with another range; empty dates are left out. */
export function withRange(
  search: URLSearchParams,
  range: ReportRange,
  dates: CustomDates = { startDate: '', endDate: '' },
): URLSearchParams {
  const next = new URLSearchParams(search)
  next.set('range', range)
  for (const field of ['startDate', 'endDate'] as const) {
    if (range === 'CUSTOM' && dates[field] !== '') next.set(field, dates[field])
    else next.delete(field)
  }
  return next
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

/** Checks before any request; the backend checks again. Dates of a preset range are ignored. */
export function validateRange({ range, startDate, endDate }: RangeSearch): RangeFieldErrors {
  if (range === null) return { range: RANGE_MESSAGES.badRange }
  if (range !== 'CUSTOM') return {}
  if (startDate === '' && endDate === '') return { startDate: RANGE_MESSAGES.dateRequired }
  const errors: RangeFieldErrors = {}
  if (startDate !== '' && !DATE_PATTERN.test(startDate)) errors.startDate = RANGE_MESSAGES.badDate
  if (endDate !== '' && !DATE_PATTERN.test(endDate)) errors.endDate = RANGE_MESSAGES.badDate
  if (Object.keys(errors).length === 0 && endDate !== '' && startDate > endDate) {
    errors.endDate = RANGE_MESSAGES.reversed
  }
  return errors
}

/** API parameters (and cache key) of a valid range. */
export function toRangeParams({ range, startDate, endDate }: RangeSearch): ReportRangeParams {
  return {
    range: range ?? DEFAULT_RANGE,
    ...(range === 'CUSTOM' && startDate !== '' && { startDate }),
    ...(range === 'CUSTOM' && endDate !== '' && { endDate }),
  }
}

export type LegacyPage = 'pnl-summary' | 'statistics' | 'performance'

const LEGACY_TABS: Record<LegacyPage, AnalysisTab> = {
  'pnl-summary': 'realized',
  statistics: 'trades',
  performance: 'overview',
}

/**
 * FEAT-069 rule 8: the new URL's parameters for an old page's. 盈亏汇总 had dates without a
 * `range`; the other two had `range`, 账户表现 also the open breakdown.
 */
export function legacySearch(page: LegacyPage, old: URLSearchParams): URLSearchParams {
  const dates = { startDate: param(old, 'startDate'), endDate: param(old, 'endDate') }
  const next = withTab(new URLSearchParams(), LEGACY_TABS[page])
  if (page === 'pnl-summary') {
    const custom = dates.startDate !== '' || dates.endDate !== ''
    return withRange(next, custom ? 'CUSTOM' : DEFAULT_RANGE, dates)
  }
  const range = param(old, 'range') || DEFAULT_RANGE
  const search = withRange(next, range === 'CUSTOM' ? 'CUSTOM' : DEFAULT_RANGE, dates)
  // As written, so an unknown value is reported there.
  search.set('range', range)
  return withBreakdownOpen(search, page === 'performance' && isBreakdownOpen(old))
}
