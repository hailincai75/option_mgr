import type { CashTransferType } from '../../api/types'

/** 资金记录 types in display order (FEAT-067 adds 费用, FEAT-068 股息 and 利息). */
export const TRANSFER_TYPE_LABELS: Record<CashTransferType, string> = {
  DEPOSIT: '入金',
  WITHDRAWAL: '出金',
  DIVIDEND: '股息',
  INTEREST: '利息',
  FEE: '费用',
}

export const TRANSFER_TYPES: readonly CashTransferType[] = [
  'DEPOSIT',
  'WITHDRAWAL',
  'DIVIDEND',
  'INTEREST',
  'FEE',
]

/** Shown while 费用 is selected in the entry form or the edit dialog. */
export const FEE_TYPE_HINT =
  '券商收取的、不属于某笔交易的费用，例如公司行动手续费。算作亏损，不减少净投入。交易手续费已含在交易净额里，不要在这里重复记录。'

export const DIVIDEND_TYPE_HINT =
  '股票分红。填实际到账的日期和金额。算作盈利，不增加净投入，也不改变股票成本。'

export const INTEREST_TYPE_HINT =
  '券商付给你的利息。算作盈利，不增加净投入。你付给券商的利息请记成"费用"。'

/** Above the ledger: old records are never converted by the system (Q360, FEAT-068 rule 7). */
export const LEDGER_FEE_HINT =
  '以前按出金记录的费用、按入金记录的股息和利息，点"修改"改成对应类型即可。'

export function isTransferType(value: unknown): value is CashTransferType {
  return TRANSFER_TYPES.some((type) => type === value)
}

/** Unknown types are shown as they are, never as one of the known ones. */
export function transferTypeLabel(type: string): string {
  return isTransferType(type) ? TRANSFER_TYPE_LABELS[type] : type
}

/** "股息 ZEXA"; only the label without a symbol (null, or absent from older data). */
export function withSymbol(label: string, symbol: string | null | undefined): string {
  return symbol == null || symbol === '' ? label : `${label} ${symbol}`
}
