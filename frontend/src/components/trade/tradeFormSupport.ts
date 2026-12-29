import type { QueryClient } from '@tanstack/react-query'
import type { RuleObject } from 'antd/es/form'
import { adhocClosureAlertQueryKeys } from '../../api/adhocClosureAlerts'
import { auditLogQueryKeys } from '../../api/auditLog'
import { cashQueryKeys } from '../../api/cash'
import { closedTradeQueryKeys } from '../../api/closedTrades'
import { dashboardQueryKeys, pnlSummaryQueryKeys } from '../../api/dashboard'
import { ApiError } from '../../api/client'
import { optionPositionQueryKeys } from '../../api/optionPositions'
import { expirationAlertQueryKeys } from '../../api/expirationAlerts'
import { greeksSummaryQueryKeys } from '../../api/greeksSummary'
import { underlyingSummaryQueryKeys } from '../../api/underlyingSummary'
import { unrealizedSummaryQueryKeys } from '../../api/unrealizedSummary'
import { optionRollQueryKeys } from '../../api/optionRolls'
import { optionTradeQueryKeys } from '../../api/optionTrades'
import { accountValueHistoryQueryKeys } from '../../api/accountValueHistory'
import { statisticsQueryKeys } from '../../api/statistics'
import { stockPositionQueryKeys, stockTradeQueryKeys } from '../../api/stockTrades'
import type { ClosingAction, OptionTrade } from '../../api/types'

/** Shared pieces of the trade entry form (录入交易) and the close form (持仓页"平仓"). */

export interface SubmitError {
  code: string
  message: string
}

/** antd rule from a `(value) => message | null` validator. */
export function toRule(validate: (value: unknown) => string | null): RuleObject {
  return {
    validator: (_rule, value: unknown) => {
      const error = validate(value)
      return error === null ? Promise.resolve() : Promise.reject(new Error(error))
    },
  }
}

/**
 * Puts backend `details[]` under the form fields of the same name and returns the error to show
 * above the submit button (422 messages verbatim, unmapped details appended), or null when every
 * detail went to a field.
 */
export function applySubmitError<F extends string>(
  fieldNames: readonly F[],
  error: Error,
  setFieldErrors: (fields: { name: F; errors: string[] }[]) => void,
): SubmitError | null {
  if (!(error instanceof ApiError)) return { code: 'UNKNOWN', message: error.message }
  const isField = (field: string): field is F =>
    (fieldNames as readonly string[]).includes(field)
  const grouped = new Map<F, string[]>()
  const unmapped: string[] = []
  for (const detail of error.details) {
    if (isField(detail.field)) {
      grouped.set(detail.field, [...(grouped.get(detail.field) ?? []), detail.message])
    } else {
      unmapped.push(`${detail.field}: ${detail.message}`)
    }
  }
  setFieldErrors([...grouped.entries()].map(([name, errors]) => ({ name, errors })))
  if (grouped.size > 0 && unmapped.length === 0) return null
  return {
    code: error.code,
    message: unmapped.length > 0 ? `${error.message}（${unmapped.join('；')}）` : error.message,
  }
}

/**
 * After any saved, edited or deleted trade / transfer / stock trade: cash summary and ledger,
 * trades (lists and details), positions, closed trades (FEAT-006), the home dashboard and P&L
 * summary (FEAT-008), stock trades and stock positions (FEAT-011) and the audit log refresh
 * without reload. FEAT-040: closed trades, P&L summary and dashboard include stock sales (and the
 * stock position count), so stock writes refresh them too — this one rule already covers it.
 */
export async function refreshAfterChange(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: cashQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: optionTradeQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: optionPositionQueryKeys.all }),
    // FEAT-017: the account totals follow the positions.
    queryClient.invalidateQueries({ queryKey: unrealizedSummaryQueryKeys.all }),
    // FEAT-023: the 按标的 card summaries follow the positions and realized P&L.
    queryClient.invalidateQueries({ queryKey: underlyingSummaryQueryKeys.all }),
    // FEAT-019: the per-symbol Greeks summary follows the positions too.
    queryClient.invalidateQueries({ queryKey: greeksSummaryQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: auditLogQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: closedTradeQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: dashboardQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: pnlSummaryQueryKeys.all }),
    // FEAT-011: stock trades and positions (cash changes from deposits / withdrawals do not
    // change them, but refreshing every domain keeps one rule for every write).
    queryClient.invalidateQueries({ queryKey: stockTradeQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: stockPositionQueryKeys.all }),
    // FEAT-042: ad-hoc closure alerts count option positions, so they refresh with them.
    queryClient.invalidateQueries({ queryKey: adhocClosureAlertQueryKeys.all }),
    // FEAT-031: 交易分析 and the expiration weeks follow every trade, close, expiration / assignment / exercise,
    // expiration adjustment, edit, delete and stock trade.
    queryClient.invalidateQueries({ queryKey: statisticsQueryKeys.all }),
    // FEAT-064: past days are recalculated from the current records (rule 5).
    queryClient.invalidateQueries({ queryKey: accountValueHistoryQueryKeys.all }),
    // FEAT-024: roll chains and suggestions are derived from the current option records.
    queryClient.invalidateQueries({ queryKey: optionRollQueryKeys.all }),
    // FEAT-065: expiration / assignment alerts follow the positions.
    queryClient.invalidateQueries({ queryKey: expirationAlertQueryKeys.all }),
  ])
}

/** After a newly recorded trade (FEAT-001 / FEAT-004). */
export async function refreshAfterTradeSaved(
  queryClient: QueryClient,
  trade: OptionTrade,
): Promise<void> {
  await refreshAfterChange(queryClient)
  queryClient.setQueryData(optionTradeQueryKeys.detail(trade.id), trade)
}

/** Net-amount label by action: paid (BTO / BTC) or received (STO / STC). */
export function netAmountLabel(action: string | undefined): string {
  if (action === 'STO' || action === 'STC') return '实收净额（已扣手续费）'
  if (action === 'BTO' || action === 'BTC') return '实付总额（含手续费）'
  return '净额（含手续费）'
}

export function isClosingAction(action: string | undefined): action is ClosingAction {
  return action === 'BTC' || action === 'STC'
}
