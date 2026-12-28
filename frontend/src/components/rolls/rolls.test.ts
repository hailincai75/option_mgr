import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api/client'
import { openContract, QFZ_CHAIN, ZEXA_CHAIN } from '../../test/rollFixtures'
import {
  chainDatesText,
  firstRowsOfRolls,
  openContractText,
  rollActionError,
  rowContractText,
} from './rollLabels'
import {
  parseRollStatus,
  parseStrategiesTab,
  withRollStatus,
  withStrategiesTab,
} from './rollSearch'

describe('rollSearch', () => {
  it('defaults to 按标的 and all chains', () => {
    expect(parseStrategiesTab(new URLSearchParams())).toBe('underlying')
    expect(parseStrategiesTab(new URLSearchParams('tab=x'))).toBe('underlying')
    expect(parseStrategiesTab(new URLSearchParams('tab=rolls'))).toBe('rolls')
    expect(parseRollStatus(new URLSearchParams())).toBe('ALL')
    expect(parseRollStatus(new URLSearchParams('status=ENDED'))).toBe('ENDED')
    expect(parseRollStatus(new URLSearchParams('status=ended'))).toBeNull()
  })

  it('keeps other parameters and drops the filter with the tab', () => {
    const search = new URLSearchParams('tab=rolls&status=ENDED&x=1')
    expect(withStrategiesTab(search, 'underlying').toString()).toBe('x=1')
    expect(withRollStatus(search, 'ALL').toString()).toBe('tab=rolls&x=1')
    expect(withStrategiesTab(new URLSearchParams(), 'rolls').toString()).toBe('tab=rolls')
  })
})

describe('rollLabels', () => {
  it('formats contracts, dates and split rows', () => {
    expect(openContractText(openContract('ZWLK 2027-01-15 20 P', { direction: 'LONG', contracts: 3 }))).toBe(
      'ZWLK 2027-01-15 20 P 多头 3 张',
    )
    expect(chainDatesText(ZEXA_CHAIN)).toBe('2026-10-20 至今')
    expect(QFZ_CHAIN.rows.map(rowContractText)).toEqual([
      'QFZ 2027-01-15 5 C → QFZ1 2027-01-15 5 C（合股 8 : 1）',
    ])
  })

  it('names the first row of each roll', () => {
    expect([...firstRowsOfRolls(ZEXA_CHAIN.rows)]).toEqual([3, 5])
  })

  it('shows field messages once, and instead of the generic validation text', () => {
    const error = (code: string, message: string, details: string[]) =>
      new ApiError({
        code,
        message,
        status: 422,
        details: details.map((text) => ({ field: 'openTradeIds', message: text })),
      })
    expect(rollActionError(error('ROLL_LINK_INVALID', 'a', ['a', 'b'])).message).toBe('a；b')
    expect(
      rollActionError(error('VALIDATION_ERROR', 'Request validation failed', ['请选择平仓'])).message,
    ).toBe('请选择平仓')
  })
})
