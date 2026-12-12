import { ApiError } from '../../api/client'
import type { StockSplitOption, StockSplitOptionAdjustment } from '../../api/types'
import { decimalSign, formatMoney } from '../../utils/format'

/**
 * FEAT-062: the 期权 section of the 拆股 / 合股 dialog and split details (Q333–Q338). Display text
 * only — every number (结转开仓净额, 交割股数, 覆盖, 冻结) comes from the backend's `options[]`.
 */

export const SPLIT_OPTION_SYMBOL_HINT = '请按券商显示的新代码填写'

const SYMBOL_PATTERN = /^[A-Za-z0-9]+$/
const SYMBOL_MAX_LENGTH = 10

type ContractKeyFields = Pick<StockSplitOption, 'expirationDate' | 'strike' | 'optionType'>

/** Identifies an affected contract within one split (the symbol is the split's own). */
export function splitOptionKey(option: ContractKeyFields): string {
  return `${option.expirationDate}|${option.strike}|${option.optionType}`
}

/** The contract short form of the contract's messages: `ZEXA 2027-01-15 5C`. */
export function splitOptionShortLabel(
  option: ContractKeyFields & Pick<StockSplitOption, 'symbol'>,
): string {
  return `${option.symbol} ${option.expirationDate} ${option.strike}${
    option.optionType === 'PUT' ? 'P' : 'C'
  }`
}

/** `openingNetTotal` is signed by cash (short +, long −): long shows `8.00（付出）`. */
export function splitOpeningNetText(value: string): string {
  if (decimalSign(value) < 0) return `${formatMoney(value.trim().replace(/^-/, ''))}（付出）`
  return formatMoney(value)
}

/** `ZEXA 2027-01-15 5C 空头 1 张，开仓净额 13.80`. */
export function splitOptionOldText(option: StockSplitOption): string {
  const direction = option.direction === 'SHORT' ? '空头' : '多头'
  return `${splitOptionShortLabel(option)} ${direction} ${String(option.contracts)} 张，开仓净额 ${splitOpeningNetText(option.openingNetTotal)}`
}

/** `每张交割 12 股 + 现金（未定）` / `… + 现金 22.50` / `每张交割 12 股` / `每张交割现金 22.50`. */
export function splitDeliverableText(shares: number, cash: string | null): string {
  const cashText = cash === null ? '现金（未定）' : `现金 ${formatMoney(cash)}`
  if (shares === 0) return `每张交割${cashText}`
  if (cash !== null && decimalSign(cash) === 0) return `每张交割 ${String(shares)} 股`
  return `每张交割 ${String(shares)} 股 + ${cashText}`
}

/** `13.80（每张 13.80）` / long `8.00（付出，每张 8.00）`; total only without the average. */
export function splitCarriedNetText(total: string, average: string | undefined): string {
  const paid = decimalSign(total) < 0
  const amount = (value: string) => formatMoney(value.trim().replace(/^-/, ''))
  const notes = [...(paid ? ['付出'] : []), ...(average === undefined ? [] : [`每张 ${amount(average)}`])]
  return notes.length === 0 ? amount(total) : `${amount(total)}（${notes.join('，')}）`
}

/**
 * `结转开仓净额 13.80（每张 13.80）；每张交割 12 股 + 现金（未定）；覆盖 12 股`（put 另加
 * `；冻结 500.00`）.
 */
export function splitOptionCarryText(option: StockSplitOption): string {
  const parts = [
    `结转开仓净额 ${splitCarriedNetText(option.openingNetTotal, option.averageNetPerContract)}`,
    splitDeliverableText(option.deliverableSharesPerContract, option.deliverableCashPerContract),
  ]
  if (option.coveredShares !== null) parts.push(`覆盖 ${String(option.coveredShares)} 股`)
  if (decimalSign(option.frozenCash) !== 0) parts.push(`冻结 ${formatMoney(option.frozenCash)}`)
  return parts.join('；')
}

/** Client check of a new symbol (the backend's rules and wording; the backend still decides). */
export function validateSplitNewSymbol(
  value: string,
  option: StockSplitOption,
  stockSymbol: string,
): string | null {
  const symbol = value.trim().toUpperCase()
  if (symbol === '') return `请填写 ${splitOptionShortLabel(option)} 调整后的代码`
  if (!SYMBOL_PATTERN.test(symbol)) return '调整后代码只能包含字母和数字'
  if (symbol.length > SYMBOL_MAX_LENGTH) return '调整后代码最多 10 个字符'
  if (symbol === stockSymbol.trim().toUpperCase()) return '调整后代码不能与标的相同'
  return null
}

/** One request item per affected contract (`newSymbol` trimmed, upper-cased by the backend). */
export function toOptionAdjustments(
  options: readonly StockSplitOption[],
  newSymbols: Readonly<Record<string, string>>,
  { skipEmpty }: { skipEmpty: boolean },
): StockSplitOptionAdjustment[] {
  const adjustments: StockSplitOptionAdjustment[] = []
  for (const option of options) {
    const newSymbol = (newSymbols[splitOptionKey(option)] ?? '').trim()
    if (skipEmpty && newSymbol === '') continue
    adjustments.push({
      expirationDate: option.expirationDate,
      strike: option.strike,
      optionType: option.optionType,
      newSymbol,
    })
  }
  return adjustments
}

/** The prefilled 新代码 of each row after a preview: what was sent, else the backend's default. */
export function initialNewSymbols(
  options: readonly StockSplitOption[],
  current: Readonly<Record<string, string>>,
): Record<string, string> {
  const next: Record<string, string> = {}
  for (const option of options) {
    const key = splitOptionKey(option)
    next[key] = current[key] ?? option.newSymbol ?? option.newSymbolDefault ?? ''
  }
  return next
}

const ADJUSTMENT_FIELD = /^optionAdjustments\[(\d+)\]\.\w+$/

/**
 * Splits a 400's `optionAdjustments[i].*` details off to the rows they belong to (by the index of
 * the request's `optionAdjustments`); the rest stays on the returned error for the form.
 */
export function splitOptionFieldErrors(
  error: Error,
  sent: readonly StockSplitOptionAdjustment[],
): { rowErrors: Record<string, string>; rest: Error | null } {
  if (!(error instanceof ApiError)) return { rowErrors: {}, rest: error }
  const rowErrors: Record<string, string> = {}
  const others = []
  for (const detail of error.details) {
    const match = ADJUSTMENT_FIELD.exec(detail.field)
    const item = match === null ? undefined : sent[Number(match[1])]
    if (item === undefined) {
      others.push(detail)
      continue
    }
    const key = splitOptionKey(item)
    rowErrors[key] ??= detail.message
  }
  if (Object.keys(rowErrors).length === 0) return { rowErrors, rest: error }
  if (others.length === 0) return { rowErrors, rest: null }
  return {
    rowErrors,
    rest: new ApiError({
      code: error.code,
      message: error.message,
      status: error.status,
      details: others,
      path: error.path,
      body: error.body,
    }),
  }
}
