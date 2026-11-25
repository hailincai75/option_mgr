import type {
  StatisticsEndingType,
  StatisticsExcludedReason,
  StatisticsRange,
  StatisticsWinLoss,
} from '../../api/types'
import { EMPTY_VALUE, formatInteger, MINUS_SIGN } from '../../utils/format'

/** FEAT-031 texts. */

export const STATISTICS_TITLE = '统计'

/** Q272: shown in 全部账户 mode instead of the page. */
export const STATISTICS_NEEDS_ACCOUNT_TEXT = '统计需要选择一个账户'

export const STATISTICS_EMPTY_TEXT = '所选范围内没有记录'
export const STATISTICS_NO_POSITIONS_TEXT = '当前没有期权持仓'
/** 图 D histogram when every record of the range was excluded (assignment / exercise rows). */
export const STATISTICS_NO_INCLUDED_TEXT = '没有计入胜负的记录'

export const STATISTICS_RANGE_LABELS: Record<StatisticsRange, string> = {
  THIS_YEAR: '今年',
  LAST_12_MONTHS: '近 12 个月',
  ALL: '全部',
  CUSTOM: '自定义',
}

export const CHART_TITLES = {
  monthlyRealized: '每月已实现盈亏',
  monthlyPremium: '每月净权利金',
  bySymbol: '按标的已实现盈亏',
  winLoss: '胜负统计',
  endings: '期权结束方式',
  expirationWeeks: '当前持仓按到期周',
} as const

/** One line under each chart title (requirement 页面与交互). */
export const CHART_NOTES = {
  monthlyRealized:
    '已实现盈亏只来自平仓、到期作废、指派 / 行权和股票卖出，已含手续费；按平仓（事件）时间的美东月归属；折线为从范围起点开始的累计。',
  monthlyPremium:
    '期权 STO / STC 收到、BTO / BTC 付出的含手续费净额，按成交时间的美东月归属；不含股票和指派 / 行权。',
  bySymbol: '每个标的期权 + 股票的已实现盈亏合计，从高到低。',
  winLoss:
    '一笔 = 已平仓页一行；指派 / 行权的期权行不计入胜负；持平（0.00）计入胜率分母。直方图分组左闭右开。',
  endings: '范围内结束的期权按张数统计（多头空头合并），按结束事件时间归属。',
  expirationWeeks:
    '当前全部期权持仓（不受时间范围影响）按到期日所在周（美东周一至周日）分组；柱高为冻结现金。',
} as const

export const ENDING_TYPE_LABELS: Record<StatisticsEndingType, string> = {
  CLOSE: '平仓',
  EXPIRE: '到期作废',
  ASSIGN: '被指派',
  EXERCISE: '行权',
}

export const EXCLUDED_REASON_LABELS: Record<StatisticsExcludedReason, string> = {
  ASSIGNMENT: '指派转入股票',
  EXERCISE: '行权转入股票',
}

export const EXPIRED_UNPROCESSED_LABEL = '已过期未处理'

/** "未计入 2 笔（指派转入股票）" / "未计入 3 笔（指派转入股票 2 笔、行权转入股票 1 笔）"; null when none. */
export function excludedText(winLoss: StatisticsWinLoss): string | null {
  if (winLoss.excludedCount === 0) return null
  const parts = winLoss.excluded.map((item) => ({
    label: EXCLUDED_REASON_LABELS[item.reason],
    count: item.count,
  }))
  const reasons =
    parts.length === 1 && parts[0] !== undefined
      ? parts[0].label
      : parts.map((part) => `${part.label} ${String(part.count)} 笔`).join('、')
  return `未计入 ${String(winLoss.excludedCount)} 笔（${reasons}）`
}

/** Backend percent string (scale 1) as "75.0%"; null → "—". No rounding. */
export function percentText(value: string | null): string {
  return value === null ? EMPTY_VALUE : `${value}%`
}

/** Backend ratio string as is ("1.13"); null → "—". */
export function ratioText(value: string | null): string {
  return value ?? EMPTY_VALUE
}

/** "YYYY-MM-DD" → "MM-DD" (date formatting only). */
function monthDay(date: string): string {
  return date.length >= 10 ? date.slice(5, 10) : date
}

/** Q282 week label "12-14 ~ 12-20" from the backend's Monday / Sunday. */
export function weekLabel(weekStart: string, weekEnd: string): string {
  return `${monthDay(weekStart)} ~ ${monthDay(weekEnd)}`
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
