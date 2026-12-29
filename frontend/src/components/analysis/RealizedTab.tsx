import { Card, Col, Row, Skeleton, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { Link } from 'react-router-dom'
import type { MoneyString, PnlBreakdown, PnlMonthRow, PnlSummary, PnlSymbolTableRow } from '../../api/types'
import { EMPTY_VALUE, formatMoney } from '../../utils/format'
import { closedUrlForMonth, closedUrlForSymbol, type ClosedDates } from '../pnl/closedLinks'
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
  SYMBOL_DIVIDENDS_NOTE,
  UNASSIGNED_SYMBOL_TEXT,
} from './analysisLabels'

/** 期权 / 股票 column (Q91): the type's realized P&L, `—` when that type has 0 records. */
function BreakdownMoney({ part, testId }: { part: PnlBreakdown; testId: string }) {
  if (part.closedCount === 0) return <span data-testid={testId}>{EMPTY_VALUE}</span>
  return <SignedMoney value={part.realizedPnl} testId={testId} />
}

/** 笔数, 期权, 股票 and the sum, shared by both tables (FEAT-040, Q91). */
function figureColumns<T extends PnlSymbolTableRow | PnlMonthRow>(testIdPrefix: string, sumTitle: string): ColumnsType<T> {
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
      title: sumTitle,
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

/** `dividends`: the sum for the 股息 column; undefined = the table has no such column. */
function TotalsRow({
  data,
  testIdPrefix,
  dividends,
}: {
  data: PnlSummary
  testIdPrefix: string
  dividends?: MoneyString
}) {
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
      {dividends !== undefined && (
        <Table.Summary.Cell index={5} align="right">
          <SignedMoney value={dividends} testId={`${testIdPrefix}-total-dividends`} />
        </Table.Summary.Cell>
      )}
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

/** A link to the symbol's closed records; plain text when there are none (FEAT-070). */
function SymbolCell({ row, dates }: { row: PnlSymbolTableRow; dates: ClosedDates }) {
  if (row.symbol === null) return <span data-testid="pnl-symbol-unassigned">{UNASSIGNED_SYMBOL_TEXT}</span>
  if (row.closedCount === 0) return <span data-testid="pnl-symbol-name">{row.symbol}</span>
  return (
    <Link to={closedUrlForSymbol(row.symbol, dates)} data-testid="pnl-symbol-link">
      {row.symbol}
    </Link>
  )
}

/**
 * FEAT-070 按标的 table. Rows, order and sums are the backend's; 股息 is a column of its own, not
 * part of 已实现合计, and only there when the range has dividends.
 */
function SymbolTable({ data }: { data: PnlSummary }) {
  const { startDate, endDate, symbolTable } = data
  // An older backend has no `symbolTable`: the ranking, without dividends.
  const rows = symbolTable ?? data.symbolRanking.map((row) => ({ ...row, dividends: null }))
  const dividends = symbolTable === undefined ? undefined : (data.dividends ?? undefined)
  const columns: ColumnsType<PnlSymbolTableRow> = [
    {
      title: '标的',
      key: 'symbol',
      render: (_value: unknown, row) => <SymbolCell row={row} dates={{ startDate, endDate }} />,
    },
    ...figureColumns<PnlSymbolTableRow>('pnl-symbol', '已实现合计'),
  ]
  if (dividends !== undefined) {
    columns.push({
      title: '股息',
      key: 'dividends',
      align: 'right',
      render: (_value: unknown, row) =>
        row.dividends === null ? (
          <span data-testid="pnl-symbol-dividends">{EMPTY_VALUE}</span>
        ) : (
          <SignedMoney value={row.dividends} testId="pnl-symbol-dividends" />
        ),
    })
  }
  return (
    <>
      <ScrollX>
        <Table<PnlSymbolTableRow>
          rowKey={(row) => row.symbol ?? ''}
          size="small"
          columns={columns}
          dataSource={rows}
          pagination={false}
          onRow={() => rowTestId('pnl-symbol-row')}
          summary={() => <TotalsRow data={data} testIdPrefix="pnl-symbol" dividends={dividends} />}
        />
      </ScrollX>
      {dividends !== undefined && (
        <Typography.Text
          type="secondary"
          style={{ display: 'block', marginTop: 8, fontSize: 12 }}
          data-testid="pnl-symbol-dividends-note"
        >
          {SYMBOL_DIVIDENDS_NOTE}
        </Typography.Text>
      )}
    </>
  )
}

function RealizedContent({ data }: { data: PnlSummary }) {
  // The dates the figures were filtered with (null = no limit), not the dates shown on the page.
  const { startDate, endDate } = data
  const dates = { startDate, endDate }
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
    ...figureColumns<PnlMonthRow>('pnl-month', '合计'),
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
        <>
          <Typography.Text type="secondary" data-testid="pnl-empty">
            {REALIZED_EMPTY_TEXT}
          </Typography.Text>
          {/* FEAT-070: dividends without any close. */}
          {data.symbolTable !== undefined && data.symbolTable.length > 0 && (
            <Card title="按标的" size="small" data-testid="pnl-by-symbol">
              <SymbolTable data={data} />
            </Card>
          )}
        </>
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
              <SymbolTable data={data} />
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
