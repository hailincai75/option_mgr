import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api/client'
import type { StockSplitOption } from '../../api/types'
import {
  initialNewSymbols,
  splitCarriedNetText,
  splitDeliverableText,
  splitOpeningNetText,
  splitOptionCarryText,
  splitOptionFieldErrors,
  splitOptionOldText,
  toOptionAdjustments,
  validateSplitNewSymbol,
} from './splitOptions'

// FEAT-062, fictional ticker ZEXA.
const CALL: StockSplitOption = {
  symbol: 'ZEXA',
  expirationDate: '2027-01-15',
  strike: '5',
  optionType: 'CALL',
  contractLabel: 'ZEXA 2027-01-15 5 C',
  direction: 'SHORT',
  contracts: 1,
  multiplier: 100,
  openingNetTotal: '13.80',
  averageNetPerContract: '13.80',
  frozenCash: '0.00',
  lots: [],
  newSymbol: null,
  newSymbolDefault: 'ZEXA1',
  newSymbolProblem: null,
  newContractLabel: null,
  deliverableSymbol: 'ZEXA',
  deliverableSharesPerContract: 12,
  deliverableCashPerContract: null,
  coveredShares: 12,
  adjustedContractId: null,
  removeTradeId: null,
}
const SHORT_PUT: StockSplitOption = {
  ...CALL,
  optionType: 'PUT',
  contractLabel: 'ZEXA 2027-01-15 5 P',
  openingNetTotal: '20.00',
  averageNetPerContract: '20.00',
  frozenCash: '500.00',
  coveredShares: null,
}
const LONG_PUT: StockSplitOption = {
  ...SHORT_PUT,
  strike: '3',
  direction: 'LONG',
  openingNetTotal: '-8.00',
  averageNetPerContract: '-8.00',
  frozenCash: '0.00',
}

describe('split option texts', () => {
  it('old contract and carry lines', () => {
    expect(splitOptionOldText(CALL)).toBe('ZEXA 2027-01-15 5C 空头 1 张，开仓净额 13.80')
    expect(splitOptionOldText(LONG_PUT)).toBe('ZEXA 2027-01-15 3P 多头 1 张，开仓净额 8.00（付出）')
    expect(splitOptionCarryText(CALL)).toBe(
      '结转开仓净额 13.80（每张 13.80）；每张交割 12 股 + 现金（未定）；覆盖 12 股',
    )
    expect(splitOptionCarryText(SHORT_PUT)).toBe(
      '结转开仓净额 20.00（每张 20.00）；每张交割 12 股 + 现金（未定）；冻结 500.00',
    )
    expect(splitOptionCarryText(LONG_PUT)).toBe(
      '结转开仓净额 8.00（付出，每张 8.00）；每张交割 12 股 + 现金（未定）',
    )
    expect(splitCarriedNetText('27.60', '13.80')).toBe('27.60（每张 13.80）')
    expect(splitCarriedNetText('13.80', undefined)).toBe('13.80')
    expect(splitCarriedNetText('-8.00', undefined)).toBe('8.00（付出）')
    expect(splitOpeningNetText('-1234.50')).toBe('1,234.50（付出）')
  })

  it('deliverable text by cash', () => {
    expect(splitDeliverableText(12, null)).toBe('每张交割 12 股 + 现金（未定）')
    expect(splitDeliverableText(12, '22.50')).toBe('每张交割 12 股 + 现金 22.50')
    expect(splitDeliverableText(12, '0.00')).toBe('每张交割 12 股')
    expect(splitDeliverableText(0, '22.50')).toBe('每张交割现金 22.50')
    expect(splitDeliverableText(200, null)).toBe('每张交割 200 股 + 现金（未定）')
  })
})

describe('new symbols', () => {
  it('validates like the backend', () => {
    expect(validateSplitNewSymbol(' ', CALL, 'ZEXA')).toBe('请填写 ZEXA 2027-01-15 5C 调整后的代码')
    expect(validateSplitNewSymbol('zexa', CALL, 'ZEXA')).toBe('调整后代码不能与标的相同')
    expect(validateSplitNewSymbol('ZE.XA', CALL, 'ZEXA')).toBe('调整后代码只能包含字母和数字')
    expect(validateSplitNewSymbol('ABCDEFGHIJK', CALL, 'ZEXA')).toBe('调整后代码最多 10 个字符')
    expect(validateSplitNewSymbol(' zexa1 ', CALL, 'ZEXA')).toBeNull()
  })

  it('prefills from the default, keeps typed ones, builds the request', () => {
    const initial = initialNewSymbols([CALL, SHORT_PUT], { '2027-01-15|5|PUT': 'ZEXB' })
    expect(initial).toEqual({ '2027-01-15|5|CALL': 'ZEXA1', '2027-01-15|5|PUT': 'ZEXB' })
    const symbols = { ...initial, '2027-01-15|5|PUT': ' ' }
    expect(toOptionAdjustments([CALL, SHORT_PUT], symbols, { skipEmpty: true })).toEqual([
      { expirationDate: '2027-01-15', strike: '5', optionType: 'CALL', newSymbol: 'ZEXA1' },
    ])
    expect(toOptionAdjustments([CALL, SHORT_PUT], symbols, { skipEmpty: false })).toHaveLength(2)
  })

  it('maps optionAdjustments[i] details to rows and keeps the rest', () => {
    const sent = toOptionAdjustments([CALL, SHORT_PUT], {}, { skipEmpty: false })
    const error = new ApiError({
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      status: 400,
      details: [
        { field: 'optionAdjustments[1].newSymbol', message: '请填写 ZEXA 2027-01-15 5P 调整后的代码' },
        { field: 'note', message: '备注最多 500 个字符' },
      ],
    })
    const { rowErrors, rest } = splitOptionFieldErrors(error, sent)
    expect(rowErrors).toEqual({ '2027-01-15|5|PUT': '请填写 ZEXA 2027-01-15 5P 调整后的代码' })
    expect(rest).toBeInstanceOf(ApiError)
    expect((rest as ApiError).details).toEqual([{ field: 'note', message: '备注最多 500 个字符' }])

    const onlyRows = new ApiError({
      code: 'VALIDATION_ERROR',
      message: 'x',
      status: 400,
      details: [{ field: 'optionAdjustments[0].newSymbol', message: '调整后代码不能与标的相同' }],
    })
    expect(splitOptionFieldErrors(onlyRows, sent).rest).toBeNull()
    const other = new Error('network')
    expect(splitOptionFieldErrors(other, sent)).toEqual({ rowErrors: {}, rest: other })
  })
})
