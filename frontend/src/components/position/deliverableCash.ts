import type { DeliverableCashRequest, OptionPosition } from '../../api/types'
import { formatMoney } from '../../utils/format'

/**
 * FEAT-062 设置交割现金 (rule 4): ≥ 0.00, at most 2 decimals; an empty input clears the value
 * (back to 未定, `null`). Messages match the contract's `VALIDATION_ERROR` texts; the backend
 * still decides.
 */

export const DELIVERABLE_CASH_BUTTON_TEXT = '设置交割现金'
export const DELIVERABLE_CASH_HINT = '按券商的合约调整说明填写；留空保存 = 交割现金未定'

export function normalizeDeliverableCash(input: string): string {
  return input.replace(/[,\s]/g, '')
}

export function validateDeliverableCash(value: unknown): string | null {
  const text = normalizeDeliverableCash(typeof value === 'string' ? value : '')
  if (text === '') return null
  if (/^-\d+(\.\d+)?$/.test(text)) return '每张交割现金不能为负数'
  if (!/^\+?\d+(\.\d+)?$/.test(text)) return '每张交割现金必须是数字'
  const [integer = '', fraction = ''] = text.replace(/^\+/, '').split('.')
  if (fraction.length > 2) return '每张交割现金最多 2 位小数'
  if (integer.replace(/^0+(?=\d)/, '').length > 13) return '每张交割现金过大'
  return null
}

/** The request for a row (`null` = clear). */
export function toDeliverableCashRequest(
  position: Pick<OptionPosition, 'symbol' | 'expirationDate' | 'strike' | 'optionType'>,
  input: string,
): DeliverableCashRequest {
  const text = normalizeDeliverableCash(input).replace(/^\+/, '')
  return {
    symbol: position.symbol,
    expirationDate: position.expirationDate,
    strike: position.strike,
    optionType: position.optionType,
    deliverableCashPerContract: text === '' ? null : text,
  }
}

/** The input's initial text: the current value, empty while 未定. */
export function deliverableCashInitial(value: string | null | undefined): string {
  return value == null ? '' : formatMoney(value).replace(/,/g, '')
}

/** Under the Mark cell (rule 7), before `valuationLabel`: `每张 2.50` (交割物估值 only). */
export function deliverableValueText(value: string): string {
  return `每张 ${formatMoney(value)}`
}
