import { Bar, Column, DualAxes, Pie } from '@ant-design/plots'
import { Col, Row, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { HTMLAttributes, ReactNode } from 'react'
import type {
  PnlBreakdown,
  PnlSymbolRow,
  StatisticsEnding,
  StatisticsExpirationWeeksResponse,
  StatisticsHistogramBin,
  StatisticsMonthlyPremium,
  StatisticsMonthlyRealized,
  StatisticsPremiumMonth,
  StatisticsRealizedMonth,
  StatisticsWeekGroup,
  StatisticsEndings,
  StatisticsWinLoss,
} from '../../api/types'
import { decimalSign, EMPTY_VALUE, formatMoney } from '../../utils/format'
import { SignedMoney } from '../position/PositionCells'
import { ChartEmpty } from './ChartCard'
import { ChartErrorBoundary } from './ChartErrorBoundary'
import {
  binLabel,
  ENDING_TYPE_LABELS,
  endingLegendLabel,
  excludedText,
  EXPIRED_UNPROCESSED_LABEL,
  percentText,
  plotNumber,
  ratioText,
  STATISTICS_EMPTY_TEXT,
  STATISTICS_NO_INCLUDED_TEXT,
  STATISTICS_NO_POSITIONS_TEXT,
  weekLabel,
} from './statisticsLabels'

/** Profit green / loss red (same as `SIGNED_MONEY_COLORS`), neutral grey for 0. */
const PROFIT_COLOR = '#389e0d'
const LOSS_COLOR = '#cf1322'
const NEUTRAL_COLOR = '#8c8c8c'
const LINE_COLOR = '#1677ff'
const PAID_COLOR = '#fa8c16'

function signColor(value: string | null): string {
  const sign = decimalSign(value)
  return sign > 0 ? PROFIT_COLOR : sign < 0 ? LOSS_COLOR : NEUTRAL_COLOR
}

function signedText(value: string | null): string {
  return formatMoney(value, { signed: true })
}

/** Money that may be null (`—`), coloured by sign. */
function NullableMoney({ value, testId }: { value: string | null; testId: string }) {
  if (value === null) return <span data-testid={testId}>{EMPTY_VALUE}</span>
  return <SignedMoney value={value} testId={testId} />
}

/** Plain (unsigned) money, e.g. premium received / paid and frozen cash. */
function PlainMoney({ value, testId }: { value: string; testId: string }) {
  return (
    <span data-testid={testId} style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
      {formatMoney(value)}
    </span>
  )
}

function Cell({ testId, children }: { testId: string; children: ReactNode }) {
  return <span data-testid={testId}>{children}</span>
}

function rowTestId(testId: string) {
  return () => ({ 'data-testid': testId }) as HTMLAttributes<HTMLElement>
}

const CHART_HEIGHT = 280

interface TooltipItem {
  name: string
  value: string
}

// ---------------------------------------------------------------------------
// 图 A 每月已实现盈亏
// ---------------------------------------------------------------------------

interface RealizedDatum {
  month: string
  pnl: number
  cumulative: number
  color: string
  pnlText: string
  cumulativeText: string
  count: number
}

export function MonthlyRealizedChart({ data }: { data: StatisticsMonthlyRealized }) {
  const prefix = 'stats-monthly-realized'
  if (data.closedCount === 0) return <ChartEmpty testId={`${prefix}-empty`} text={STATISTICS_EMPTY_TEXT} />
  const rows: RealizedDatum[] = data.months.map((month) => ({
    month: month.month,
    pnl: plotNumber(month.realizedPnl),
    cumulative: plotNumber(month.cumulativeRealizedPnl),
    color: signColor(month.realizedPnl),
    pnlText: signedText(month.realizedPnl),
    cumulativeText: signedText(month.cumulativeRealizedPnl),
    count: month.closedCount,
  }))
  const columns: ColumnsType<StatisticsRealizedMonth> = [
    { title: '月份（美东）', key: 'month', render: (_v: unknown, row) => <Cell testId={`${prefix}-month`}>{row.month}</Cell> },
    { title: '笔数', key: 'count', align: 'right', render: (_v: unknown, row) => <Cell testId={`${prefix}-count`}>{row.closedCount}</Cell> },
    { title: '已实现', key: 'pnl', align: 'right', render: (_v: unknown, row) => <SignedMoney value={row.realizedPnl} testId={`${prefix}-pnl`} /> },
    { title: '累计', key: 'cumulative', align: 'right', render: (_v: unknown, row) => <SignedMoney value={row.cumulativeRealizedPnl} testId={`${prefix}-cumulative`} /> },
  ]
  return (
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
      <Typography.Text strong data-testid={`${prefix}-total-line`}>
        共 <span data-testid={`${prefix}-total-count`}>{data.closedCount}</span> 笔，合计{' '}
        <SignedMoney value={data.realizedPnlTotal} testId={`${prefix}-total-pnl`} />
      </Typography.Text>
      <ChartErrorBoundary testId={prefix}>
        <DualAxes
          data={rows}
          xField="month"
          height={CHART_HEIGHT}
          legend={false}
          // Both series are money: one shared y scale, so the line and the bars compare directly.
          scale={{ y: { key: 'money', independent: false, nice: true } }}
          children={[
            {
              type: 'interval',
              yField: 'pnl',
              style: { fill: (d: RealizedDatum) => d.color },
              tooltip: {
                items: [
                  (d: RealizedDatum): TooltipItem => ({ name: '已实现', value: `${d.pnlText}（${String(d.count)} 笔）` }),
                ],
              },
            },
            {
              type: 'line',
              yField: 'cumulative',
              style: { stroke: LINE_COLOR, lineWidth: 2 },
              tooltip: {
                items: [(d: RealizedDatum): TooltipItem => ({ name: '累计', value: d.cumulativeText })],
              },
            },
            {
              type: 'point',
              yField: 'cumulative',
              style: { fill: LINE_COLOR, stroke: LINE_COLOR },
              tooltip: false,
            },
          ]}
        />
      </ChartErrorBoundary>
      <Table<StatisticsRealizedMonth>
        rowKey="month"
        size="small"
        columns={columns}
        dataSource={data.months}
        pagination={false}
        scroll={{ y: 240 }}
        onRow={(row) => rowTestId(`${prefix}-row-${row.month}`)()}
        data-testid={`${prefix}-table`}
      />
    </Space>
  )
}

// ---------------------------------------------------------------------------
// 图 B 每月净权利金
// ---------------------------------------------------------------------------

interface PremiumBarDatum {
  month: string
  series: string
  value: number
  text: string
}

interface PremiumNetDatum {
  month: string
  net: number
  netText: string
  count: number
}

export function MonthlyPremiumChart({ data }: { data: StatisticsMonthlyPremium }) {
  const prefix = 'stats-monthly-premium'
  if (data.tradeCount === 0) return <ChartEmpty testId={`${prefix}-empty`} text={STATISTICS_EMPTY_TEXT} />
  // `paid` is positive (money paid out); it is drawn downwards by flipping its direction only.
  const bars: PremiumBarDatum[] = data.months.flatMap((month) => [
    { month: month.month, series: '收到', value: plotNumber(month.received), text: formatMoney(month.received) },
    { month: month.month, series: '付出', value: -plotNumber(month.paid), text: formatMoney(month.paid) },
  ])
  const net: PremiumNetDatum[] = data.months.map((month) => ({
    month: month.month,
    net: plotNumber(month.net),
    netText: signedText(month.net),
    count: month.tradeCount,
  }))
  const columns: ColumnsType<StatisticsPremiumMonth> = [
    { title: '月份（美东）', key: 'month', render: (_v: unknown, row) => <Cell testId={`${prefix}-month`}>{row.month}</Cell> },
    { title: '笔数', key: 'count', align: 'right', render: (_v: unknown, row) => <Cell testId={`${prefix}-count`}>{row.tradeCount}</Cell> },
    { title: '收到', key: 'received', align: 'right', render: (_v: unknown, row) => <PlainMoney value={row.received} testId={`${prefix}-received`} /> },
    { title: '付出', key: 'paid', align: 'right', render: (_v: unknown, row) => <PlainMoney value={row.paid} testId={`${prefix}-paid`} /> },
    { title: '净额', key: 'net', align: 'right', render: (_v: unknown, row) => <SignedMoney value={row.net} testId={`${prefix}-net`} /> },
  ]
  return (
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
      <Typography.Text strong data-testid={`${prefix}-total-line`}>
        共 <span data-testid={`${prefix}-total-count`}>{data.tradeCount}</span> 笔，收到{' '}
        <PlainMoney value={data.received} testId={`${prefix}-total-received`} />，付出{' '}
        <PlainMoney value={data.paid} testId={`${prefix}-total-paid`} />，净额{' '}
        <SignedMoney value={data.net} testId={`${prefix}-total-net`} />
      </Typography.Text>
      <ChartErrorBoundary testId={prefix}>
        <DualAxes
          xField="month"
          height={CHART_HEIGHT}
          scale={{ y: { key: 'money', independent: false, nice: true } }}
          children={[
            {
              type: 'interval',
              data: bars,
              yField: 'value',
              colorField: 'series',
              stack: true,
              scale: { color: { domain: ['收到', '付出'], range: [PROFIT_COLOR, PAID_COLOR] } },
              tooltip: {
                items: [(d: PremiumBarDatum): TooltipItem => ({ name: d.series, value: d.text })],
              },
            },
            {
              type: 'line',
              data: net,
              yField: 'net',
              style: { stroke: LINE_COLOR, lineWidth: 2 },
              tooltip: {
                items: [
                  (d: PremiumNetDatum): TooltipItem => ({ name: '净额', value: `${d.netText}（${String(d.count)} 笔）` }),
                ],
              },
            },
            {
              type: 'point',
              data: net,
              yField: 'net',
              style: { fill: LINE_COLOR, stroke: LINE_COLOR },
              tooltip: false,
            },
          ]}
        />
      </ChartErrorBoundary>
      <Table<StatisticsPremiumMonth>
        rowKey="month"
        size="small"
        columns={columns}
        dataSource={data.months}
        pagination={false}
        scroll={{ y: 240 }}
        onRow={(row) => rowTestId(`${prefix}-row-${row.month}`)()}
        data-testid={`${prefix}-table`}
      />
    </Space>
  )
}

// ---------------------------------------------------------------------------
// 图 C 按标的已实现盈亏排行
// ---------------------------------------------------------------------------

interface SymbolDatum {
  symbol: string
  pnl: number
  color: string
  pnlText: string
  optionText: string
  stockText: string
  count: number
}

function breakdownText(part: PnlBreakdown): string {
  return part.closedCount === 0 ? EMPTY_VALUE : `${signedText(part.realizedPnl)}（${String(part.closedCount)} 笔）`
}

function BreakdownMoney({ part, testId }: { part: PnlBreakdown; testId: string }) {
  if (part.closedCount === 0) return <span data-testid={testId}>{EMPTY_VALUE}</span>
  return <SignedMoney value={part.realizedPnl} testId={testId} />
}

export function BySymbolChart({ data }: { data: PnlSymbolRow[] }) {
  const prefix = 'stats-by-symbol'
  if (data.length === 0) return <ChartEmpty testId={`${prefix}-empty`} text={STATISTICS_EMPTY_TEXT} />
  // Already sorted by the backend (P&L descending, then symbol); drawn top to bottom as is.
  const rows: SymbolDatum[] = data.map((row) => ({
    symbol: row.symbol,
    pnl: plotNumber(row.realizedPnl),
    color: signColor(row.realizedPnl),
    pnlText: signedText(row.realizedPnl),
    optionText: breakdownText(row.option),
    stockText: breakdownText(row.stock),
    count: row.closedCount,
  }))
  const columns: ColumnsType<PnlSymbolRow> = [
    { title: '标的', key: 'symbol', render: (_v: unknown, row) => <Cell testId={`${prefix}-symbol`}>{row.symbol}</Cell> },
    { title: '笔数', key: 'count', align: 'right', render: (_v: unknown, row) => <Cell testId={`${prefix}-count`}>{row.closedCount}</Cell> },
    { title: '期权', key: 'option', align: 'right', render: (_v: unknown, row) => <BreakdownMoney part={row.option} testId={`${prefix}-option`} /> },
    { title: '股票', key: 'stock', align: 'right', render: (_v: unknown, row) => <BreakdownMoney part={row.stock} testId={`${prefix}-stock`} /> },
    { title: '合计', key: 'pnl', align: 'right', render: (_v: unknown, row) => <SignedMoney value={row.realizedPnl} testId={`${prefix}-pnl`} /> },
  ]
  return (
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
      <ChartErrorBoundary testId={prefix}>
        <Bar
          data={rows}
          xField="symbol"
          yField="pnl"
          height={Math.max(160, rows.length * 36 + 60)}
          sort={false}
          style={{ fill: (d: SymbolDatum) => d.color }}
          axis={{ x: { title: false }, y: { title: false } }}
          tooltip={{
            items: [
              (d: SymbolDatum): TooltipItem => ({ name: '合计', value: `${d.pnlText}（${String(d.count)} 笔）` }),
              (d: SymbolDatum): TooltipItem => ({ name: '期权', value: d.optionText }),
              (d: SymbolDatum): TooltipItem => ({ name: '股票', value: d.stockText }),
            ],
          }}
        />
      </ChartErrorBoundary>
      <Table<PnlSymbolRow>
        rowKey="symbol"
        size="small"
        columns={columns}
        dataSource={data}
        pagination={false}
        onRow={(row) => rowTestId(`${prefix}-row-${row.symbol}`)()}
        data-testid={`${prefix}-table`}
      />
    </Space>
  )
}

// ---------------------------------------------------------------------------
// 图 D 胜负统计
// ---------------------------------------------------------------------------

function StatTile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ minWidth: 110 }}>
      <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
        {label}
      </Typography.Text>
      <span style={{ fontSize: 18, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{children}</span>
    </div>
  )
}

interface BinDatum {
  label: string
  count: number
  color: string
}

export function WinLossChart({ data }: { data: StatisticsWinLoss }) {
  const prefix = 'stats-win-loss'
  const excluded = excludedText(data)
  const noRecords = data.includedCount + data.excludedCount === 0
  const bins: BinDatum[] = data.histogram.bins.map((bin) => ({
    label: binLabel(bin.lower, bin.upper),
    count: bin.count,
    // A bin at or above 0 holds profits / breakevens; below 0 losses.
    color: decimalSign(bin.lower) < 0 ? LOSS_COLOR : PROFIT_COLOR,
  }))
  const columns: ColumnsType<StatisticsHistogramBin> = [
    { title: '区间（左闭右开）', key: 'range', render: (_v: unknown, row) => <Cell testId="stats-histogram-range">{binLabel(row.lower, row.upper)}</Cell> },
    { title: '笔数', key: 'count', align: 'right', render: (_v: unknown, row) => <Cell testId="stats-histogram-count">{row.count}</Cell> },
  ]
  let histogram: ReactNode
  if (noRecords) {
    histogram = <ChartEmpty testId={`${prefix}-empty`} text={STATISTICS_EMPTY_TEXT} />
  } else if (data.histogram.bins.length === 0) {
    histogram = <ChartEmpty testId={`${prefix}-empty`} text={STATISTICS_NO_INCLUDED_TEXT} />
  } else {
    histogram = (
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          每笔已实现盈亏分布，组宽 <span data-testid="stats-histogram-bin-width">{data.histogram.binWidth ?? EMPTY_VALUE}</span>
        </Typography.Text>
        <ChartErrorBoundary testId={prefix}>
          <Column
            data={bins}
            xField="label"
            yField="count"
            height={CHART_HEIGHT - 40}
            style={{ fill: (d: BinDatum) => d.color }}
            axis={{ x: { title: false }, y: { title: '笔数' } }}
            tooltip={{ items: [(d: BinDatum): TooltipItem => ({ name: d.label, value: `${String(d.count)} 笔` })] }}
          />
        </ChartErrorBoundary>
        <Table<StatisticsHistogramBin>
          rowKey="lower"
          size="small"
          columns={columns}
          dataSource={data.histogram.bins}
          pagination={false}
          onRow={(row) => rowTestId(`stats-histogram-row-${row.lower}`)()}
          data-testid="stats-histogram-table"
        />
      </Space>
    )
  }
  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <div data-testid={`${prefix}-cards`} style={{ display: 'flex', flexWrap: 'wrap', gap: 24 }}>
        <StatTile label="计入笔数">
          <span data-testid={`${prefix}-included`}>{data.includedCount}</span>
        </StatTile>
        <StatTile label="盈 / 亏 / 平">
          <span data-testid={`${prefix}-wins`}>{data.winCount}</span>
          {' / '}
          <span data-testid={`${prefix}-losses`}>{data.lossCount}</span>
          {' / '}
          <span data-testid={`${prefix}-breakevens`}>{data.breakevenCount}</span>
        </StatTile>
        <StatTile label="胜率">
          <span data-testid={`${prefix}-win-rate`}>{percentText(data.winRatePercent)}</span>
        </StatTile>
        <StatTile label="平均盈利">
          <NullableMoney value={data.averageWin} testId={`${prefix}-average-win`} />
        </StatTile>
        <StatTile label="平均亏损">
          <NullableMoney value={data.averageLoss} testId={`${prefix}-average-loss`} />
        </StatTile>
        <StatTile label="盈亏比">
          <span data-testid={`${prefix}-ratio`}>{ratioText(data.winLossRatio)}</span>
        </StatTile>
        <StatTile label="最大单笔盈利">
          <NullableMoney value={data.largestWin} testId={`${prefix}-largest-win`} />
        </StatTile>
        <StatTile label="最大单笔亏损">
          <NullableMoney value={data.largestLoss} testId={`${prefix}-largest-loss`} />
        </StatTile>
      </div>
      {excluded !== null && (
        <Typography.Text type="secondary" data-testid={`${prefix}-excluded`}>
          {excluded}
        </Typography.Text>
      )}
      {histogram}
    </Space>
  )
}

// ---------------------------------------------------------------------------
// 图 E 期权结束方式分布
// ---------------------------------------------------------------------------

interface EndingDatum {
  legend: string
  typeLabel: string
  contracts: number
  count: number
  percentText: string
}

const ENDING_COLORS = ['#1677ff', '#8c8c8c', '#fa8c16', '#722ed1']

export function EndingsChart({ data }: { data: StatisticsEndings }) {
  const prefix = 'stats-endings'
  if (data.totalContracts === 0) return <ChartEmpty testId={`${prefix}-empty`} text={STATISTICS_EMPTY_TEXT} />
  const rows: EndingDatum[] = data.byType.map((item) => ({
    legend: endingLegendLabel(item.type, item.contracts, item.percent),
    typeLabel: ENDING_TYPE_LABELS[item.type],
    contracts: item.contracts,
    count: item.count,
    percentText: percentText(item.percent),
  }))
  const columns: ColumnsType<StatisticsEnding> = [
    { title: '结束方式', key: 'type', render: (_v: unknown, row) => <Cell testId={`${prefix}-type`}>{ENDING_TYPE_LABELS[row.type]}</Cell> },
    { title: '张数', key: 'contracts', align: 'right', render: (_v: unknown, row) => <Cell testId={`${prefix}-contracts`}>{row.contracts}</Cell> },
    { title: '笔数', key: 'count', align: 'right', render: (_v: unknown, row) => <Cell testId={`${prefix}-count`}>{row.count}</Cell> },
    { title: '占比', key: 'percent', align: 'right', render: (_v: unknown, row) => <Cell testId={`${prefix}-percent`}>{percentText(row.percent)}</Cell> },
  ]
  return (
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
      <ChartErrorBoundary testId={prefix}>
        <Pie
          data={rows}
          angleField="contracts"
          colorField="legend"
          innerRadius={0.6}
          height={CHART_HEIGHT}
          scale={{ color: { range: ENDING_COLORS } }}
          label={false}
          legend={{ color: { position: 'right', layout: { justifyContent: 'center' } } }}
          tooltip={{
            items: [
              (d: EndingDatum): TooltipItem => ({
                name: d.typeLabel,
                value: `${String(d.contracts)} 张 · ${String(d.count)} 笔 · ${d.percentText}`,
              }),
            ],
          }}
          annotations={[
            {
              type: 'text',
              style: {
                text: `${String(data.totalContracts)} 张`,
                x: '50%',
                y: '50%',
                textAlign: 'center',
                fontSize: 18,
                fontWeight: 'bold',
              },
            },
          ]}
        />
      </ChartErrorBoundary>
      <Table<StatisticsEnding>
        rowKey="type"
        size="small"
        columns={columns}
        dataSource={data.byType}
        pagination={false}
        onRow={(row) => rowTestId(`${prefix}-row-${row.type}`)()}
        data-testid={`${prefix}-table`}
        summary={() => (
          <Table.Summary.Row data-testid={`${prefix}-total-row`}>
            <Table.Summary.Cell index={0}>
              <strong>合计</strong>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={1} align="right">
              <strong data-testid={`${prefix}-total-contracts`}>{data.totalContracts}</strong>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={2} align="right">
              <strong data-testid={`${prefix}-total-count`}>{data.totalCount}</strong>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={3} />
          </Table.Summary.Row>
        )}
      />
    </Space>
  )
}

// ---------------------------------------------------------------------------
// 图 F 当前持仓按到期周
// ---------------------------------------------------------------------------

interface WeekRow extends StatisticsWeekGroup {
  /** `expired` or the week's Monday. */
  key: string
  label: string
}

interface WeekDatum {
  label: string
  frozen: number
  frozenText: string
  positionCount: number
  contracts: number
  color: string
}

export function ExpirationWeeksChart({ data }: { data: StatisticsExpirationWeeksResponse }) {
  const prefix = 'stats-expiration-weeks'
  if (data.positionCount === 0) {
    return <ChartEmpty testId={`${prefix}-empty`} text={STATISTICS_NO_POSITIONS_TEXT} />
  }
  // Q282: 已过期未处理 first, then the weeks in the backend's order.
  const rows: WeekRow[] = [
    ...(data.expiredUnprocessed === null
      ? []
      : [{ ...data.expiredUnprocessed, key: 'expired', label: EXPIRED_UNPROCESSED_LABEL }]),
    ...data.weeks.map((week) => ({
      positionCount: week.positionCount,
      contracts: week.contracts,
      frozen: week.frozen,
      key: week.weekStart,
      label: weekLabel(week.weekStart, week.weekEnd),
    })),
  ]
  const bars: WeekDatum[] = rows.map((row) => ({
    label: row.label,
    frozen: plotNumber(row.frozen),
    frozenText: formatMoney(row.frozen),
    positionCount: row.positionCount,
    contracts: row.contracts,
    color: row.key === 'expired' ? LOSS_COLOR : LINE_COLOR,
  }))
  const columns: ColumnsType<WeekRow> = [
    { title: '到期周（美东）', key: 'label', render: (_v: unknown, row) => <Cell testId="stats-week-label">{row.label}</Cell> },
    { title: '持仓数', key: 'positions', align: 'right', render: (_v: unknown, row) => <Cell testId="stats-week-positions">{row.positionCount}</Cell> },
    { title: '张数', key: 'contracts', align: 'right', render: (_v: unknown, row) => <Cell testId="stats-week-contracts">{row.contracts}</Cell> },
    { title: '冻结现金', key: 'frozen', align: 'right', render: (_v: unknown, row) => <PlainMoney value={row.frozen} testId="stats-week-frozen" /> },
  ]
  return (
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
      <ChartErrorBoundary testId={prefix}>
        <Column
          data={bars}
          xField="label"
          yField="frozen"
          height={CHART_HEIGHT}
          style={{ fill: (d: WeekDatum) => d.color }}
          axis={{ x: { title: false }, y: { title: false } }}
          tooltip={{
            items: [
              (d: WeekDatum): TooltipItem => ({ name: '冻结现金', value: d.frozenText }),
              (d: WeekDatum): TooltipItem => ({ name: '持仓数', value: String(d.positionCount) }),
              (d: WeekDatum): TooltipItem => ({ name: '张数', value: String(d.contracts) }),
            ],
          }}
        />
      </ChartErrorBoundary>
      <Table<WeekRow>
        rowKey="key"
        size="small"
        columns={columns}
        dataSource={rows}
        pagination={false}
        onRow={(row) => rowTestId(`stats-week-row-${row.key}`)()}
        data-testid={`${prefix}-table`}
        summary={() => (
          <Table.Summary.Row data-testid={`${prefix}-total-row`}>
            <Table.Summary.Cell index={0}>
              <strong>合计</strong>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={1} align="right">
              <strong data-testid={`${prefix}-total-positions`}>{data.positionCount}</strong>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={2} align="right">
              <strong data-testid={`${prefix}-total-contracts`}>{data.contracts}</strong>
            </Table.Summary.Cell>
            <Table.Summary.Cell index={3} align="right">
              <strong>
                <PlainMoney value={data.frozenTotal} testId={`${prefix}-total-frozen`} />
              </strong>
            </Table.Summary.Cell>
          </Table.Summary.Row>
        )}
      />
    </Space>
  )
}

/** Charts A and B side by side on wide screens (same month axis). */
export function MonthlyPair({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={12}>
        {left}
      </Col>
      <Col xs={24} xl={12}>
        {right}
      </Col>
    </Row>
  )
}
