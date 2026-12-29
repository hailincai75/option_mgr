import { ALL_DATES, closedUrlForMonth, closedUrlForSymbol, monthBounds, monthRangeWithin } from './closedLinks'

describe('closedLinks', () => {
  it('computes month bounds including leap years', () => {
    expect(monthBounds('2026-10')).toEqual({ first: '2026-10-01', last: '2026-10-31' })
    expect(monthBounds('2026-02')).toEqual({ first: '2026-02-01', last: '2026-02-28' })
    expect(monthBounds('2028-02')).toEqual({ first: '2028-02-01', last: '2028-02-29' })
    expect(monthBounds('2026-12')).toEqual({ first: '2026-12-01', last: '2026-12-31' })
  })

  it('intersects a month with the dates of the response, null = no limit', () => {
    expect(monthRangeWithin('2026-10', ALL_DATES)).toEqual({ startDate: '2026-10-01', endDate: '2026-10-31' })
    expect(monthRangeWithin('2026-10', { startDate: '2026-10-30', endDate: '2026-11-30' })).toEqual({
      startDate: '2026-10-30', endDate: '2026-10-31',
    })
    expect(monthRangeWithin('2026-11', { startDate: null, endDate: '2026-11-06' })).toEqual({
      startDate: '2026-11-01', endDate: '2026-11-06',
    })
  })

  it('builds the /closed links', () => {
    expect(closedUrlForMonth('2026-12', { startDate: '2026-01-01', endDate: '2026-12-29' })).toBe(
      '/closed?startDate=2026-12-01&endDate=2026-12-29',
    )
    expect(closedUrlForSymbol('ZEXA', ALL_DATES)).toBe('/closed?symbol=ZEXA')
    expect(closedUrlForSymbol('ZEXA', { startDate: '2026-12-01', endDate: null })).toBe(
      '/closed?symbol=ZEXA&startDate=2026-12-01',
    )
  })
})
