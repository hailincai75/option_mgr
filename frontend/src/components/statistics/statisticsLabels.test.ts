import type { StatisticsWinLoss } from '../../api/types'
import {
  binLabel,
  endingLegendLabel,
  excludedText,
  percentText,
  plotNumber,
  ratioText,
  weekLabel,
} from './statisticsLabels'

function winLoss(partial: Partial<StatisticsWinLoss>): StatisticsWinLoss {
  return {
    includedCount: 0,
    excludedCount: 0,
    excluded: [],
    winCount: 0,
    lossCount: 0,
    breakevenCount: 0,
    winRatePercent: null,
    averageWin: null,
    averageLoss: null,
    winLossRatio: null,
    largestWin: null,
    largestLoss: null,
    histogram: { binWidth: null, bins: [] },
    ...partial,
  }
}

describe('statisticsLabels', () => {
  it('describes excluded records (Q276)', () => {
    expect(excludedText(winLoss({}))).toBeNull()
    expect(
      excludedText(winLoss({ excludedCount: 2, excluded: [{ reason: 'ASSIGNMENT', count: 2 }] })),
    ).toBe('未计入 2 笔（指派转入股票）')
    expect(
      excludedText(
        winLoss({
          excludedCount: 3,
          excluded: [
            { reason: 'ASSIGNMENT', count: 2 },
            { reason: 'EXERCISE', count: 1 },
          ],
        }),
      ),
    ).toBe('未计入 3 笔（指派转入股票 2 笔、行权转入股票 1 笔）')
  })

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
