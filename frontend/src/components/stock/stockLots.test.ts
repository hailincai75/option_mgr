import type { StockLotChoice } from '../../api/types'
import {
  auditStockLotsText,
  completeLocalDateTime,
  hasInvalidLotInput,
  inputsFromChoices,
  lotModeLabel,
  lotSharesTotal,
  outflowTimeForDate,
  selectedLotsFrom,
  stockLotText,
  validateLotShares,
} from './stockLots'

// FEAT-054 helpers. QRTV scene Q (fictional): T1 = 转入 300 / 4,314.00, A1 = 指派买入 300 / 1,764.00.

const T1: StockLotChoice = {
  tradeId: 1,
  type: 'TRANSFER_IN',
  tradedAt: '2026-11-05T05:00:00Z',
  tradedAtLocal: '2026-11-05T00:00:00',
  tradeDate: '2026-11-05',
  remainingShares: 300,
  remainingCost: '4314.00',
  costPerShare: '14.3800',
  fifoDefault: true,
  selectedShares: null,
}
const A1: StockLotChoice = {
  tradeId: 2,
  type: 'ASSIGN_BUY',
  tradedAt: '2026-11-20T21:00:00Z',
  tradedAtLocal: '2026-11-20T16:00:00',
  tradeDate: null,
  remainingShares: 300,
  remainingCost: '1764.00',
  costPerShare: '5.8800',
  fifoDefault: false,
  selectedShares: 100,
}

describe('lotModeLabel', () => {
  it('maps SPECIFIED to 指定 and FIFO / missing to FIFO', () => {
    expect(lotModeLabel('SPECIFIED')).toBe('指定')
    expect(lotModeLabel('FIFO')).toBe('FIFO')
    expect(lotModeLabel(null)).toBe('FIFO')
    expect(lotModeLabel(undefined)).toBe('FIFO')
  })
})

describe('stockLotText / auditStockLotsText', () => {
  it('describes a lot by source and time (transfers: date only)', () => {
    expect(stockLotText(T1)).toBe('转入 2026-11-05')
    expect(stockLotText(A1)).toBe('指派买入 2026-11-20 16:00')
  })

  it('joins audit lots with 、 and puts the mode last', () => {
    const lots = [
      { ...T1, shares: 300 },
      { ...A1, shares: 100 },
    ]
    expect(auditStockLotsText(lots, 'SPECIFIED')).toBe(
      '转入 2026-11-05 300 股、指派买入 2026-11-20 16:00 100 股（指定）',
    )
    expect(auditStockLotsText([{ ...T1, shares: 100 }], 'FIFO')).toBe('转入 2026-11-05 100 股（FIFO）')
    expect(auditStockLotsText([{ ...T1, shares: 1000 }], null)).toBe('转入 2026-11-05 1,000 股')
  })
})

describe('validateLotShares', () => {
  it.each([
    ['', null],
    ['  ', null],
    ['100', null],
    ['10000000', null],
    ['0', '扣除股数必须是正整数'],
    ['-1', '扣除股数必须是正整数'],
    ['1.5', '扣除股数必须是正整数'],
    ['abc', '扣除股数必须是正整数'],
    ['10000001', '扣除股数过大'],
  ])('%j → %j', (input, expected) => {
    expect(validateLotShares(input)).toBe(expected)
  })
})

describe('selectedLotsFrom / lotSharesTotal / hasInvalidLotInput', () => {
  it('keeps filled, valid inputs of listed lots in list order', () => {
    const inputs = { 2: '100', 1: ' 50 ', 99: '10' }
    expect(selectedLotsFrom([T1, A1], inputs)).toEqual([
      { tradeId: 1, shares: 50 },
      { tradeId: 2, shares: 100 },
    ])
    expect(lotSharesTotal(selectedLotsFrom([T1, A1], inputs))).toBe(150)
  })

  it('skips empty and invalid inputs, and reports invalid ones', () => {
    expect(selectedLotsFrom([T1, A1], { 1: '', 2: 'x' })).toEqual([])
    expect(hasInvalidLotInput([T1, A1], { 1: '', 2: 'x' })).toBe(true)
    expect(hasInvalidLotInput([T1, A1], { 1: '', 2: '3' })).toBe(false)
    // An input for a lot no longer listed doesn't count.
    expect(hasInvalidLotInput([T1], { 2: 'x' })).toBe(false)
  })
})

describe('inputsFromChoices', () => {
  it('prefills the edited sale’s current shares', () => {
    expect(inputsFromChoices([T1, A1])).toEqual({ 2: '100' })
  })
})

describe('completeLocalDateTime / outflowTimeForDate', () => {
  it('accepts only complete datetime-local values', () => {
    expect(completeLocalDateTime('2026-11-24T10:00')).toBe('2026-11-24T10:00')
    expect(completeLocalDateTime('2026-11-24T10:00:05')).toBe('2026-11-24T10:00:05')
    expect(completeLocalDateTime('2026-11-24')).toBeNull()
    expect(completeLocalDateTime(undefined)).toBeNull()
  })

  it('puts assignments / exercises at the date’s 16:00', () => {
    expect(outflowTimeForDate('2026-11-25')).toBe('2026-11-25T16:00')
    expect(outflowTimeForDate('')).toBeNull()
    expect(outflowTimeForDate(null)).toBeNull()
  })
})
