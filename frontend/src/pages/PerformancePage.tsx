import { Alert, Button, Card, Col, Empty, Form, Radio, Row, Skeleton, Space, Tag, Typography } from 'antd'
import { useId, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAccount } from '../account/AccountContext'
import { ALL_ACCOUNTS_LABEL } from '../account/allAccountsLabels'
import { useAccountQuery } from '../account/useAccountQuery'
import { accountValueHistoryQueryKeys, getAccountValueHistory } from '../api/accountValueHistory'
import type {
  AccountValueHistoryResponse,
  AccountValueRange,
  MoneyString,
  RangePnlBreakdown as RangePnlBreakdownData,
} from '../api/types'
import { PerformanceCharts } from '../components/performance/PerformanceCharts'
import { PerformanceDetails } from '../components/performance/PerformanceDetails'
import {
  BREAKDOWN_HIDE_TEXT,
  BREAKDOWN_SHOW_TEXT,
  PERFORMANCE_EMPTY_TEXT,
  PERFORMANCE_NO_VALUE_IN_RANGE_TEXT,
  PERFORMANCE_NOTE,
  PERFORMANCE_ONE_POINT_TEXT,
  PERFORMANCE_RANGE_LABELS,
  PERFORMANCE_TITLE,
  POINT_STATUS_LABELS,
} from '../components/performance/performanceLabels'
import {
  isBreakdownOpen,
  parsePerformanceSearch,
  PERFORMANCE_RANGES,
  toPerformanceParams,
  toPerformanceSearch,
  validatePerformanceSearch,
  withBreakdownOpen,
} from '../components/performance/performanceSearch'
import { RangePnlBreakdown } from '../components/performance/RangePnlBreakdown'
import { RangePnlHelp } from '../components/performance/RangePnlHelp'
import { SignedMoney } from '../components/position/PositionCells'
import { QueryError } from '../components/QueryError'
import { CustomRangeForm, FieldError } from '../components/statistics/CustomRangeForm'
import { rangeFieldErrors } from '../components/statistics/rangeFieldErrors'
import { EMPTY_VALUE, formatMoney } from '../utils/format'

interface SummaryCardProps {
  testId: string
  label: string
  value: MoneyString | null
  /** P&L: with sign and colour. */
  signed?: boolean
  note: ReactNode
  /** Next to the label. */
  help?: ReactNode
  /** Under the note. */
  action?: ReactNode
  /** A click anywhere on the card; keyboard users have the button in `action`. */
  onClick?: () => void
}

function SummaryCard({ testId, label, value, signed = false, note, help, action, onClick }: SummaryCardProps) {
  return (
    <Card
      size="small"
      style={{ height: '100%' }}
      hoverable={onClick !== undefined}
      onClick={onClick}
      data-testid={`${testId}-card`}
    >
      <Typography.Text type="secondary" style={{ display: 'block' }}>
        {label}
        {help}
      </Typography.Text>
      <div style={{ fontSize: 22, fontWeight: 600 }}>
        {signed && value !== null ? (
          <SignedMoney value={value} testId={testId} />
        ) : (
          <span data-testid={testId}>{formatMoney(value)}</span>
        )}
      </div>
      <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid={`${testId}-note`}>
        {note}
      </Typography.Text>
      {action}
    </Card>
  )
}

interface BreakdownState {
  /** Of the tables, for `aria-controls`. */
  id: string
  /** Null: nothing to open for this range. */
  value: RangePnlBreakdownData | null
  open: boolean
  onToggle: () => void
}

interface SummaryCardsProps {
  data: AccountValueHistoryResponse
  breakdown: BreakdownState
}

function SummaryCards({ data, breakdown: { id, value, open, onToggle } }: SummaryCardsProps) {
  const { latest, rangePnl, rangePnlFromDate, rangePnlToDate } = data.summary
  // Without a breakdown the card cannot open, but one left open by another range can be closed.
  const canToggle = value !== null || open
  const closeNote = latest === null ? EMPTY_VALUE : `${latest.date} 收盘`
  return (
    <Row gutter={[16, 16]} data-testid="perf-cards">
      <Col xs={24} sm={12} xl={6}>
        <SummaryCard
          testId="perf-total-value"
          label="总值"
          value={latest?.totalValue ?? null}
          note={
            <>
              {closeNote}
              {latest?.status === 'ESTIMATED' && (
                <Tag color="warning" style={{ marginInlineStart: 8 }} data-testid="perf-latest-estimated">
                  {POINT_STATUS_LABELS.ESTIMATED}
                </Tag>
              )}
            </>
          }
        />
      </Col>
      <Col xs={24} sm={12} xl={6}>
        <SummaryCard testId="perf-net-invested" label="净投入" value={latest?.netInvested ?? null} note={closeNote} />
      </Col>
      <Col xs={24} sm={12} xl={6}>
        <SummaryCard
          testId="perf-cumulative-pnl"
          label="累计盈亏"
          value={latest?.cumulativePnl ?? null}
          signed
          note={latest === null ? EMPTY_VALUE : `从第一条记录起，至 ${latest.date}`}
        />
      </Col>
      <Col xs={24} sm={12} xl={6}>
        <SummaryCard
          testId="perf-range-pnl"
          label="区间盈亏"
          value={rangePnl}
          signed
          note={
            rangePnlFromDate === null || rangePnlToDate === null
              ? EMPTY_VALUE
              : `${rangePnlFromDate} ~ ${rangePnlToDate}`
          }
          help={<RangePnlHelp fromDate={rangePnlFromDate} />}
          onClick={canToggle ? onToggle : undefined}
          action={
            canToggle && (
              // No handler of its own: its click (also from Enter / Space) bubbles to the card.
              <Button
                type="link"
                size="small"
                style={{ display: 'block', padding: 0 }}
                aria-expanded={open}
                aria-controls={open ? id : undefined}
                data-testid="perf-breakdown-toggle"
              >
                {open ? BREAKDOWN_HIDE_TEXT : BREAKDOWN_SHOW_TEXT}
              </Button>
            )
          }
        />
      </Col>
    </Row>
  )
}

interface PerformanceContentProps {
  data: AccountValueHistoryResponse
  showAccount: boolean
  breakdownOpen: boolean
  onToggleBreakdown: () => void
}

function PerformanceContent({ data, showAccount, breakdownOpen, onToggleBreakdown }: PerformanceContentProps) {
  const breakdownId = useId()
  const { points, summary } = data
  // `?? null`: a backend older than FEAT-066 leaves the field out.
  const breakdown = summary.breakdown ?? null
  const details = <PerformanceDetails points={points} summary={summary} showAccount={showAccount} />
  if (data.firstValuedDate === null) {
    return (
      <Space orientation="vertical" size={16} style={{ width: '100%' }}>
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={<span data-testid="perf-empty">{PERFORMANCE_EMPTY_TEXT}</span>}
        />
        {/* Days may still be listed as gaps, with the reason there is no total. */}
        {details}
      </Space>
    )
  }
  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <SummaryCards
        data={data}
        breakdown={{ id: breakdownId, value: breakdown, open: breakdownOpen, onToggle: onToggleBreakdown }}
      />
      {breakdownOpen && <RangePnlBreakdown id={breakdownId} breakdown={breakdown} />}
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

/**
 * 账户表现 page (FEAT-064): total value, net invested and cumulative P&L at each trading day's
 * close, for one account or 全部账户, from one `GET /api/account-value-history`. The range is in
 * the URL (`range`, `startDate`, `endDate`; default 全部), as is the open 区间盈亏 breakdown
 * (FEAT-066, `breakdown=1`). Every figure comes from the backend.
 */
export function PerformancePage() {
  const { account, isAllAccounts } = useAccount()
  const [searchParams, setSearchParams] = useSearchParams()
  const search = parsePerformanceSearch(searchParams)
  const breakdownOpen = isBreakdownOpen(searchParams)
  const showRange = (next: URLSearchParams) => {
    setSearchParams(withBreakdownOpen(next, breakdownOpen))
  }
  const clientErrors = validatePerformanceSearch(search)
  const params = toPerformanceParams(search)
  // 自定义 picked but not yet applied: show the date fields, keep the current charts.
  const [customOpen, setCustomOpen] = useState(false)

  const { data, error, isFetching, refetch } = useAccountQuery({
    queryKey: accountValueHistoryQueryKeys.range(params),
    queryFn: ({ signal }) => getAccountValueHistory(params, signal),
    enabled: Object.keys(clientErrors).length === 0,
  })

  const fieldErrors = { ...rangeFieldErrors(error), ...clientErrors }
  const showCustom = customOpen || search.range === 'CUSTOM'
  const customInitial =
    search.range === 'CUSTOM'
      ? { startDate: search.startDate, endDate: search.endDate }
      : { startDate: data?.startDate ?? '', endDate: data?.endDate ?? '' }

  let content: ReactNode
  if (Object.keys(fieldErrors).length > 0) {
    content = (
      <Alert
        type="warning"
        showIcon
        title={<span data-testid="perf-invalid">时间范围有误，请修改后重新查询，或选择其它范围</span>}
      />
    )
  } else if (error && !isFetching) {
    content = (
      <QueryError
        title="无法加载账户表现"
        error={error}
        retrying={isFetching}
        onRetry={() => void refetch()}
        testIdPrefix="perf"
        retryLabel="重新加载"
      />
    )
  } else if (data === undefined) {
    content = (
      <div data-testid="perf-loading">
        <Skeleton active paragraph={{ rows: 8 }} />
      </div>
    )
  } else {
    content = (
      <PerformanceContent
        data={data}
        showAccount={isAllAccounts}
        breakdownOpen={breakdownOpen}
        onToggleBreakdown={() => {
          setSearchParams(withBreakdownOpen(searchParams, !breakdownOpen), { replace: true })
        }}
      />
    )
  }

  return (
    <Card title={PERFORMANCE_TITLE} data-testid="performance-page">
      <Space orientation="vertical" size={16} style={{ width: '100%' }}>
        <Form layout="inline">
          <Form.Item
            label="时间范围"
            style={{ maxWidth: '100%' }}
            validateStatus={fieldErrors.range === undefined ? undefined : 'error'}
            help={
              fieldErrors.range === undefined ? undefined : (
                <FieldError testId="perf-range-error" text={fieldErrors.range} />
              )
            }
          >
            <div data-testid="perf-range">
              <Radio.Group
                optionType="button"
                buttonStyle="solid"
                style={{ display: 'flex', flexWrap: 'wrap', rowGap: 8 }}
                value={showCustom ? 'CUSTOM' : search.range}
                onChange={(event) => {
                  const range = event.target.value as AccountValueRange
                  setCustomOpen(range === 'CUSTOM')
                  if (range !== 'CUSTOM') showRange(toPerformanceSearch(range))
                }}
              >
                {PERFORMANCE_RANGES.map((range) => (
                  <Radio.Button key={range} value={range}>
                    {/* testid on the visible text (antd's radio input is hidden), so E2E can click it. */}
                    <span data-testid={`perf-range-${range}`}>{PERFORMANCE_RANGE_LABELS[range]}</span>
                  </Radio.Button>
                ))}
              </Radio.Group>
            </div>
          </Form.Item>
        </Form>
        {showCustom && (
          <CustomRangeForm
            key={JSON.stringify(customInitial)}
            testIdPrefix="perf"
            initialValues={customInitial}
            errors={fieldErrors}
            onApply={(dates) => {
              setCustomOpen(false)
              showRange(toPerformanceSearch('CUSTOM', dates))
            }}
          />
        )}
        <Typography.Text type="secondary" data-testid="perf-header">
          账户{' '}
          <span data-testid="perf-account-name">
            {isAllAccounts ? ALL_ACCOUNTS_LABEL : (account?.name ?? EMPTY_VALUE)}
          </span>
        </Typography.Text>
        {content}
      </Space>
    </Card>
  )
}
