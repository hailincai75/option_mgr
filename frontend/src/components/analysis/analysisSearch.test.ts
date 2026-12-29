import { reportRangeQuery } from '../../api/reportRange'
import {
  legacySearch,
  parseRange,
  parseTab,
  toRangeParams,
  validateRange,
  withBreakdownOpen,
  withRange,
  withTab,
  type LegacyPage,
} from './analysisSearch'

const url = (query: string) => new URLSearchParams(query)
const errors = (query: string) => validateRange(parseRange(url(query)))
const request = (query: string) => reportRangeQuery(toRangeParams(parseRange(url(query))))

describe('tab and range in the URL', () => {
  it('defaults to 总览 and 全部, also for an unknown tab', () => {
    expect(parseTab(url(''))).toBe('overview')
    expect(parseTab(url('tab=nope'))).toBe('overview')
    expect(parseTab(url('tab=trades'))).toBe('trades')
    expect(parseRange(url(''))).toEqual({ range: 'ALL', startDate: '', endDate: '' })
    expect(parseRange(url('range=all')).range).toBeNull()
  })

  it('changes one part and keeps the others', () => {
    const start = url('tab=realized&range=CUSTOM&startDate=2026-12-10&breakdown=1')
    expect(withTab(start, 'overview').toString()).toBe('tab=overview&range=CUSTOM&startDate=2026-12-10&breakdown=1')
    expect(withRange(start, 'THIS_YEAR').toString()).toBe('tab=realized&range=THIS_YEAR&breakdown=1')
    expect(withRange(start, 'CUSTOM', { startDate: '', endDate: '2026-12-28' }).toString()).toBe(
      'tab=realized&range=CUSTOM&breakdown=1&endDate=2026-12-28',
    )
    expect(withBreakdownOpen(start, false).toString()).toBe('tab=realized&range=CUSTOM&startDate=2026-12-10')
  })
})

describe('validateRange', () => {
  it.each([
    '', 'range=LAST_1_MONTH', 'range=LAST_12_MONTHS&startDate=oops',
    'range=CUSTOM&startDate=2026-12-01', 'range=CUSTOM&endDate=2026-12-01',
    'range=CUSTOM&startDate=2026-12-01&endDate=2026-12-01',
  ])('accepts %j', (query) => {
    expect(errors(query)).toEqual({})
  })

  it.each([
    ['range=WEEK', { range: '范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM' }],
    ['range=CUSTOM', { startDate: '自定义范围至少要填开始日期或结束日期' }],
    ['range=CUSTOM&startDate=2026-1-1', { startDate: '日期格式不正确（YYYY-MM-DD）' }],
    ['range=CUSTOM&startDate=2026-12-28&endDate=2026-12-10', { endDate: '开始日期不能晚于结束日期' }],
  ])('rejects %j', (query, expected) => {
    expect(errors(query)).toEqual(expected)
  })
})

it('always requests an explicit range, with dates only for 自定义', () => {
  expect(request('')).toBe('range=ALL')
  expect(request('range=THIS_YEAR&startDate=2026-01-01')).toBe('range=THIS_YEAR')
  expect(request('range=CUSTOM&startDate=2026-12-01')).toBe('range=CUSTOM&startDate=2026-12-01')
})

it.each<[LegacyPage, string, string]>([
  ['pnl-summary', '', 'tab=realized&range=ALL'],
  ['pnl-summary', 'startDate=2026-12-01', 'tab=realized&range=CUSTOM&startDate=2026-12-01'],
  ['pnl-summary', 'startDate=2026-12-01&endDate=2026-12-28', 'tab=realized&range=CUSTOM&startDate=2026-12-01&endDate=2026-12-28'],
  ['statistics', '', 'tab=trades&range=ALL'],
  ['statistics', 'range=THIS_YEAR', 'tab=trades&range=THIS_YEAR'],
  ['statistics', 'range=WEEK', 'tab=trades&range=WEEK'],
  ['performance', '', 'tab=overview&range=ALL'],
  [
    'performance',
    'range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28&breakdown=1',
    'tab=overview&range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28&breakdown=1',
  ],
])('maps the old /%s?%s (rule 8)', (page, old, expected) => {
  expect(legacySearch(page, url(old)).toString()).toBe(expected)
})
