import { DualAxes } from '@ant-design/plots'
import { Card, Space, theme, Typography } from 'antd'
import type { ReactNode } from 'react'
import type { AccountValuePoint } from '../../api/types'
import { formatInteger } from '../../utils/format'
import { ChartErrorBoundary } from '../statistics/ChartErrorBoundary'
import { markerData, toPerformanceData, type PerformanceDatum } from './performanceChartData'
import { buildPerformanceTooltip } from './performanceTooltip'

/** Same colours as the 交易分析 charts (FEAT-031). */
const LINE_COLOR = '#1677ff'
const NET_INVESTED_COLOR = '#fa8c16'

const CHART_HEIGHT = 280
/** Fixed in both charts, so the same day is at the same horizontal position. */
const PADDING_LEFT = 80

/** Axis tick (a round number chosen by the chart library) with thousands separators. */
function axisNumber(value: number): string {
  return Number.isInteger(value) ? formatInteger(value) : String(value)
}

function LegendItem({ mark, children }: { mark: ReactNode; children: ReactNode }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      {mark}
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {children}
      </Typography.Text>
    </span>
  )
}

function LineMark({ color }: { color: string }) {
  return <span aria-hidden style={{ width: 16, borderTop: `2px solid ${color}` }} />
}

interface PerformanceChartsProps {
  points: AccountValuePoint[]
  /** 全部账户: reasons name the account. */
  showAccount: boolean
}

/**
 * FEAT-064 chart 1 (total value + net invested steps) and chart 2 (cumulative P&L + 0 line). One
 * position per trading day of `points`, so weekends and holidays take no space; lines break on
 * gaps; estimated days are hollow markers. Hovering a gap also works: 净投入 and the 0 line have a
 * value on every day.
 */
export function PerformanceCharts({ points, showAccount }: PerformanceChartsProps) {
  const { token } = theme.useToken()
  const data = toPerformanceData(points)
  const markers = markerData(data)
  const hasEstimated = data.some((datum) => datum.estimated)
  const byDate = new Map(points.map((point) => [point.date, point]))

  const axisText = { labelFill: token.colorTextSecondary, labelFillOpacity: 1 }
  const grid = { gridStroke: token.colorBorderSecondary, gridStrokeOpacity: 1, gridLineDash: [0, 0] }
  const shared = {
    data,
    xField: 'date',
    height: CHART_HEIGHT,
    legend: false as const,
    paddingLeft: PADDING_LEFT,
    // Room for half of the last date label.
    paddingRight: 36,
    marginLeft: 0,
    marginRight: 0,
    scale: {
      x: { type: 'point', domain: data.map((datum) => datum.date), padding: 0.5 },
      y: { key: 'money', independent: false, nice: true },
    },
    axis: {
      x: {
        title: false,
        labelAutoRotate: false,
        labelAutoHide: true,
        // The library hides only labels that touch, so the padding keeps a gap between dates.
        labelFormatter: (date: string) => `\u2003${date}\u2003`,
        labelSpacing: 12,
        tick: false,
        ...axisText,
      },
      y: { title: false, labelFormatter: axisNumber, ...axisText, ...grid },
    },
    interaction: {
      tooltip: {
        crosshairsStroke: token.colorTextQuaternary,
        css: {
          '.g2-tooltip': {
            background: token.colorBgElevated,
            color: token.colorText,
            'box-shadow': token.boxShadowSecondary,
          },
        },
        render: (_event: unknown, { title }: { title: string }) => {
          const point = byDate.get(title)
          return point === undefined ? '' : buildPerformanceTooltip(point, showAccount)
        },
      },
    },
  }
  /** The mark with a value on every day; it carries the hovered date. */
  const dateTooltip = { title: (d: PerformanceDatum) => d.date, items: [{ field: 'date' }] }
  const markerMark = (yField: 'total' | 'pnl') => ({
    type: 'point',
    data: markers,
    yField,
    shapeField: 'point',
    sizeField: 3.5,
    style: {
      fill: (d: PerformanceDatum) => (d.estimated ? token.colorBgContainer : LINE_COLOR),
      fillOpacity: 1,
      stroke: LINE_COLOR,
      strokeOpacity: 1,
      lineWidth: 2,
    },
    tooltip: false,
  })
  const estimatedLegend = hasEstimated && (
    <LegendItem
      mark={
        <span
          aria-hidden
          style={{ width: 9, height: 9, borderRadius: '50%', border: `2px solid ${LINE_COLOR}` }}
        />
      }
    >
      估算
    </LegendItem>
  )

  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <Card title="总值与净投入" size="small" data-testid="perf-value-chart">
        <Space size={16} wrap align="center" style={{ marginBottom: 8 }}>
          <LegendItem mark={<LineMark color={LINE_COLOR} />}>总值</LegendItem>
          <LegendItem mark={<LineMark color={NET_INVESTED_COLOR} />}>净投入</LegendItem>
          {estimatedLegend}
        </Space>
        <ChartErrorBoundary testId="perf-value-chart">
          <DualAxes
            {...shared}
            children={[
              {
                type: 'line',
                yField: 'netInvested',
                shapeField: 'hv',
                style: { stroke: NET_INVESTED_COLOR, lineWidth: 2 },
                tooltip: dateTooltip,
              },
              {
                type: 'line',
                yField: 'total',
                style: { stroke: LINE_COLOR, lineWidth: 2, connect: false },
                tooltip: false,
              },
              markerMark('total'),
            ]}
          />
        </ChartErrorBoundary>
      </Card>
      <Card title="累计盈亏" size="small" data-testid="perf-pnl-chart">
        {hasEstimated && <div style={{ marginBottom: 8 }}>{estimatedLegend}</div>}
        <ChartErrorBoundary testId="perf-pnl-chart">
          <DualAxes
            {...shared}
            children={[
              {
                type: 'line',
                yField: 'zero',
                style: { stroke: token.colorTextTertiary, lineWidth: 1 },
                tooltip: dateTooltip,
              },
              {
                type: 'line',
                yField: 'pnl',
                style: { stroke: LINE_COLOR, lineWidth: 2, connect: false },
                tooltip: false,
              },
              markerMark('pnl'),
            ]}
          />
        </ChartErrorBoundary>
      </Card>
    </Space>
  )
}
