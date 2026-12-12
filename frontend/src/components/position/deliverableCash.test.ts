import { describe, expect, it } from 'vitest'
import {
  deliverableCashInitial,
  deliverableValueText,
  toDeliverableCashRequest,
  validateDeliverableCash,
} from './deliverableCash'

// FEAT-062 设置交割现金, fictional ZEXA1.
const CONTRACT = {
  symbol: 'ZEXA1',
  expirationDate: '2027-01-15',
  strike: '5',
  optionType: 'CALL',
} as const

describe('deliverable cash', () => {
  it('validates ≥ 0 with at most 2 decimals; empty is allowed (clear)', () => {
    expect(validateDeliverableCash('')).toBeNull()
    expect(validateDeliverableCash('0')).toBeNull()
    expect(validateDeliverableCash('1,022.50')).toBeNull()
    expect(validateDeliverableCash('-1')).toBe('每张交割现金不能为负数')
    expect(validateDeliverableCash('1.005')).toBe('每张交割现金最多 2 位小数')
    expect(validateDeliverableCash('abc')).toBe('每张交割现金必须是数字')
    expect(validateDeliverableCash('99999999999999')).toBe('每张交割现金过大')
  })

  it('builds the request (empty → null) and the initial text', () => {
    expect(toDeliverableCashRequest(CONTRACT, ' 1,022.50 ')).toEqual({
      ...CONTRACT,
      deliverableCashPerContract: '1022.50',
    })
    expect(toDeliverableCashRequest(CONTRACT, '')).toEqual({
      ...CONTRACT,
      deliverableCashPerContract: null,
    })
    expect(deliverableCashInitial(null)).toBe('')
    expect(deliverableCashInitial('1022.5')).toBe('1022.50')
    expect(deliverableValueText('40.00')).toBe('每张 40.00')
  })
})
