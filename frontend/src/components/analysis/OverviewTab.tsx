import { Alert, Empty, Skeleton, Space, Typography } from 'antd'
import { useId } from 'react'
import type { AccountValueHistoryResponse, PnlSummary } from '../../api/types'
import { PerformanceCharts } from '../performance/PerformanceCharts'
import { PerformanceDetails } from '../performance/PerformanceDetails'
import {
  PERFORMANCE_EMPTY_TEXT,
  PERFORMANCE_NO_VALUE_IN_RANGE_TEXT,
  PERFORMANCE_NOTE,
  PERFORMANCE_ONE_POINT_TEXT,
} from '../performance/performanceLabels'
import { RangePnlBreakdown } from '../performance/RangePnlBreakdown'
import { SignedMoney } from '../position/PositionCells'
import { QueryError } from '../QueryError'
import type { ChartQueryState } from '../statistics/ChartCard'
import { CARDS_NOTE } from './analysisLabels'
import { OverviewCards, type Loaded } from './OverviewCards'
import { PnlComposition } from './PnlComposition'

function loaded<T>({ data, error, isFetching }: ChartQueryState<T>): Loaded<T> {
  return error && !isFetching ? null : data
}

/** Charts, gap / estimated days and daily figures, all at the close (FEAT-064). */
function HistorySection({ data, showAccount }: { data: AccountValueHistoryResponse; showAccount: boolean }) {
  const { points, summary } = data
  // Without any total, days may still be listed as gaps, with the reason.
  const details = <PerformanceDetails points={points} summary={summary} showAccount={showAccount} />
  if (data.firstValuedDate === null) {
    return (
      <>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={<span data-testid="perf-empty">{PERFORMANCE_EMPTY_TEXT}</span>}
        />
        {details}
      </>
    )
  }
  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      {summary.valuedCount === 0 && (
        <Alert type="info" showIcon title={<span data-testid="perf-no-value-in-range">{PERFORMANCE_NO_VALUE_IN_RANGE_TEXT}</span>} />
      )}
      {summary.valuedCount === 1 && (
        <Alert type="info" showIcon title={<span data-testid="perf-one-point">{PERFORMANCE_ONE_POINT_TEXT}</span>} />
      )}
      {summary.valuedCount > 0 && <PerformanceCharts points={points} showAccount={showAccount} />}
      <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid="perf-note">
        {PERFORMANCE_NOTE}
      </Typography.Text>
      {details}
    </Space>
  )
}

/** Dividends, interest and fees of the range; 全部 has them in the composition table. */
function RangeAmounts({ summary }: { summary: PnlSummary }) {
  if (summary.period.range === 'ALL') return null
  const amounts = [
    { id: 'pnl-dividends', label: '股息', value: summary.dividends },
    { id: 'pnl-interest', label: '利息', value: summary.interest },
    { id: 'pnl-account-fees', label: '账户费用', value: summary.accountFees },
  ].flatMap(({ value, ...rest }) => (value == null ? [] : [{ ...rest, value }]))
  if (amounts.length === 0) return null
  return (
    <Space size={[24, 4]} wrap>
      {amounts.map(({ id, label, value }) => (
        <div key={id} data-testid={`${id}-line`}>
          所选范围内的{label} <SignedMoney value={value} testId={id} />
        </div>
      ))}
    </Space>
  )
}

interface OverviewTabProps {
  /** At the latest quotes; fails and retries on its own. */
  summary: ChartQueryState<PnlSummary>
  /** At the close; fails and retries on its own. */
  history: ChartQueryState<AccountValueHistoryResponse>
  /** 全部账户: reasons name the account. */
  showAccount: boolean
  breakdownOpen: boolean
  onToggleBreakdown: () => void
}

/** FEAT-069 总览 tab: how much was made, where it comes from, and the history. */
export function OverviewTab({ summary, history, showAccount, breakdownOpen, onToggleBreakdown }: OverviewTabProps) {
  const breakdownId = useId()
  const pnl = loaded(summary)
  const values = loaded(history)
  // `?? null`: a backend older than FEAT-066 leaves the field out.
  const breakdown = values?.summary.breakdown ?? null
  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }} data-testid="performance-page">
      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
        <OverviewCards
          history={values}
          summary={pnl}
          breakdown={{
            id: breakdownId,
            available: breakdown !== null,
            open: breakdownOpen,
            onToggle: onToggleBreakdown,
          }}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid="perf-cards-note">
          {CARDS_NOTE}
        </Typography.Text>
      </Space>
      {breakdownOpen && values && <RangePnlBreakdown id={breakdownId} breakdown={breakdown} />}

      {summary.error && pnl === null && (
        <QueryError
          title="无法加载累计盈亏"
          error={summary.error}
          retrying={summary.isFetching}
          onRetry={() => void summary.refetch()}
          testIdPrefix="pnl"
        />
      )}
      {pnl === undefined && (
        <div data-testid="pnl-loading">
          <Skeleton active paragraph={{ rows: 4 }} />
        </div>
      )}
      {pnl && (
        <>
          <PnlComposition summary={pnl} />
          <RangeAmounts summary={pnl} />
        </>
      )}

      {history.error && values === null && (
        <QueryError
          title="无法加载总值和走势"
          error={history.error}
          retrying={history.isFetching}
          onRetry={() => void history.refetch()}
          testIdPrefix="perf"
          retryLabel="重新加载"
        />
      )}
      {values === undefined && (
        <div data-testid="perf-loading">
          <Skeleton active paragraph={{ rows: 8 }} />
        </div>
      )}
      {values && <HistorySection data={values} showAccount={showAccount} />}
    </Space>
  )
}
