import { Column, DualAxes, Pie } from '@ant-design/plots'
import { Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { ReactNode } from 'react'
import type {
  StatisticsEnding,
  StatisticsHistogramBin,
  StatisticsMonthlyPremium,
  StatisticsPremiumMonth,
  StatisticsEndings,
  StatisticsWinLoss,
} from '../../api/types'
import { decimalSign, EMPTY_VALUE, formatMoney } from '../../utils/format'
import { SignedMoney } from '../position/PositionCells'
import { ScrollX } from '../ScrollX'
import { Cell, PlainMoney } from './chartCells'
import { ChartEmpty } from './ChartCard'
import { ChartErrorBoundary } from './ChartErrorBoundary'
import {
  CHART_HEIGHT,
  LINE_COLOR,
  LOSS_COLOR,
  PROFIT_COLOR,
  rowTestId,
  signedText,
  type TooltipItem,
} from './chartStyle'
import {
  binLabel,
  ENDING_TYPE_LABELS,
  endingLegendLabel,
  percentText,
  plotNumber,
  ratioText,
  STATISTICS_EMPTY_TEXT,
  STATISTICS_NO_INCLUDED_TEXT,
} from './statisticsLabels'

const PAID_COLOR = '#fa8c16'

/** Money that may be null (`—`), coloured by sign. */
function NullableMoney({ value, testId }: { value: string | null; testId: string }) {
  if (value === null) return <span data-testid={testId}>{EMPTY_VALUE}</span>
  return <SignedMoney value={value} testId={testId} />
}

// ---------------------------------------------------------------------------
// 每月净权利金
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
        scroll={{ x: 'max-content', y: 240 }}
        onRow={(row) => rowTestId(`${prefix}-row-${row.month}`)}
        data-testid={`${prefix}-table`}
      />
    </Space>
  )
}

// ---------------------------------------------------------------------------
// 胜负统计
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
          onRow={(row) => rowTestId(`stats-histogram-row-${row.lower}`)}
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
      {histogram}
    </Space>
  )
}

// ---------------------------------------------------------------------------
// 期权结束方式分布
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
      <ScrollX>
        <Table<StatisticsEnding>
          rowKey="type"
          size="small"
          columns={columns}
          dataSource={data.byType}
          pagination={false}
          onRow={(row) => rowTestId(`${prefix}-row-${row.type}`)}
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
      </ScrollX>
    </Space>
  )
}
