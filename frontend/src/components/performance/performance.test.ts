import type { AccountValuePoint, AccountValueReason } from '../../api/types'
import { markerData, toPerformanceData } from './performanceChartData'
import { buildPerformanceTooltip } from './performanceTooltip'

const reason = (accountName: string, message: string): AccountValueReason => ({
  code: 'NO_CLOSE_RECORD', accountId: 1, accountName, holding: null, priceDate: null, message,
})

function point(index: number, status: AccountValuePoint['status'] = 'OK'): AccountValuePoint {
  const gap = status === 'GAP'
  return {
    date: `day-${String(index)}`, status, totalValue: gap ? null : '100.00', cash: '90.00',
    stockMarketValue: gap ? null : '20.00', optionMarketValue: gap ? null : '-10.00', netInvested: '110.00',
    cumulativePnl: gap ? null : '-10.00', reasons: [],
  }
}

describe('chart data', () => {
  it('leaves gaps without a value instead of 0, keeping net invested', () => {
    expect(toPerformanceData([point(0), point(1, 'GAP')])).toEqual([
      { date: 'day-0', total: 100, pnl: -10, netInvested: 110, zero: 0, estimated: false },
      { date: 'day-1', total: null, pnl: null, netInvested: 110, zero: 0, estimated: false },
    ])
  })

  it('marks every valued day of a short range', () => {
    const data = toPerformanceData([point(0), point(1, 'GAP'), point(2, 'ESTIMATED')])
    expect(markerData(data).map((datum) => datum.date)).toEqual(['day-0', 'day-2'])
  })

  it('marks only estimated and isolated days of a long range', () => {
    const points = Array.from({ length: 100 }, (_v, index) => point(index))
    points[10] = point(10, 'ESTIMATED')
    points[20] = point(20, 'GAP')
    points[22] = point(22, 'GAP')
    points[98] = point(98, 'GAP')
    expect(markerData(toPerformanceData(points)).map((datum) => datum.date)).toEqual(['day-10', 'day-21', 'day-99'])
  })
})

describe('buildPerformanceTooltip', () => {
  const text = (root: HTMLElement, id: string) => root.querySelector(`[data-testid="${id}"]`)?.textContent

  it('shows every figure of the day', () => {
    const root = buildPerformanceTooltip(point(1), false)
    expect(text(root, 'perf-tooltip-title')).toBe('day-1')
    expect(text(root, 'perf-tooltip-total')).toBe('100.00')
    expect(text(root, 'perf-tooltip-cash')).toBe('90.00')
    expect(text(root, 'perf-tooltip-stock')).toBe('20.00')
    expect(text(root, 'perf-tooltip-option')).toBe('−10.00')
    expect(text(root, 'perf-tooltip-net-invested')).toBe('110.00')
    expect(text(root, 'perf-tooltip-pnl')).toBe('−10.00')
  })

  it('shows — and the reasons on a gap, never as HTML, at most five', () => {
    const gap = { ...point(1, 'GAP'), reasons: Array.from({ length: 7 }, () => reason('<b>甲</b>', '当天没有收盘记录')) }
    const root = buildPerformanceTooltip(gap, true)
    expect(text(root, 'perf-tooltip-title')).toBe('day-1（缺口）')
    expect(text(root, 'perf-tooltip-total')).toBe('—')
    expect(root.querySelector('b')).toBeNull()
    const reasons = [...root.querySelectorAll('[data-testid="perf-tooltip-reason"]')].map((element) => element.textContent)
    expect(reasons).toHaveLength(6)
    expect(reasons[0]).toBe('<b>甲</b>：当天没有收盘记录')
    expect(reasons[5]).toBe('另有 2 项，见图下列表')
  })
})
