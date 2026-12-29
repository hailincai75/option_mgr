import { Card, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { Link } from 'react-router-dom'
import type { MoneyString, PnlAllTime, PnlSummary } from '../../api/types'
import { EMPTY_VALUE, formatLocalDateTime } from '../../utils/format'
import { SignedMoney } from '../position/PositionCells'
import { ScrollX } from '../ScrollX'
import { rowTestId } from '../statistics/chartStyle'
import { COMPOSITION_NOTE } from './analysisLabels'

interface CompositionRow {
  key: 'option' | 'stock' | 'dividends' | 'interest' | 'before-fees' | 'account-fees' | 'total'
  label: string
  /** Null: the row only has a 合计. */
  realized: MoneyString | null
  unrealized: MoneyString | null
  pnl: MoneyString
}

function compositionRows(allTime: PnlAllTime): CompositionRow[] {
  const { option, stock, dividends, interest, beforeFees, accountFees, total } = allTime
  const row = (key: CompositionRow['key'], label: string, figures: typeof option): CompositionRow => ({
    key,
    label,
    realized: figures.realizedPnl,
    unrealized: figures.unrealizedPnl,
    pnl: figures.pnl,
  })
  const rows = [row('option', '期权', option), row('stock', '股票', stock)]
  const addAmount = (key: CompositionRow['key'], label: string, pnl: MoneyString | null | undefined) => {
    // Null: never any. Undefined: an older backend.
    if (pnl != null) rows.push({ key, label, realized: null, unrealized: null, pnl })
  }
  addAmount('dividends', '股息', dividends)
  addAmount('interest', '利息', interest)
  if (beforeFees !== null) rows.push(row('before-fees', '扣除费用前', beforeFees))
  addAmount('account-fees', '费用', accountFees)
  rows.push(row('total', '合计', total))
  return rows
}

function Money({ value, testId, strong }: { value: MoneyString | null; testId: string; strong: boolean }) {
  if (value === null) return <span data-testid={testId}>{EMPTY_VALUE}</span>
  const money = <SignedMoney value={value} testId={testId} />
  return strong ? <strong>{money}</strong> : money
}

const columns: ColumnsType<CompositionRow> = [
  {
    title: '',
    key: 'label',
    render: (_v: unknown, row) => (row.key === 'total' ? <strong>{row.label}</strong> : row.label),
  },
  {
    title: '已实现',
    key: 'realized',
    align: 'right',
    render: (_v: unknown, row) => (
      <Money value={row.realized} testId={`pnl-realized-${row.key}`} strong={row.key === 'total'} />
    ),
  },
  {
    title: (
      <Link to="/positions" data-testid="pnl-unrealized-title-link">
        未实现
      </Link>
    ),
    key: 'unrealized',
    align: 'right',
    render: (_v: unknown, row) => (
      <Money value={row.unrealized} testId={`pnl-unrealized-${row.key}`} strong={row.key === 'total'} />
    ),
  },
  {
    title: '合计',
    key: 'pnl',
    align: 'right',
    render: (_v: unknown, row) => (
      <Money value={row.pnl} testId={`pnl-combined-${row.key}`} strong={row.key === 'total'} />
    ),
  },
]

/**
 * FEAT-069 累计盈亏的组成: where the 累计盈亏 card comes from, at the latest quotes and since the
 * first record whatever the range (Q364, Q367). Every sum is the backend's.
 */
export function PnlComposition({ summary }: { summary: PnlSummary }) {
  const { allTime, unrealized } = summary
  return (
    <Card
      size="small"
      title="累计盈亏的组成"
      extra={
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          行情{' '}
          <span data-testid="pnl-unrealized-quote-time">
            {formatLocalDateTime(unrealized.quotesLastSuccessAtLocal)}
          </span>
        </Typography.Text>
      }
      data-testid="pnl-unrealized"
    >
      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
        <ScrollX>
          <Table<CompositionRow>
            rowKey="key"
            size="small"
            columns={columns}
            dataSource={compositionRows(allTime)}
            pagination={false}
            onRow={(row) => rowTestId(`pnl-composition-row-${row.key}`)}
            data-testid="pnl-composition-table"
          />
        </ScrollX>
        {unrealized.excludedLabel !== null && (
          <Typography.Text type="secondary" data-testid="pnl-unrealized-excluded">
            {unrealized.excludedLabel}
          </Typography.Text>
        )}
        <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid="pnl-unrealized-note">
          {COMPOSITION_NOTE}
        </Typography.Text>
      </Space>
    </Card>
  )
}
