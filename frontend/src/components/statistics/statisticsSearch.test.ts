import { statisticsQuery } from '../../api/statistics'
import {
  parseStatisticsSearch,
  toStatisticsParams,
  toStatisticsSearch,
  validateStatisticsSearch,
} from './statisticsSearch'

const parse = (query: string) => parseStatisticsSearch(new URLSearchParams(query))

describe('parseStatisticsSearch', () => {
  it('defaults to 近 12 个月 without range (Q273)', () => {
    expect(parse('')).toEqual({ range: 'LAST_12_MONTHS', rawRange: '', startDate: '', endDate: '' })
  })

  it('reads a known range and the dates', () => {
    expect(parse('range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31')).toEqual({
      range: 'CUSTOM',
      rawRange: 'CUSTOM',
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    })
  })

  it('marks an unknown or lower-case range as invalid', () => {
    expect(parse('range=all').range).toBeNull()
    expect(parse('range=WEEK').range).toBeNull()
  })
})

describe('validateStatisticsSearch', () => {
  it('accepts presets and ignores dates left in the URL of a preset', () => {
    expect(validateStatisticsSearch(parse('range=ALL'))).toEqual({})
    expect(validateStatisticsSearch(parse('range=THIS_YEAR&startDate=oops'))).toEqual({})
  })

  it('reports an unknown range with the backend text', () => {
    expect(validateStatisticsSearch(parse('range=WEEK'))).toEqual({
      range: '范围只能是 THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM',
    })
  })

  it('requires both dates for 自定义', () => {
    expect(validateStatisticsSearch(parse('range=CUSTOM'))).toEqual({
      startDate: '自定义范围需要开始日期',
      endDate: '自定义范围需要结束日期',
    })
  })

  it('reports a malformed date', () => {
    expect(validateStatisticsSearch(parse('range=CUSTOM&startDate=2026-1-1&endDate=2026-10-31'))).toEqual({
      startDate: '日期格式不正确（YYYY-MM-DD）',
    })
  })

  it('reports a reversed range on endDate (AC 7) and accepts equal dates', () => {
    expect(
      validateStatisticsSearch(parse('range=CUSTOM&startDate=2026-11-07&endDate=2026-11-06')),
    ).toEqual({ endDate: '开始日期不能晚于结束日期' })
    expect(
      validateStatisticsSearch(parse('range=CUSTOM&startDate=2026-11-06&endDate=2026-11-06')),
    ).toEqual({})
  })
})

describe('URL and API parameters', () => {
  it('drops dates for presets and keeps them for 自定义', () => {
    expect(toStatisticsSearch('ALL', { startDate: '2026-10-01', endDate: '2026-10-31' }).toString()).toBe(
      'range=ALL',
    )
    expect(toStatisticsSearch('CUSTOM', { startDate: '2026-10-01', endDate: '2026-10-31' }).toString()).toBe(
      'range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31',
    )
  })

  it('builds the request query', () => {
    expect(statisticsQuery(toStatisticsParams(parse('')))).toBe('range=LAST_12_MONTHS')
    expect(statisticsQuery(toStatisticsParams(parse('range=ALL&startDate=2026-01-01')))).toBe('range=ALL')
    expect(
      statisticsQuery(toStatisticsParams(parse('range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31'))),
    ).toBe('range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31')
  })
})
