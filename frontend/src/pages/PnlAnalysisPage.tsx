import { Alert, Card, Space, Tabs, Typography } from 'antd'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAccount } from '../account/AccountContext'
import { ALL_ACCOUNTS_LABEL } from '../account/allAccountsLabels'
import { useAccountQuery } from '../account/useAccountQuery'
import { accountValueHistoryQueryKeys, getAccountValueHistory } from '../api/accountValueHistory'
import { getPnlSummary, pnlSummaryQueryKeys } from '../api/dashboard'
import { getStatistics, statisticsQueryKeys } from '../api/statistics'
import type { ReportPeriod, ReportRange } from '../api/types'
import { AllAccountsPlaceholder } from '../components/account/AllAccountsPlaceholder'
import {
  ALL_TIME_TEXT,
  ANALYSIS_TITLE,
  RANGE_LABELS,
  TRADES_NEEDS_ACCOUNT_TEXT,
} from '../components/analysis/analysisLabels'
import { AnalysisRange } from '../components/analysis/AnalysisRange'
import {
  isBreakdownOpen,
  parseRange,
  parseTab,
  toRangeParams,
  validateRange,
  withBreakdownOpen,
  withRange,
  withTab,
  type AnalysisTab,
} from '../components/analysis/analysisSearch'
import { OverviewTab } from '../components/analysis/OverviewTab'
import { rangeFieldErrors } from '../components/analysis/rangeFieldErrors'
import { RealizedTab } from '../components/analysis/RealizedTab'
import { TradesTab } from '../components/analysis/TradesTab'
import { useUpdateSearch } from '../components/analysis/useUpdateSearch'
import { EMPTY_VALUE } from '../utils/format'

const TAB_LABELS: Record<AnalysisTab, string> = {
  overview: '总览',
  realized: '已实现',
  trades: '交易分析',
}

/** "截至 …（美东）· 范围 起 ~ 止"; only the range's name while its dates are not known. */
function PeriodText({ range, period }: { range: ReportRange; period: ReportPeriod | undefined }) {
  let dates: ReactNode = RANGE_LABELS[range]
  if (range === 'ALL') dates = ALL_TIME_TEXT
  else if (period !== undefined) {
    dates = (
      <>
        <span data-testid="stats-effective-start">{period.startDate ?? EMPTY_VALUE}</span> ~{' '}
        <span data-testid="stats-effective-end">{period.endDate}</span>
      </>
    )
  }
  return (
    <>
      {period !== undefined && (
        <>
          {' '}
          · 截至 <span data-testid="stats-as-of">{period.asOfDate}</span>（美东）
        </>
      )}{' '}
      · 范围 <span data-testid="stats-effective-range">{dates}</span>
    </>
  )
}

/**
 * 盈亏分析 page (FEAT-069): 总览, 已实现 and 交易分析 for one shared time range. Tab, range and the
 * open breakdown are in the URL. Only the shown tab requests its data; 总览 and 已实现 share the
 * `pnl-summary` request. Every figure and date comes from the backend.
 */
export function PnlAnalysisPage() {
  const { account, isAllAccounts } = useAccount()
  const [searchParams] = useSearchParams()
  const updateSearch = useUpdateSearch()
  const tab = parseTab(searchParams)
  const search = parseRange(searchParams)
  const params = toRangeParams(search)
  const clientErrors = validateRange(search)
  const valid = Object.keys(clientErrors).length === 0

  const summary = useAccountQuery({
    queryKey: pnlSummaryQueryKeys.detail(params),
    queryFn: ({ signal }) => getPnlSummary(params, signal),
    enabled: valid && tab !== 'trades',
  })
  const history = useAccountQuery({
    queryKey: accountValueHistoryQueryKeys.range(params),
    queryFn: ({ signal }) => getAccountValueHistory(params, signal),
    enabled: valid && tab === 'overview',
  })
  const statistics = useAccountQuery({
    queryKey: statisticsQueryKeys.charts(params),
    queryFn: ({ signal }) => getStatistics(params, signal),
    // Q272: single account only.
    enabled: valid && tab === 'trades' && !isAllAccounts,
  })
  const shown = { overview: [summary, history], realized: [summary], trades: [statistics] }[tab]
  const period = valid ? shown.find((query) => query.data?.period !== undefined)?.data?.period : undefined
  const errors = Object.assign({}, ...shown.map((query) => rangeFieldErrors(query.error)), clientErrors) as typeof clientErrors

  const breakdownOpen = isBreakdownOpen(searchParams)

  const content = (): ReactNode => {
    if (Object.keys(errors).length > 0) {
      return (
        <Alert
          type="warning"
          showIcon
          title={<span data-testid="perf-invalid">时间范围有误，请修改后重新查询，或选择其它范围</span>}
        />
      )
    }
    switch (tab) {
      case 'overview':
        return (
          <OverviewTab
            summary={summary}
            history={history}
            showAccount={isAllAccounts}
            breakdownOpen={breakdownOpen}
            onToggleBreakdown={() => {
              updateSearch((newest) => withBreakdownOpen(newest, !isBreakdownOpen(newest)), { replace: true })
            }}
          />
        )
      case 'realized':
        return <RealizedTab query={summary} />
      case 'trades':
        return isAllAccounts ? (
          <AllAccountsPlaceholder message={TRADES_NEEDS_ACCOUNT_TEXT} />
        ) : (
          <TradesTab query={statistics} />
        )
    }
  }

  return (
    <Card title={ANALYSIS_TITLE} data-testid="pnl-analysis-page">
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        <AnalysisRange
          search={search}
          errors={errors}
          period={period}
          onChange={(range, dates) => {
            updateSearch((newest) =>
              range !== 'CUSTOM' && parseRange(newest).range === range ? null : withRange(newest, range, dates),
            )
          }}
        />
        <Typography.Text type="secondary" data-testid="perf-header">
          账户{' '}
          <span data-testid="perf-account-name">
            {isAllAccounts ? ALL_ACCOUNTS_LABEL : (account?.name ?? EMPTY_VALUE)}
          </span>
          {search.range !== null && <PeriodText range={search.range} period={period} />}
        </Typography.Text>
        <Tabs
          activeKey={tab}
          // Not onChange: it ignores a click on the tab still shown while another one is on its way.
          onTabClick={(key) => {
            updateSearch((newest) => (parseTab(newest) === key ? null : withTab(newest, key)))
          }}
          destroyOnHidden
          data-testid="pnl-analysis-tabs"
          items={(Object.keys(TAB_LABELS) as AnalysisTab[]).map((key) => ({
            key,
            label: <span data-testid={`pnl-tab-${key}`}>{TAB_LABELS[key]}</span>,
            children: key === tab ? content() : null,
          }))}
        />
      </Space>
    </Card>
  )
}
