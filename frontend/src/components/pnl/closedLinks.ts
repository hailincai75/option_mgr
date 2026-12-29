import { EMPTY_TRADE_FILTERS, toTradeListSearch } from '../trade/tradeListFilters'

/** Links to the 已平仓 page. Only date logic here — every amount comes from the backend. */

/** Null: no limit on that side. */
export interface ClosedDates {
  startDate: string | null
  endDate: string | null
}

export const ALL_DATES: ClosedDates = { startDate: null, endDate: null }

function closedUrl({ startDate, endDate }: ClosedDates, symbol = ''): string {
  const search = toTradeListSearch({
    filters: { ...EMPTY_TRADE_FILTERS, symbol, startDate: startDate ?? '', endDate: endDate ?? '' },
    page: 1,
    size: 20,
  })
  return `/closed?${search.toString()}`
}

/** 已平仓 page filtered to one symbol within the dates. */
export function closedUrlForSymbol(symbol: string, dates: ClosedDates): string {
  return closedUrl(dates, symbol)
}

/** First and last day of a "YYYY-MM" month (calendar logic only). */
export function monthBounds(month: string): { first: string; last: string } {
  const [yearText = '', monthText = ''] = month.split('-')
  const lastDay = new Date(Date.UTC(Number(yearText), Number(monthText), 0)).getUTCDate()
  return { first: `${month}-01`, last: `${month}-${String(lastDay).padStart(2, '0')}` }
}

/** The month intersected with the dates (FEAT-008: 1st..last day ∩ range). */
export function monthRangeWithin(month: string, { startDate, endDate }: ClosedDates): ClosedDates {
  const { first, last } = monthBounds(month)
  return {
    startDate: startDate !== null && startDate > first ? startDate : first,
    endDate: endDate !== null && endDate < last ? endDate : last,
  }
}

/** 已平仓 page filtered to one month (intersected with the dates). */
export function closedUrlForMonth(month: string, dates: ClosedDates): string {
  return closedUrl(monthRangeWithin(month, dates))
}
