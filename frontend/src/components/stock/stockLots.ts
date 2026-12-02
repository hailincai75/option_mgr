import type {
  AuditStockSelectedLot,
  SelectedStockLot,
  StockLotChoice,
  StockLotMode,
} from '../../api/types'
import { formatInteger } from '../../utils/format'
import { MAX_STOCK_SHARES } from './stockValidation'
import { stockTimeText, stockTypeLabel } from './stockLabels'

/**
 * FEAT-054 股票按批次选择: pure helpers shared by the stock sell form, the edit dialog, the short
 * call assignment and long put exercise dialogs, and the read-only displays. Nothing here computes
 * cost or P&L; "合计 N 股" is only the sum of what the user typed (display + "nothing selected").
 */

/** Radio labels (requirement wording). */
export const LOT_MODE_OPTIONS: readonly { value: StockLotMode; label: string }[] = [
  { value: 'FIFO', label: '按 FIFO（默认）' },
  { value: 'SPECIFIED', label: '指定批次' },
]

/**
 * "FIFO" / "指定" tag text of a saved outflow. A missing mode (records from before FEAT-054 in an
 * older response) is FIFO — the only way lots were chosen then.
 */
export function lotModeLabel(mode: string | null | undefined): string {
  return mode === 'SPECIFIED' ? '指定' : 'FIFO'
}

/** "指派买入 2026-11-20 16:00" / "转入 2026-11-05" (contract `<批次>`; transfers: date only). */
export function stockLotText(lot: {
  type: string
  tradeDate: string | null
  tradedAtLocal: string
}): string {
  return `${stockTypeLabel(lot.type)} ${stockTimeText(lot)}`
}

/**
 * Audit snapshot value: "转入 2026-11-05 300 股、指派买入 2026-11-20 16:00 100 股（指定）" (same
 * wording as the backend's change text). Without a mode (shouldn't happen) no suffix is added.
 */
export function auditStockLotsText(
  lots: readonly AuditStockSelectedLot[],
  mode: string | null | undefined,
): string {
  const body = lots
    .map((lot) => `${stockLotText(lot)} ${formatInteger(lot.shares)} 股`)
    .join('、')
  if (mode !== 'FIFO' && mode !== 'SPECIFIED') return body
  return `${body}（${lotModeLabel(mode)}）`
}

/** Per-lot share input: '' = not taken; otherwise an integer 1–10,000,000 (contract wording). */
export function validateLotShares(text: string): string | null {
  const value = text.trim()
  if (value === '') return null
  if (!/^\d+$/.test(value) || !/[1-9]/.test(value)) return '扣除股数必须是正整数'
  const digits = value.replace(/^0+/, '')
  if (digits.length > String(MAX_STOCK_SHARES).length || Number(digits) > MAX_STOCK_SHARES) {
    return '扣除股数过大'
  }
  return null
}

/** Inputs keyed by lot `tradeId`. */
export type LotShareInputs = Readonly<Record<number, string>>

/**
 * The request's `selectedLots`: every listed lot with a filled, valid input, in list (FIFO) order.
 * Inputs for lots that are no longer listed (e.g. after a time change) are dropped.
 */
export function selectedLotsFrom(
  lots: readonly StockLotChoice[],
  inputs: LotShareInputs,
): SelectedStockLot[] {
  const selected: SelectedStockLot[] = []
  for (const lot of lots) {
    const text = (inputs[lot.tradeId] ?? '').trim()
    if (text === '' || validateLotShares(text) !== null) continue
    selected.push({ tradeId: lot.tradeId, shares: Number(text) })
  }
  return selected
}

/** True when some listed lot has an input that is not a valid share count. */
export function hasInvalidLotInput(
  lots: readonly StockLotChoice[],
  inputs: LotShareInputs,
): boolean {
  return lots.some((lot) => validateLotShares(inputs[lot.tradeId] ?? '') !== null)
}

/** "合计 N 股" number: plain sum of the typed shares (display only; the backend checks it). */
export function lotSharesTotal(selected: readonly SelectedStockLot[]): number {
  return selected.reduce((sum, lot) => sum + lot.shares, 0)
}

/** Edit dialog prefill: the sale's current shares per lot (`selectedShares`). */
export function inputsFromChoices(lots: readonly StockLotChoice[]): Record<number, string> {
  const inputs: Record<number, string> = {}
  for (const lot of lots) {
    if (lot.selectedShares !== null) inputs[lot.tradeId] = String(lot.selectedShares)
  }
  return inputs
}

const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/

/** A complete `datetime-local` value ("2026-11-24T10:00[:ss]") or null (still typing / empty). */
export function completeLocalDateTime(value: unknown): string | null {
  return typeof value === 'string' && LOCAL_DATE_TIME.test(value) ? value : null
}

/**
 * Assignment / exercise dialogs: the outflow happens at the date's 16:00 New York (contract), so
 * choices are asked for `<date>T16:00`; null for an incomplete date.
 */
export function outflowTimeForDate(value: unknown): string | null {
  return typeof value === 'string' && LOCAL_DATE.test(value.trim())
    ? `${value.trim()}T16:00`
    : null
}
