/** Texts of 当前持仓按到期周 on the positions page (FEAT-031 chart F, moved there by FEAT-069). */

export const EXPIRATION_WEEKS_TITLE = '当前持仓按到期周'
export const EXPIRATION_WEEKS_NOTE =
  '当前全部期权持仓（不受到期筛选影响）按到期日所在周（美东周一至周日）分组；柱高为冻结现金。'
/** Q366. */
export const EXPIRATION_WEEKS_NEEDS_ACCOUNT_TEXT = '选择一个账户后查看'
export const EXPIRATION_WEEKS_EMPTY_TEXT = '当前没有期权持仓'

export const EXPIRED_UNPROCESSED_LABEL = '已过期未处理'

/** "YYYY-MM-DD" → "MM-DD" (date formatting only). */
function monthDay(date: string): string {
  return date.length >= 10 ? date.slice(5, 10) : date
}

/** Q282 week label "12-14 ~ 12-20" from the backend's Monday / Sunday. */
export function weekLabel(weekStart: string, weekEnd: string): string {
  return `${monthDay(weekStart)} ~ ${monthDay(weekEnd)}`
}
