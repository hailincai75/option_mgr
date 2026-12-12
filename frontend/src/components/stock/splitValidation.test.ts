import { describe, expect, it } from 'vitest'
import type { StockSplitDetail } from '../../api/types'
import {
  parseRatio,
  RATIO_INVALID,
  splitKindText,
  validateEffectiveDate,
  validateFractionAmount,
  validateRatio,
  validateRatioNew,
  validateReceivedDate,
  validateSplitNote,
} from './splitValidation'
import {
  fractionCashSummary,
  isSplitStockType,
  splitAdjustmentText,
  splitDetailSummary,
  splitFractionText,
  splitTradeSummary,
  stockTradeSummary,
  stockTypeLabel,
} from './stockLabels'
import { stockTrade } from '../../test/stockFixtures'

// FEAT-028 (fictional ticker ZEXA). 2026-12-08 15:00Z = 10:00 New York.
const NOW = new Date('2026-12-08T15:00:00Z')

describe('split ratio checks (R5)', () => {
  it('accepts whole numbers 1–1000 only', () => {
    expect(parseRatio('8')).toBe(8)
    expect(parseRatio(' 1000 ')).toBe(1000)
    for (const bad of ['0', '-1', '1.5', '1001', 'x', '']) expect(parseRatio(bad)).toBeNull()
    expect(validateRatio('')).toBe('比例不能为空')
    expect(validateRatio('1001')).toBe(RATIO_INVALID)
    expect(validateRatio('1.5')).toBe(RATIO_INVALID)
    expect(validateRatio('8')).toBeNull()
  })

  it('reports equal sides on 新', () => {
    expect(validateRatioNew('8', '8')).toBe(RATIO_INVALID)
    expect(validateRatioNew('1', '8')).toBeNull()
    expect(validateRatioNew('', '8')).toBe('比例不能为空')
  })

  it('names the kind from the ratio', () => {
    expect(splitKindText('8', '1')).toBe('合股')
    expect(splitKindText('1', '2')).toBe('拆股')
    expect(splitKindText('8', '8')).toBeNull()
    expect(splitKindText('8', '')).toBeNull()
  })
})

describe('split dates and amounts', () => {
  it('rejects a future effective date (R1)', () => {
    expect(validateEffectiveDate('', NOW)).toBe('生效日不能为空')
    expect(validateEffectiveDate('2026-12-09', NOW)).toBe('生效日不能晚于今天（2026-12-08）')
    expect(validateEffectiveDate('2026-12-08', NOW)).toBeNull()
    expect(validateEffectiveDate('2026-12-07', NOW)).toBeNull()
  })

  it('checks the received date against the effective date (R10) and today', () => {
    expect(validateReceivedDate('', '2026-12-07', NOW)).toBe('到账日期不能为空')
    expect(validateReceivedDate('2026-12-06', '2026-12-07', NOW)).toBe(
      '零股到账日期不能早于生效日（2026-12-07）',
    )
    expect(validateReceivedDate('2026-12-09', '2026-12-07', NOW)).toBe('到账日期不能晚于今天')
    expect(validateReceivedDate('2026-12-08', '2026-12-07', NOW)).toBeNull()
    expect(validateReceivedDate('2026-12-01', null, NOW)).toBeNull()
  })

  it('allows 0.00 but no negative amounts or more than 2 decimals', () => {
    expect(validateFractionAmount('')).toBe('金额不能为空')
    expect(validateFractionAmount('0.00')).toBeNull()
    expect(validateFractionAmount('46')).toBeNull()
    expect(validateFractionAmount('1,046.50')).toBeNull()
    expect(validateFractionAmount('-1')).toBe('金额不能为负数')
    expect(validateFractionAmount('4.005')).toBe('金额最多 2 位小数')
    expect(validateFractionAmount('abc')).toBe('金额必须是数字')
    expect(validateFractionAmount('99999999999999')).toBe('金额过大')
  })

  it('limits the note to 500 characters', () => {
    expect(validateSplitNote('x'.repeat(500))).toBeNull()
    expect(validateSplitNote('x'.repeat(501))).toBe('备注最多 500 个字符')
  })
})

const DETAIL: StockSplitDetail = {
  kind: 'REVERSE_SPLIT',
  ratioOld: 8,
  ratioNew: 1,
  ratioLabel: '合股 8 : 1',
  effectiveDate: '2026-12-07',
  effectiveAt: '2026-12-07T14:30:00Z',
  effectiveAtLocal: '2026-12-07T09:30:00',
  sharesBefore: 124,
  sharesAfter: 15,
  costBefore: '1172.00',
  costAfter: '1132.87',
  averageCostAfter: '75.5247',
  fraction: {
    fractionalShares: '0.5000',
    cost: '39.13',
    sourceLot: {
      tradeId: 1,
      type: 'TRANSFER_IN',
      tradedAt: '2026-10-01T04:00:00Z',
      tradedAtLocal: '2026-10-01T00:00:00',
      tradeDate: '2026-10-01',
    },
    status: 'PENDING',
    cashTradeId: null,
    cashAmount: null,
    receivedDate: null,
    realizedPnl: null,
  },
  lots: [],
}

describe('split labels', () => {
  it('labels the new record types', () => {
    expect(stockTypeLabel('SPLIT')).toBe('拆股 / 合股')
    expect(stockTypeLabel('FRACTION_CASH')).toBe('零股现金')
    expect(isSplitStockType('SPLIT')).toBe(true)
    expect(isSplitStockType('FRACTION_CASH')).toBe(true)
    expect(isSplitStockType('SELL')).toBe(false)
  })

  it('summarizes a split, its fraction and its preview', () => {
    expect(
      splitDetailSummary({
        ...DETAIL,
        fraction: DETAIL.fraction && { ...DETAIL.fraction, status: null },
      }),
    ).toBe('调整前 124 股 → 调整后 15 股，零股 0.5000 股（成本 39.13，待现金入账）')
    expect(splitDetailSummary({ ...DETAIL, fraction: null, sharesAfter: 248 })).toBe(
      '调整前 124 股 → 调整后 248 股，没有零股',
    )
    expect(splitFractionText(DETAIL.fraction)).toBe('零股 0.5000（待入账）')
    const settled = DETAIL.fraction && {
      ...DETAIL.fraction,
      status: 'SETTLED',
      cashAmount: '46.00',
    }
    expect(splitFractionText(settled)).toBe('零股 0.5000（已入账 46.00）')
    expect(splitDetailSummary({ ...DETAIL, fraction: settled })).toBe(
      '调整前 124 股 → 调整后 15 股，零股 0.5000 股（成本 39.13，已入账 46.00）',
    )
    expect(splitFractionText(null)).toBeNull()

    const split = stockTrade({
      id: 4,
      type: 'SPLIT',
      symbol: 'ZEXA',
      shares: null,
      amount: null,
      pricePerShare: null,
      tradeDate: '2026-12-07',
      split: DETAIL,
    })
    expect(splitTradeSummary(split)).toBe(
      '合股 8 : 1 ZEXA，生效日 2026-12-07，124 → 15 股，零股 0.5000（待入账）',
    )
    expect(stockTradeSummary(split)).toBe(splitTradeSummary(split))
  })

  it('summarizes a 零股现金 record and a lot adjustment', () => {
    const cash = stockTrade({
      id: 5,
      type: 'FRACTION_CASH',
      symbol: 'ZEXA',
      shares: null,
      fractionalShares: '0.5000',
      amount: '46.00',
      tradeDate: '2026-12-10',
      tradedAtLocal: '2026-12-10T16:00:00',
    })
    expect(fractionCashSummary(cash)).toBe('零股现金 0.5000 股 ZEXA，2026-12-10，实收 46.00')
    expect(stockTradeSummary(cash)).toBe(fractionCashSummary(cash))
    expect(
      splitAdjustmentText({
        splitTradeId: 4,
        effectiveDate: '2026-12-07',
        ratioOld: 8,
        ratioNew: 1,
        ratioLabel: '合股 8 : 1',
        sharesBefore: 90,
        sharesAfter: 11,
        costBefore: '900.00',
        costAfter: '860.87',
      }),
    ).toBe('2026-12-07：90 股 → 11 股')
  })
})
