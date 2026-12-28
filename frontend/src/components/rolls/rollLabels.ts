import { ApiError } from '../../api/client'
import type {
  RollChain,
  RollChainRow,
  RollChainStatusFilter,
  RollLink,
  RollLinkSource,
  RollOpenContract,
  RollTradeSummary,
} from '../../api/types'
import { formatLocalDateTime, formatMoney } from '../../utils/format'

/** FEAT-024 texts; every number comes from the backend. */

/** Requirement wording. */
export const ROLLS_HINT =
  '累计净收 = 链内卖出实收 − 买回实付。按标的卡片包含该标的全部期权和股票，所以数字可能不同；卡片的"净权利金"只算当前持仓。'

export const ROLL_STATUS_FILTER_LABELS: Record<RollChainStatusFilter, string> = {
  ALL: '全部',
  IN_PROGRESS: '进行中',
  ENDED: '已结束',
}

export const ROLLS_EMPTY: Record<RollChainStatusFilter, string> = {
  ALL: '还没有展期链',
  IN_PROGRESS: '没有进行中的展期链',
  ENDED: '没有已结束的展期链',
}

export const UNLINK_WARNING =
  '取消后这一对不再自动关联，也不再提示；需要时可用"手动关联"关联回来。交易本身不变。'

const SOURCE_LABELS: Record<RollLinkSource, string> = { AUTO: '自动', MANUAL: '手动' }

export function linkSourceLabel(source: RollLinkSource): string {
  return SOURCE_LABELS[source]
}

const DIRECTION_LABELS: Record<string, string> = { SHORT: '空头', LONG: '多头' }

/** `ZEXA 2027-01-15 52 C 空头 1 张`. */
export function openContractText(contract: RollOpenContract): string {
  const direction = DIRECTION_LABELS[contract.direction] ?? contract.direction
  return `${contract.contractLabel} ${direction} ${String(contract.contracts)} 张`
}

/** `STO ZEXA 2026-12-18 52 C 1 张`. */
export function tradeText(
  trade: Pick<RollLink, 'action' | 'contractLabel' | 'contracts'>,
): string {
  return `${trade.action} ${trade.contractLabel} ${String(trade.contracts)} 张`
}

/** `2026-11-24 10:00 STO QRTV 2026-12-18 44 P 1 张 +110.35`. */
export function tradeSummaryText(trade: RollTradeSummary): string {
  return `${formatLocalDateTime(trade.tradedAtLocal)} ${tradeText(trade)} ${formatMoney(trade.cashChange, { signed: true })}`
}

/** `→ STO ZEXA 2026-12-18 52 C 1 张（自动）`. */
export function linkText(link: RollLink): string {
  return `→ ${tradeText(link)}（${linkSourceLabel(link.source)}）`
}

/** `开仓 STO`, `平仓 BTC`; other records only by their name (`拆股调整`, `作废`, …). */
export function rowTypeText(row: RollChainRow): string {
  return row.type === 'OPEN' || row.type === 'CLOSE'
    ? `${row.typeLabel} ${row.action}`
    : row.typeLabel
}

/** The contract; a split row also names the new one: `QFZ … → QFZ1 …（合股 8 : 1）`. */
export function rowContractText(row: RollChainRow): string {
  if (row.adjustedContractLabel === null) return row.contractLabel
  const ratio = row.splitRatio === null ? '' : `（${row.splitRatio}）`
  return `${row.contractLabel} → ${row.adjustedContractLabel}${ratio}`
}

export function chainDatesText(chain: Pick<RollChain, 'startDate' | 'endDate'>): string {
  return chain.endDate === null
    ? `${chain.startDate} 至今`
    : `${chain.startDate} 至 ${chain.endDate}`
}

/**
 * Trade ids of the first row of each roll. Every row of a roll carries the same net amount, so it
 * is shown once per roll and not as if each row had its own.
 */
export function firstRowsOfRolls(rows: readonly RollChainRow[]): Set<number> {
  const seen = new Set<number>()
  const first = new Set<number>()
  for (const row of rows) {
    if (row.rollNumber === null || seen.has(row.rollNumber)) continue
    seen.add(row.rollNumber)
    first.add(row.tradeId)
  }
  return first
}

export interface RollActionError {
  code: string
  /** The backend's message, then any other field message not already in it. */
  message: string
}

export function rollActionError(error: Error): RollActionError {
  if (!(error instanceof ApiError)) return { code: 'UNKNOWN', message: error.message }
  const details = [...new Set(error.details.map((detail) => detail.message))]
  // VALIDATION_ERROR carries a generic English message; the useful text is in the details.
  const parts =
    error.code === 'VALIDATION_ERROR' && details.length > 0
      ? details
      : [error.message, ...details.filter((detail) => detail !== error.message)]
  return { code: error.code, message: parts.join('；') }
}
