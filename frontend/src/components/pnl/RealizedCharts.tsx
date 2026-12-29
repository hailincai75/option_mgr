import { Bar, Column } from '@ant-design/plots'
import type { PnlBreakdown, PnlMonthRow, PnlSymbolRow } from '../../api/types'
import { EMPTY_VALUE } from '../../utils/format'
import { ChartErrorBoundary } from '../statistics/ChartErrorBoundary'
import { CHART_HEIGHT, signColor, signedText, type TooltipItem } from '../statistics/chartStyle'
import { plotNumber } from '../statistics/statisticsLabels'

interface MonthDatum {
  month: string
  pnl: number
  color: string
  text: string
}

/** Every month of the range, in the backend's order (Q274: empty months are 0.00). */
export function MonthlyRealizedChart({ months }: { months: PnlMonthRow[] }) {
  const rows: MonthDatum[] = months.map((month) => ({
    month: month.month,
    pnl: plotNumber(month.realizedPnl),
    color: signColor(month.realizedPnl),
    text: `${signedText(month.realizedPnl)}（${String(month.closedCount)} 笔）`,
  }))
  return (
    <ChartErrorBoundary testId="stats-monthly-realized">
      <Column
        data={rows}
        xField="month"
        yField="pnl"
        height={CHART_HEIGHT}
        style={{ fill: (d: MonthDatum) => d.color, maxWidth: 80 }}
        axis={{ x: { title: false }, y: { title: false } }}
        tooltip={{ items: [(d: MonthDatum): TooltipItem => ({ name: '已实现', value: d.text })] }}
      />
    </ChartErrorBoundary>
  )
}

interface SymbolDatum {
  symbol: string
  pnl: number
  color: string
  totalText: string
  optionText: string
  stockText: string
}

function breakdownText(part: PnlBreakdown): string {
  return part.closedCount === 0 ? EMPTY_VALUE : `${signedText(part.realizedPnl)}（${String(part.closedCount)} 笔）`
}

/** Highest P&L on top, in the backend's order (Q365). */
export function SymbolRealizedChart({ symbols }: { symbols: PnlSymbolRow[] }) {
  const rows: SymbolDatum[] = symbols.map((row) => ({
    symbol: row.symbol,
    pnl: plotNumber(row.realizedPnl),
    color: signColor(row.realizedPnl),
    totalText: `${signedText(row.realizedPnl)}（${String(row.closedCount)} 笔）`,
    optionText: breakdownText(row.option),
    stockText: breakdownText(row.stock),
  }))
  return (
    <ChartErrorBoundary testId="stats-by-symbol">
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
            (d: SymbolDatum): TooltipItem => ({ name: '合计', value: d.totalText }),
            (d: SymbolDatum): TooltipItem => ({ name: '期权', value: d.optionText }),
            (d: SymbolDatum): TooltipItem => ({ name: '股票', value: d.stockText }),
          ],
        }}
      />
    </ChartErrorBoundary>
  )
}
