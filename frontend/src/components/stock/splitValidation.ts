import { todayNY } from './stockValidation'

/**
 * FEAT-028 client-side checks for 拆股 / 合股 and 零股入账. Messages match the contract's
 * `VALIDATION_ERROR` texts; the backend has the final say (R1–R11, its own clock).
 */

export const SPLIT_RATIO_MAX = 1000
export const SPLIT_NOTE_MAX_LENGTH = 500

export const RATIO_REQUIRED = '比例不能为空'
/** R5 (contract wording). */
export const RATIO_INVALID = '比例两边须为 1–1000 的整数且不相等'
export const SPLIT_RATIO_HINT = '8 并 1 填 8 : 1；1 拆 2 填 1 : 2'
export const SPLIT_FRACTION_NOTE = '零股现金到账后在持仓页入账'

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** A whole number 1–1000 typed by the user, or null when it is not one. */
export function parseRatio(value: unknown): number | null {
  const text = asText(value)
  if (!/^\d+$/.test(text)) return null
  const ratio = Number(text)
  return ratio >= 1 && ratio <= SPLIT_RATIO_MAX ? ratio : null
}

/** One side of the ratio: required, integer 1–1000. */
export function validateRatio(value: unknown): string | null {
  if (asText(value) === '') return RATIO_REQUIRED
  return parseRatio(value) === null ? RATIO_INVALID : null
}

/** The 新 side: also must differ from 旧 (reported on ratioNew, like the backend). */
export function validateRatioNew(value: unknown, ratioOld: unknown): string | null {
  const own = validateRatio(value)
  if (own !== null) return own
  const old = parseRatio(ratioOld)
  return old !== null && old === parseRatio(value) ? RATIO_INVALID : null
}

/** "合股" (新 < 旧) / "拆股" (新 > 旧); null while the ratio is incomplete or equal. */
export function splitKindText(ratioOld: unknown, ratioNew: unknown): '合股' | '拆股' | null {
  const old = parseRatio(ratioOld)
  const next = parseRatio(ratioNew)
  if (old === null || next === null || old === next) return null
  return next < old ? '合股' : '拆股'
}

const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** 生效日: required, not after today (R1; rough check against the browser clock). */
export function validateEffectiveDate(value: unknown, now: Date = new Date()): string | null {
  const text = asText(value)
  if (text === '') return '生效日不能为空'
  if (!LOCAL_DATE_PATTERN.test(text)) return '日期格式不正确'
  const today = todayNY(now)
  if (text > today) return `生效日不能晚于今天（${today}）`
  return null
}

export function validateSplitNote(value: unknown): string | null {
  const text = typeof value === 'string' ? value : ''
  return text.length > SPLIT_NOTE_MAX_LENGTH ? '备注最多 500 个字符' : null
}

/** Users may type thousands separators / spaces; stripped before validation and submit. */
export function normalizeFractionAmount(input: string): string {
  return input.replace(/[,\s]/g, '')
}

/** 到账金额: required, ≥ 0.00 (0.00 allowed), ≤ 2 decimals, ≤ 9,999,999,999,999.99. */
export function validateFractionAmount(value: unknown): string | null {
  const text = normalizeFractionAmount(typeof value === 'string' ? value : '')
  if (text === '') return '金额不能为空'
  if (/^-\d+(\.\d+)?$/.test(text)) return '金额不能为负数'
  if (!/^\+?\d+(\.\d+)?$/.test(text)) return '金额必须是数字'
  const [integer = '', fraction = ''] = text.replace(/^\+/, '').split('.')
  if (fraction.length > 2) return '金额最多 2 位小数'
  if (integer.replace(/^0+(?=\d)/, '').length > 13) return '金额过大'
  return null
}

/**
 * 到账日期: required, not before the split's effective date (R10, when known) and not after
 * today (today itself is allowed even before 16:00).
 */
export function validateReceivedDate(
  value: unknown,
  effectiveDate: string | null,
  now: Date = new Date(),
): string | null {
  const text = asText(value)
  if (text === '') return '到账日期不能为空'
  if (!LOCAL_DATE_PATTERN.test(text)) return '日期格式不正确'
  if (effectiveDate !== null && text < effectiveDate) {
    return `零股到账日期不能早于生效日（${effectiveDate}）`
  }
  if (text > todayNY(now)) return '到账日期不能晚于今天'
  return null
}
