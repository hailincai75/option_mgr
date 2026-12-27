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
  '按每个交易日收盘报价计算，仅供参考。入金、出金和股票转入不算盈利；利息、股息未计入盈利。补录或修改过去的记录后，历史数字会随之变化。'

export const PERFORMANCE_EMPTY_TEXT = '还没有收盘记录。应用在交易日 16:20 后运行时会自动记录'
export const PERFORMANCE_ONE_POINT_TEXT = '至少两个交易日才能看走势'
/** The account has totals, but none in the selected range. */
export const PERFORMANCE_NO_VALUE_IN_RANGE_TEXT = '所选范围内没有总值'

export const POINT_STATUS_LABELS: Record<AccountValueStatus, string> = {
  OK: '正常',
  ESTIMATED: '估算',
  GAP: '缺口',
}

/** Backend text as is; 全部账户 also names the account (the message never does). */
export function reasonText(reason: AccountValueReason, showAccount: boolean): string {
  return showAccount ? `${reason.accountName}：${reason.message}` : reason.message
}
