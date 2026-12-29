import type { AccountValueRange, AccountValueReason, AccountValueStatus } from '../../api/types'

/** FEAT-064 texts. */

export const PERFORMANCE_TITLE = '账户表现'

export const PERFORMANCE_RANGE_LABELS: Record<AccountValueRange, string> = {
  LAST_1_MONTH: '近 1 个月',
  LAST_3_MONTHS: '近 3 个月',
  THIS_YEAR: '今年',
  ALL: '全部',
  CUSTOM: '自定义',
}

export const PERFORMANCE_NOTE =
  '按每个交易日收盘报价计算，仅供参考。入金、出金和股票转入不算盈利；账户费用计入亏损；利息、股息未计入盈利。补录或修改过去的记录后，历史数字会随之变化。'

export const PERFORMANCE_EMPTY_TEXT = '还没有收盘记录。应用在交易日 16:20 后运行时会自动记录'
export const PERFORMANCE_ONE_POINT_TEXT = '至少两个交易日才能看走势'
/** The account has totals, but none in the selected range. */
export const PERFORMANCE_NO_VALUE_IN_RANGE_TEXT = '所选范围内没有总值'

export const POINT_STATUS_LABELS: Record<AccountValueStatus, string> = {
  OK: '正常',
  ESTIMATED: '估算',
  GAP: '缺口',
}

/** FEAT-066 texts. */
export const RANGE_PNL_HELP_LABEL = '区间盈亏怎么算'
export const BREAKDOWN_SHOW_TEXT = '查看拆分'
export const BREAKDOWN_HIDE_TEXT = '收起拆分'
export const BREAKDOWN_UNAVAILABLE_TEXT = '至少两个有总值的交易日才能拆分'
export const BREAKDOWN_REALIZED_NOTE =
  '已实现从开仓算起。区间开始前已有的浮盈，在区间内平仓后会计入已实现，同时从未实现里减掉，合计只反映区间内的变化。'
export const BREAKDOWN_PENDING_FRACTION_NOTE = '拆股零股的现金到账前，成本暂时算作减少；到账后加回。'

/** The help next to 区间盈亏, one paragraph per entry; without a start day its date is left out. */
export function rangePnlHelpLines(fromDate: string | null): string[] {
  const start = fromDate === null ? '' : `（${fromDate} 收盘）`
  return [
    '区间盈亏 = 期末累计盈亏 − 期初累计盈亏。',
    '累计盈亏 = 总值 − 净投入，所以入金、出金不算盈亏。账户费用不减少净投入，算作亏损。',
    `期初是所选范围内第一个有收盘总值的日期${start}，那天和更早的盈亏不算在内。`,
    '选"全部"时也一样，而且期初可能晚于账户的第一条记录，所以和"累计盈亏"不同，相差的就是期初的累计盈亏。',
  ]
}

/** Backend text as is; 全部账户 also names the account (the message never does). */
export function reasonText(reason: AccountValueReason, showAccount: boolean): string {
  return showAccount ? `${reason.accountName}：${reason.message}` : reason.message
}
