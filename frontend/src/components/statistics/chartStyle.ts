import type { HTMLAttributes } from 'react'
import { decimalSign, formatMoney } from '../../utils/format'

/** Profit green / loss red (same as `SIGNED_MONEY_COLORS`), neutral grey for 0. */
export const PROFIT_COLOR = '#389e0d'
export const LOSS_COLOR = '#cf1322'
const NEUTRAL_COLOR = '#8c8c8c'
export const LINE_COLOR = '#1677ff'

export const CHART_HEIGHT = 280

export interface TooltipItem {
  name: string
  value: string
}

export function signColor(value: string): string {
  const sign = decimalSign(value)
  return sign > 0 ? PROFIT_COLOR : sign < 0 ? LOSS_COLOR : NEUTRAL_COLOR
}

export function signedText(value: string): string {
  return formatMoney(value, { signed: true })
}

/** antd's `onRow` result with a test id. */
export function rowTestId(testId: string): HTMLAttributes<HTMLElement> {
  return { 'data-testid': testId } as HTMLAttributes<HTMLElement>
}
