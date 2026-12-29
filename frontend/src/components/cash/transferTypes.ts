import type { CashTransferType } from '../../api/types'

/** 资金记录 types in display order (FEAT-067 adds 费用). */
export const TRANSFER_TYPE_LABELS: Record<CashTransferType, string> = {
  DEPOSIT: '入金',
  WITHDRAWAL: '出金',
  FEE: '费用',
}

export const TRANSFER_TYPES: readonly CashTransferType[] = ['DEPOSIT', 'WITHDRAWAL', 'FEE']

/** Shown while 费用 is selected in the entry form or the edit dialog. */
export const FEE_TYPE_HINT =
  '券商收取的、不属于某笔交易的费用，例如公司行动手续费。算作亏损，不减少净投入。交易手续费已含在交易净额里，不要在这里重复记录。'

/** Above the ledger: old fees are never converted by the system (Q360). */
export const LEDGER_FEE_HINT = '以前按出金记录的费用，点"修改"把类型改成"费用"即可。'

export function isTransferType(value: unknown): value is CashTransferType {
  return TRANSFER_TYPES.some((type) => type === value)
}

/** Unknown types are shown as they are, never as one of the known ones. */
export function transferTypeLabel(type: string): string {
  return isTransferType(type) ? TRANSFER_TYPE_LABELS[type] : type
}
