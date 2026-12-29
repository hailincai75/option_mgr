import type { QueryClient } from '@tanstack/react-query'
import { accountValueHistoryQueryKeys } from '../../api/accountValueHistory'
import { pnlSummaryQueryKeys } from '../../api/dashboard'
import { marketDataQueryKeys } from '../../api/marketData'
import { optionPositionQueryKeys } from '../../api/optionPositions'
import { optionRollQueryKeys } from '../../api/optionRolls'
import { expirationAlertQueryKeys } from '../../api/expirationAlerts'
import { greeksSummaryQueryKeys } from '../../api/greeksSummary'
import { underlyingSummaryQueryKeys } from '../../api/underlyingSummary'
import { unrealizedSummaryQueryKeys } from '../../api/unrealizedSummary'
import { stockPositionQueryKeys } from '../../api/stockTrades'

/**
 * FEAT-016: after 立即刷新 or a manual override change, the quotes on the option and stock
 * positions (every account — quotes are shared) and the market data status reload.
 */
export async function refreshQuotes(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: optionPositionQueryKeys.all }),
    // FEAT-017: the account totals follow the positions.
    queryClient.invalidateQueries({ queryKey: unrealizedSummaryQueryKeys.all }),
    // FEAT-023: the 按标的 card summaries follow the positions and realized P&L.
    queryClient.invalidateQueries({ queryKey: underlyingSummaryQueryKeys.all }),
    // FEAT-019: the per-symbol Greeks summary follows the positions too.
    queryClient.invalidateQueries({ queryKey: greeksSummaryQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: stockPositionQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: marketDataQueryKeys.all }),
    // FEAT-063: the 盈亏分析 page shows the current unrealized totals too.
    queryClient.invalidateQueries({ queryKey: pnlSummaryQueryKeys.all }),
    // FEAT-064: a refresh or manual value can fill in the latest close (rule 7).
    queryClient.invalidateQueries({ queryKey: accountValueHistoryQueryKeys.all }),
    // FEAT-024: a chain's 当前盈亏 uses the unrealized P&L of its open lots.
    queryClient.invalidateQueries({ queryKey: optionRollQueryKeys.all }),
    // FEAT-065: in / out of the money and quote age.
    queryClient.invalidateQueries({ queryKey: expirationAlertQueryKeys.all }),
  ])
}
