import type { StatisticsEndingType } from '../../api/types'
import { EMPTY_VALUE, formatInteger, MINUS_SIGN } from '../../utils/format'

/** FEAT-031 texts. */

export const STATISTICS_EMPTY_TEXT = '所选范围内没有记录'
/** Histogram when no record of the range counts (FEAT-061: assignments / exercises count). */
export const STATISTICS_NO_INCLUDED_TEXT = '没有计入胜负的记录'

export const CHART_TITLES = {
  monthlyPremium: '每月净权利金',
  winLoss: '胜负统计',
  endings: '期权结束方式',
} as const

/** One line under each chart title (requirement 页面与交互). */
export const CHART_NOTES = {
  monthlyPremium:
    '期权 STO / STC 收到、BTO / BTC 付出的含手续费净额，按成交时间的美东月归属；不含股票和指派 / 行权。',
  winLoss:
    '一笔 = 已平仓页一行；指派 / 行权的期权行按盈亏正负计入；持平（0.00）计入胜率分母。直方图分组左闭右开。',
  endings: '范围内结束的期权按张数统计（多头空头合并），按结束事件时间归属。',
} as const

export const ENDING_TYPE_LABELS: Record<StatisticsEndingType, string> = {
  CLOSE: '平仓',
  EXPIRE: '到期作废',
  ASSIGN: '被指派',
  EXERCISE: '行权',
}

/** Backend percent string (scale 1) as "75.0%"; null → "—". No rounding. */
export function percentText(value: string | null): string {
  return value === null ? EMPTY_VALUE : `${value}%`
}

/** Backend ratio string as is ("1.13"); null → "—". */
export function ratioText(value: string | null): string {
  return value ?? EMPTY_VALUE
}

/** Integer string from the backend with "−" for negatives and thousands separators. */
function integerText(value: string): string {
  const negative = value.startsWith('-')
  const digits = negative ? value.slice(1) : value
  const parsed = /^\d+$/.test(digits) ? formatInteger(Number(digits)) : digits
  return negative ? `${MINUS_SIGN}${parsed}` : parsed
}

/** Histogram bin label "[−150, −100)" (left-closed, right-open). */
export function binLabel(lower: string, upper: string): string {
  return `[${integerText(lower)}, ${integerText(upper)})`
}

/** Chart E legend item: "平仓 3 张 · 50.0%". */
export function endingLegendLabel(type: StatisticsEndingType, contracts: number, percent: string | null): string {
  return `${ENDING_TYPE_LABELS[type]} ${String(contracts)} 张 · ${percentText(percent)}`
}

/**
 * Bar / line height for the chart library, which needs numbers. Only used to draw: every label,
 * tooltip and table shows the backend string through `formatMoney`; nothing is added up here.
 */
export function plotNumber(value: string | null): number {
  if (value === null) return 0
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}
