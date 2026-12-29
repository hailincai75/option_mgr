import type { ReportRange } from '../../api/types'

/** FEAT-069 texts of the 盈亏分析 page. */

export const ANALYSIS_TITLE = '盈亏分析'

export const RANGE_LABELS: Record<ReportRange, string> = {
  LAST_1_MONTH: '近 1 个月',
  LAST_3_MONTHS: '近 3 个月',
  THIS_YEAR: '今年',
  LAST_12_MONTHS: '近 12 个月',
  ALL: '全部',
  CUSTOM: '自定义',
}

export const ALL_TIME_TEXT = '全部时间'

export const TRADES_NEEDS_ACCOUNT_TEXT = '交易分析需要选择一个账户'

export const CARDS_NOTE =
  '总值、净投入和区间盈亏按收盘价，累计盈亏按最新行情，盘中不能直接相减。'

/** FEAT-063 rule 5. */
export const COMPOSITION_NOTE =
  '卖出期权在平仓、作废、被指派 / 行权之前，收到的权利金不计入已实现，而是体现在未实现（权利金 − 当前买回成本）；未实现已含开仓手续费、未扣平仓手续费，按行情计算，仅供参考。'

export const REALIZED_NOTE =
  '已实现盈亏来自期权平仓、到期作废和股票卖出，已含手续费；不含入金、出金、账户费用、股息和利息（见总览）；股票转入（期初持仓）和买入没有已实现盈亏。'

export const REALIZED_EMPTY_TEXT = '所选范围内没有平仓记录'

/** FEAT-070, in the 按标的 table. */
export const UNASSIGNED_SYMBOL_TEXT = '未填标的'
export const SYMBOL_DIVIDENDS_NOTE = '股息不计入已实现合计。'

export const MONTH_CHART_NOTE = '按平仓（事件）时间的美东月归属；图包含没有记录的月份，表只列有记录的月份。'
export const SYMBOL_CHART_NOTE = '每个标的期权 + 股票的已实现盈亏合计，从高到低。'
