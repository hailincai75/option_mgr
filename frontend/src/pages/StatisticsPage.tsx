import { Alert, Button, Card, Col, Form, Input, Radio, Row, Space, Typography } from 'antd'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAccount } from '../account/AccountContext'
import { useAccountQuery } from '../account/useAccountQuery'
import { ApiError } from '../api/client'
import { getExpirationWeeks, getStatistics, statisticsQueryKeys } from '../api/statistics'
import type { StatisticsRange } from '../api/types'
import { AllAccountsPlaceholder } from '../components/account/AllAccountsPlaceholder'
import { ChartCard } from '../components/statistics/ChartCard'
import {
  BySymbolChart,
  EndingsChart,
  ExpirationWeeksChart,
  MonthlyPair,
  MonthlyPremiumChart,
  MonthlyRealizedChart,
  WinLossChart,
} from '../components/statistics/StatisticsCharts'
import {
  CHART_NOTES,
  CHART_TITLES,
  STATISTICS_NEEDS_ACCOUNT_TEXT,
  STATISTICS_RANGE_LABELS,
  STATISTICS_TITLE,
} from '../components/statistics/statisticsLabels'
import {
  isStatisticsField,
  parseStatisticsSearch,
  STATISTICS_RANGES,
  toStatisticsParams,
  toStatisticsSearch,
  validateStatisticsSearch,
  type StatisticsFieldErrors,
} from '../components/statistics/statisticsSearch'
import { EMPTY_VALUE } from '../utils/format'

const CHARTS_ERROR_TITLE = '无法加载统计'
const WEEKS_ERROR_TITLE = '无法加载当前持仓到期分布'

/** `VALIDATION_ERROR` / `BAD_REQUEST` details of the statistics request, by field. */
function serverFieldErrors(error: Error | null): StatisticsFieldErrors {
  const errors: StatisticsFieldErrors = {}
  if (!(error instanceof ApiError)) return errors
  if (error.code !== 'VALIDATION_ERROR' && error.code !== 'BAD_REQUEST') return errors
  for (const detail of error.details) {
    if (isStatisticsField(detail.field) && errors[detail.field] === undefined) {
      errors[detail.field] = detail.message
    }
  }
  return errors
}

function FieldError({ testId, text }: { testId: string; text: string }) {
  return <span data-testid={testId}>{text}</span>
}

interface CustomRangeFormProps {
  initialValues: { startDate: string; endDate: string }
  errors: StatisticsFieldErrors
  onApply: (dates: { startDate: string; endDate: string }) => void
}

/** 自定义: two New York dates (inclusive) and 查询; the URL changes only on 查询. */
function CustomRangeForm({ initialValues, errors, onApply }: CustomRangeFormProps) {
  const itemProps = (field: 'startDate' | 'endDate') => {
    const error = errors[field]
    return error === undefined
      ? { name: field }
      : {
          name: field,
          validateStatus: 'error' as const,
          help: <FieldError testId={`stats-${field === 'startDate' ? 'start' : 'end'}-date-error`} text={error} />,
        }
  }
  return (
    <Form<{ startDate: string; endDate: string }>
      layout="inline"
      initialValues={initialValues}
      onFinish={(values) => {
        onApply({ startDate: values.startDate, endDate: values.endDate })
      }}
      data-testid="stats-custom-form"
      style={{ rowGap: 8 }}
    >
      <Form.Item label="开始日期（美东）" {...itemProps('startDate')}>
        <Input type="date" data-testid="stats-start-date" />
      </Form.Item>
      <Form.Item label="结束日期（美东）" {...itemProps('endDate')}>
        <Input type="date" data-testid="stats-end-date" />
      </Form.Item>
      <Form.Item>
        <Button type="primary" htmlType="submit" data-testid="stats-custom-submit">
          查询
        </Button>
      </Form.Item>
    </Form>
  )
}

/**
 * 统计 page (FEAT-031): charts A–E for the range in the URL (`range`, `startDate`, `endDate`, the
 * API's names; Q273 default 近 12 个月) from one `GET /api/statistics`, and chart F (current
 * positions by expiration week) from `GET /api/statistics/expiration-weeks`, which does not depend
 * on the range and is not requested again when the range changes. Every figure comes from the
 * backend. Single account only (Q272).
 */
export function StatisticsPage() {
  const { isAllAccounts } = useAccount()
  if (isAllAccounts) {
    return (
      <AllAccountsPlaceholder
        title={STATISTICS_TITLE}
        message={STATISTICS_NEEDS_ACCOUNT_TEXT}
      />
    )
  }
  return <StatisticsContent />
}

function StatisticsContent() {
  const { account } = useAccount()
  const [searchParams, setSearchParams] = useSearchParams()
  const search = parseStatisticsSearch(searchParams)
  const clientErrors = validateStatisticsSearch(search)
  const valid = Object.keys(clientErrors).length === 0
  const params = toStatisticsParams(search)
  // 自定义 picked but not yet applied: show the date fields, keep the current charts.
  const [customOpen, setCustomOpen] = useState(false)

  const charts = useAccountQuery({
    queryKey: statisticsQueryKeys.charts(params),
    queryFn: ({ signal }) => getStatistics(params, signal),
    enabled: valid,
  })
  const weeks = useAccountQuery({
    queryKey: statisticsQueryKeys.expirationWeeks,
    queryFn: ({ signal }) => getExpirationWeeks(signal),
  })

  const fieldErrors: StatisticsFieldErrors = { ...serverFieldErrors(charts.error), ...clientErrors }
  const hasFieldErrors = Object.keys(fieldErrors).length > 0
  const showCustom = customOpen || search.range === 'CUSTOM'
  const selected: StatisticsRange | null = showCustom ? 'CUSTOM' : search.range

  const selectRange = (range: StatisticsRange) => {
    if (range === 'CUSTOM') {
      setCustomOpen(true)
      return
    }
    setCustomOpen(false)
    setSearchParams(toStatisticsSearch(range))
  }

  const customInitial =
    search.range === 'CUSTOM'
      ? { startDate: search.startDate, endDate: search.endDate }
      : { startDate: charts.data?.startDate ?? '', endDate: charts.data?.endDate ?? '' }

  const asOfDate = charts.data?.asOfDate ?? weeks.data?.asOfDate
  const chartsQuery = {
    data: charts.data,
    error: charts.error,
    isFetching: charts.isFetching,
    refetch: charts.refetch,
  }

  return (
    <Card title={STATISTICS_TITLE} data-testid="statistics-page">
      <Space orientation="vertical" size={16} style={{ width: '100%' }}>
        <Space orientation="vertical" size={8}>
          <Form layout="inline">
            <Form.Item
              label="时间范围"
              validateStatus={fieldErrors.range === undefined ? undefined : 'error'}
              help={
                fieldErrors.range === undefined ? undefined : (
                  <FieldError testId="stats-range-error" text={fieldErrors.range} />
                )
              }
            >
              <div data-testid="stats-range">
                <Radio.Group
                  optionType="button"
                  buttonStyle="solid"
                  value={selected}
                  onChange={(event) => {
                    selectRange(event.target.value as StatisticsRange)
                  }}
                >
                  {STATISTICS_RANGES.map((range) => (
                    <Radio.Button key={range} value={range}>
                      {/* testid on the visible text (antd's radio input is hidden), so E2E can click it. */}
                      <span data-testid={`stats-range-${range}`}>{STATISTICS_RANGE_LABELS[range]}</span>
                    </Radio.Button>
                  ))}
                </Radio.Group>
              </div>
            </Form.Item>
          </Form>
          {showCustom && (
            <CustomRangeForm
              key={JSON.stringify(customInitial)}
              initialValues={customInitial}
              errors={fieldErrors}
              onApply={(dates) => {
                setCustomOpen(false)
                setSearchParams(toStatisticsSearch('CUSTOM', dates))
              }}
            />
          )}
        </Space>
        <Typography.Text type="secondary" data-testid="stats-header">
          截至 <span data-testid="stats-as-of">{asOfDate ?? EMPTY_VALUE}</span>（美东）· 账户{' '}
          <span data-testid="stats-account-name">{account?.name ?? EMPTY_VALUE}</span>
          {charts.data !== undefined && !hasFieldErrors && (
            <>
              {' '}
              · 范围{' '}
              <span data-testid="stats-effective-range">
                <span data-testid="stats-effective-start">{charts.data.startDate ?? EMPTY_VALUE}</span> ~{' '}
                <span data-testid="stats-effective-end">{charts.data.endDate}</span>
              </span>
            </>
          )}
        </Typography.Text>
        {hasFieldErrors ? (
          <Alert
            type="warning"
            showIcon
            title={<span data-testid="stats-invalid">时间范围有误，请修改后重新查询，或选择其它范围</span>}
          />
        ) : (
          <>
            <MonthlyPair
              left={
                <ChartCard
                  testId="stats-monthly-realized"
                  title={CHART_TITLES.monthlyRealized}
                  note={CHART_NOTES.monthlyRealized}
                  errorTitle={CHARTS_ERROR_TITLE}
                  query={chartsQuery}
                >
                  {(data) => <MonthlyRealizedChart data={data.monthlyRealized} />}
                </ChartCard>
              }
              right={
                <ChartCard
                  testId="stats-monthly-premium"
                  title={CHART_TITLES.monthlyPremium}
                  note={CHART_NOTES.monthlyPremium}
                  errorTitle={CHARTS_ERROR_TITLE}
                  query={chartsQuery}
                >
                  {(data) => <MonthlyPremiumChart data={data.monthlyPremium} />}
                </ChartCard>
              }
            />
            <Row gutter={[16, 16]}>
              <Col xs={24} xl={12}>
                <ChartCard
                  testId="stats-by-symbol"
                  title={CHART_TITLES.bySymbol}
                  note={CHART_NOTES.bySymbol}
                  errorTitle={CHARTS_ERROR_TITLE}
                  query={chartsQuery}
                >
                  {(data) => <BySymbolChart data={data.bySymbol} />}
                </ChartCard>
              </Col>
              <Col xs={24} xl={12}>
                <ChartCard
                  testId="stats-endings"
                  title={CHART_TITLES.endings}
                  note={CHART_NOTES.endings}
                  errorTitle={CHARTS_ERROR_TITLE}
                  query={chartsQuery}
                >
                  {(data) => <EndingsChart data={data.endings} />}
                </ChartCard>
              </Col>
            </Row>
            <ChartCard
              testId="stats-win-loss"
              title={CHART_TITLES.winLoss}
              note={CHART_NOTES.winLoss}
              errorTitle={CHARTS_ERROR_TITLE}
              query={chartsQuery}
            >
              {(data) => <WinLossChart data={data.winLoss} />}
            </ChartCard>
          </>
        )}
        <ChartCard
          testId="stats-expiration-weeks"
          title={CHART_TITLES.expirationWeeks}
          note={CHART_NOTES.expirationWeeks}
          errorTitle={WEEKS_ERROR_TITLE}
          query={{
            data: weeks.data,
            error: weeks.error,
            isFetching: weeks.isFetching,
            refetch: weeks.refetch,
          }}
        >
          {(data) => <ExpirationWeeksChart data={data} />}
        </ChartCard>
      </Space>
    </Card>
  )
}
