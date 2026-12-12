import {
  binLabel,
  endingLegendLabel,
  percentText,
  plotNumber,
  ratioText,
  weekLabel,
} from './statisticsLabels'

describe('statisticsLabels', () => {
  it('shows backend percent and ratio strings as is, null as —', () => {
    expect(percentText('75.0')).toBe('75.0%')
    expect(percentText(null)).toBe('—')
    expect(ratioText('1.13')).toBe('1.13')
    expect(ratioText(null)).toBe('—')
  })

  it('formats week labels (Q282) and histogram bins', () => {
    expect(weekLabel('2026-12-14', '2026-12-20')).toBe('12-14 ~ 12-20')
    expect(binLabel('-150', '-100')).toBe('[−150, −100)')
    expect(binLabel('0', '50')).toBe('[0, 50)')
    expect(binLabel('1000', '2000')).toBe('[1,000, 2,000)')
  })

  it('builds the chart E legend with contracts and percent', () => {
    expect(endingLegendLabel('CLOSE', 3, '50.0')).toBe('平仓 3 张 · 50.0%')
    expect(endingLegendLabel('EXERCISE', 0, null)).toBe('行权 0 张 · —')
  })

  it('turns backend strings into plot heights only', () => {
    expect(plotNumber('-120.00')).toBe(-120)
    expect(plotNumber(null)).toBe(0)
    expect(plotNumber('oops')).toBe(0)
  })
})
