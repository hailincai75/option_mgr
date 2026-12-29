import { Card, Col, Row, Skeleton, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { Link } from 'react-router-dom'
import type { PnlBreakdown, PnlMonthRow, PnlSummary, PnlSymbolRow } from '../../api/types'
import { EMPTY_VALUE, formatMoney } from '../../utils/format'
import { closedUrlForMonth, closedUrlForSymbol } from '../pnl/closedLinks'
import { MonthlyRealizedChart, SymbolRealizedChart } from '../pnl/RealizedCharts'
import { SignedMoney } from '../position/PositionCells'
import { QueryError } from '../QueryError'
import { ScrollX } from '../ScrollX'
import type { ChartQueryState } from '../statistics/ChartCard'
import { rowTestId } from '../statistics/chartStyle'
import {
  MONTH_CHART_NOTE,
  REALIZED_EMPTY_TEXT,
  REALIZED_NOTE,
  SYMBOL_CHART_NOTE,
} from './analysisLabels'

/** 期权 / 股票 column (Q91): the type's realized P&L, `—` when that type has 0 records. */
function BreakdownMoney({ part, testId }: { part: PnlBreakdown; testId: string }) {
  if (part.closedCount === 0) return <span data-testid={testId}>{EMPTY_VALUE}</span>
  return <SignedMoney value={part.realizedPnl} testId={testId} />
}

/** 笔数, 期权, 股票, 合计 columns shared by both tables (FEAT-040, Q91). */
function figureColumns<T extends PnlSymbolRow | PnlMonthRow>(testIdPrefix: string): ColumnsType<T> {
  return [
    {
      title: '笔数',
      key: 'closedCount',
      align: 'right',
      render: (_value: unknown, row) => <span data-testid={`${testIdPrefix}-count`}>{row.closedCount}</span>,
    },
    {
      title: '期权',
      key: 'option',
      align: 'right',
      render: (_value: unknown, row) => <BreakdownMoney part={row.option} testId={`${testIdPrefix}-option`} />,
    },
    {
      title: '股票',
      key: 'stock',
      align: 'right',
      render: (_value: unknown, row) => <BreakdownMoney part={row.stock} testId={`${testIdPrefix}-stock`} />,
    },
    {
      title: '合计',
      key: 'realizedPnl',
      align: 'right',
      render: (_value: unknown, row) => (
        <strong>
          <SignedMoney value={row.realizedPnl} testId={`${testIdPrefix}-pnl`} />
        </strong>
      ),
    },
  ]
}

function TotalsRow({ data, testIdPrefix }: { data: PnlSummary; testIdPrefix: string }) {
  return (
    <Table.Summary.Row data-testid={`${testIdPrefix}-total-row`}>
      <Table.Summary.Cell index={0}>
        <strong>合计</strong>
      </Table.Summary.Cell>
      <Table.Summary.Cell index={1} align="right">
        <strong data-testid={`${testIdPrefix}-total-count`}>{data.closedCount}</strong>
      </Table.Summary.Cell>
      <Table.Summary.Cell index={2} align="right">
        <BreakdownMoney part={data.option} testId={`${testIdPrefix}-total-option`} />
      </Table.Summary.Cell>
      <Table.Summary.Cell index={3} align="right">
        <BreakdownMoney part={data.stock} testId={`${testIdPrefix}-total-stock`} />
      </Table.Summary.Cell>
      <Table.Summary.Cell index={4} align="right">
        <strong>
          <SignedMoney value={data.realizedPnlTotal} testId={`${testIdPrefix}-total-pnl`} />
        </strong>
      </Table.Summary.Cell>
    </Table.Summary.Row>
  )
}

/** "期权 2 笔 +20.00 · 股票 3 笔 +121.51" after the totals line (Q91). */
function breakdownText(label: string, part: PnlBreakdown): string {
  return `${label} ${String(part.closedCount)} 笔 ${formatMoney(part.realizedPnl, { signed: true })}`
}

function ChartNote({ testId, children }: { testId: string; children: string }) {
  return (
    <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 12 }} data-testid={testId}>
      {children}
    </Typography.Paragraph>
  )
}

function RealizedContent({ data }: { data: PnlSummary }) {
  // The dates the figures were filtered with (null = no limit), not the dates shown on the page.
  const { startDate, endDate } = data
  const dates = { startDate, endDate }
  const symbolColumns: ColumnsType<PnlSymbolRow> = [
    {
      title: '标的',
      key: 'symbol',
      render: (_value: unknown, row) => (
        <Link to={closedUrlForSymbol(row.symbol, dates)} data-testid="pnl-symbol-link">
          {row.symbol}
        </Link>
      ),
    },
    ...figureColumns<PnlSymbolRow>('pnl-symbol'),
  ]
  const monthColumns: ColumnsType<PnlMonthRow> = [
    {
      title: '月份（美东）',
      key: 'month',
      render: (_value: unknown, row) => (
        <Link to={closedUrlForMonth(row.month, dates)} data-testid="pnl-month-link">
          {row.month}
        </Link>
      ),
    },
    ...figureColumns<PnlMonthRow>('pnl-month'),
  ]
  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <div>
        <Typography.Text strong style={{ marginRight: 12 }} data-testid="pnl-total-line">
          共 <span data-testid="pnl-total-count">{data.closedCount}</span> 笔，已实现盈亏合计{' '}
          <SignedMoney value={data.realizedPnlTotal} testId="pnl-total" />
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid="pnl-total-breakdown">
          {breakdownText('期权', data.option)} · {breakdownText('股票', data.stock)}
        </Typography.Text>
      </div>
      {data.closedCount === 0 ? (
        <Typography.Text type="secondary" data-testid="pnl-empty">
          {REALIZED_EMPTY_TEXT}
        </Typography.Text>
      ) : (
        <Row gutter={[16, 16]}>
          <Col xs={24} lg={12}>
            <Card title="按月" size="small" data-testid="pnl-by-month">
              <div data-testid="stats-monthly-realized" style={{ marginBottom: 12 }}>
                <ChartNote testId="stats-monthly-realized-note">{MONTH_CHART_NOTE}</ChartNote>
                <MonthlyRealizedChart months={data.monthSeries} />
              </div>
              <ScrollX>
                <Table<PnlMonthRow>
                  rowKey="month"
                  size="small"
                  columns={monthColumns}
                  dataSource={data.byMonth}
                  pagination={false}
                  onRow={() => rowTestId('pnl-month-row')}
                  summary={() => <TotalsRow data={data} testIdPrefix="pnl-month" />}
                />
              </ScrollX>
            </Card>
          </Col>
          <Col xs={24} lg={12}>
            <Card title="按标的" size="small" data-testid="pnl-by-symbol">
              <div data-testid="stats-by-symbol" style={{ marginBottom: 12 }}>
                <ChartNote testId="stats-by-symbol-note">{SYMBOL_CHART_NOTE}</ChartNote>
                <SymbolRealizedChart symbols={data.symbolRanking} />
              </div>
              <ScrollX>
                <Table<PnlSymbolRow>
                  rowKey="symbol"
                  size="small"
                  columns={symbolColumns}
                  dataSource={data.symbolRanking}
                  pagination={false}
                  onRow={() => rowTestId('pnl-symbol-row')}
                  summary={() => <TotalsRow data={data} testIdPrefix="pnl-symbol" />}
                />
              </ScrollX>
            </Card>
          </Col>
        </Row>
      )}
    </Space>
  )
}

/**
 * FEAT-069 已实现 tab: closed option trades and stock sales of the range, by month and by symbol,
 * each a chart above its table. Months and symbols link to the 已平仓 page.
 */
export function RealizedTab({ query }: { query: ChartQueryState<PnlSummary> }) {
  const { data, error, isFetching, refetch } = query
  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }} data-testid="pnl-page">
      {error && !isFetching ? (
        <QueryError
          title="无法加载已实现盈亏"
          error={error}
          retrying={isFetching}
          onRetry={() => void refetch()}
          testIdPrefix="pnl"
        />
      ) : data === undefined ? (
        <div data-testid="pnl-loading">
          <Skeleton active paragraph={{ rows: 8 }} />
        </div>
      ) : (
        <RealizedContent data={data} />
      )}
      <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid="pnl-note">
        {REALIZED_NOTE}
      </Typography.Text>
    </Space>
  )
}
