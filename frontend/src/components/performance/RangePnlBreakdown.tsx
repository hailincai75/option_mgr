import { Col, Row, Space, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { HTMLAttributes, ReactNode } from 'react'
import type { AccountValueLatest, MoneyString, RangePnlBreakdown as Breakdown, RangePnlSource } from '../../api/types'
import { EMPTY_VALUE, formatMoney } from '../../utils/format'
import { SignedMoney } from '../position/PositionCells'
import {
  BREAKDOWN_PENDING_FRACTION_NOTE,
  BREAKDOWN_REALIZED_NOTE,
  BREAKDOWN_UNAVAILABLE_TEXT,
  POINT_STATUS_LABELS,
} from './performanceLabels'

interface ValueRow {
  key: 'total' | 'net-invested' | 'pnl'
  label: string
  from: MoneyString
  to: MoneyString
  change: MoneyString
}

interface SourceRow {
  key: 'stock' | 'option' | 'account-fees' | 'pending-fraction' | 'unclassified' | 'total'
  label: string
  /** Null: the row only has a 合计. */
  source: RangePnlSource | null
  pnl: MoneyString
}

/** Only P&L is coloured; a change of 总值 / 净投入 just carries its sign. */
function ValueCell({ row, column }: { row: ValueRow; column: 'from' | 'to' | 'change' }) {
  const testId = `perf-breakdown-${column}`
  if (row.key === 'pnl') return <SignedMoney value={row[column]} testId={testId} />
  return (
    <span data-testid={testId} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {formatMoney(row[column], { signed: column === 'change' })}
    </span>
  )
}

function DayTitle({ label, day, testId }: { label: string; day: AccountValueLatest; testId: string }) {
  return (
    <span data-testid={testId}>
      {label}（{day.date} 收盘）
      {day.status === 'ESTIMATED' && (
        <Tag color="warning" style={{ marginInlineEnd: 0 }} data-testid={`${testId}-estimated`}>
          {POINT_STATUS_LABELS.ESTIMATED}
        </Tag>
      )}
    </span>
  )
}

function rowProps(prefix: string) {
  return (row: { key: string }) => ({ 'data-testid': `${prefix}-${row.key}` }) as HTMLAttributes<HTMLElement>
}

/**
 * Narrow screens scroll the table, not the page. Not antd's `scroll.x`: it repeats the column
 * titles (and their test ids) in a hidden measuring row.
 */
function ScrollX({ children }: { children: ReactNode }) {
  return <div style={{ overflowX: 'auto', overflowY: 'hidden', whiteSpace: 'nowrap' }}>{children}</div>
}

function ValueTable({ breakdown }: { breakdown: Breakdown }) {
  const { from, to, change } = breakdown
  const rows: ValueRow[] = [
    { key: 'total', label: '总值', from: from.totalValue, to: to.totalValue, change: change.totalValue },
    { key: 'net-invested', label: '净投入', from: from.netInvested, to: to.netInvested, change: change.netInvested },
    { key: 'pnl', label: '累计盈亏', from: from.cumulativePnl, to: to.cumulativePnl, change: change.cumulativePnl },
  ]
  const columns: ColumnsType<ValueRow> = [
    { title: '', key: 'label', render: (_v: unknown, row) => row.label },
    {
      title: <DayTitle label="期初" day={from} testId="perf-breakdown-from-title" />,
      key: 'from',
      align: 'right',
      render: (_v: unknown, row) => <ValueCell row={row} column="from" />,
    },
    {
      title: <DayTitle label="期末" day={to} testId="perf-breakdown-to-title" />,
      key: 'to',
      align: 'right',
      render: (_v: unknown, row) => <ValueCell row={row} column="to" />,
    },
    { title: '变化', key: 'change', align: 'right', render: (_v: unknown, row) => <ValueCell row={row} column="change" /> },
  ]
  return (
    <ScrollX>
      <Table<ValueRow>
        rowKey="key"
        size="small"
        columns={columns}
        dataSource={rows}
        pagination={false}
        onRow={rowProps('perf-breakdown-value-row')}
        data-testid="perf-breakdown-value-table"
      />
    </ScrollX>
  )
}

const sourceColumns: ColumnsType<SourceRow> = [
  { title: '', key: 'label', render: (_v: unknown, row) => row.label },
  {
    title: '已实现',
    key: 'realized',
    align: 'right',
    render: (_v: unknown, row) =>
      row.source === null ? (
        <span data-testid="perf-breakdown-realized">{EMPTY_VALUE}</span>
      ) : (
        <SignedMoney value={row.source.realizedPnl} testId="perf-breakdown-realized" />
      ),
  },
  {
    title: '未实现的变化',
    key: 'unrealized',
    align: 'right',
    render: (_v: unknown, row) =>
      row.source === null ? (
        <span data-testid="perf-breakdown-unrealized">{EMPTY_VALUE}</span>
      ) : (
        <>
          <SignedMoney value={row.source.unrealizedPnlChange} testId="perf-breakdown-unrealized" />
          <Typography.Text
            type="secondary"
            style={{ display: 'block', fontSize: 12 }}
            data-testid="perf-breakdown-unrealized-range"
          >
            期初 <SignedMoney value={row.source.unrealizedPnlFrom} testId="perf-breakdown-unrealized-from" /> → 期末{' '}
            <SignedMoney value={row.source.unrealizedPnlTo} testId="perf-breakdown-unrealized-to" />
          </Typography.Text>
        </>
      ),
  },
  {
    title: '合计',
    key: 'pnl',
    align: 'right',
    render: (_v: unknown, row) => <SignedMoney value={row.pnl} testId="perf-breakdown-pnl" />,
  },
]

function SourceTable({ breakdown }: { breakdown: Breakdown }) {
  const { stock, option, total, accountFees, pendingFraction, unclassified } = breakdown
  const rows: SourceRow[] = [
    { key: 'stock', label: '股票', source: stock, pnl: stock.pnl },
    { key: 'option', label: '期权', source: option, pnl: option.pnl },
  ]
  // FEAT-067: already negative; absent from an older backend.
  if (accountFees !== undefined && accountFees !== null) {
    rows.push({ key: 'account-fees', label: '费用', source: null, pnl: accountFees })
  }
  if (pendingFraction !== null) {
    rows.push({ key: 'pending-fraction', label: '待入账零股', source: null, pnl: pendingFraction })
  }
  if (unclassified !== null) {
    rows.push({ key: 'unclassified', label: '未归类差额', source: null, pnl: unclassified })
  }
  rows.push({ key: 'total', label: '合计', source: total, pnl: total.pnl })
  return (
    <ScrollX>
      <Table<SourceRow>
        rowKey="key"
        size="small"
        columns={sourceColumns}
        dataSource={rows}
        pagination={false}
        onRow={rowProps('perf-breakdown-source-row')}
        data-testid="perf-breakdown-source-table"
      />
    </ScrollX>
  )
}

function Note({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8, fontSize: 12 }} data-testid={testId}>
      {children}
    </Typography.Text>
  )
}

/**
 * FEAT-066: how 区间盈亏 is calculated and where it comes from, under the cards. Every figure,
 * including each sum and change, is the backend's. Null: fewer than two valued days in the range.
 */
export function RangePnlBreakdown({ id, breakdown }: { id: string; breakdown: Breakdown | null }) {
  return (
    <section id={id} aria-label="区间盈亏拆分" data-testid="perf-breakdown">
      {breakdown === null ? (
        <Typography.Text type="secondary" data-testid="perf-breakdown-unavailable">
          {BREAKDOWN_UNAVAILABLE_TEXT}
        </Typography.Text>
      ) : (
        <Row gutter={[16, 16]}>
          <Col xs={24} xl={12}>
            <Space orientation="vertical" size={8} style={{ width: '100%' }}>
              <Typography.Text strong>怎么算的</Typography.Text>
              <ValueTable breakdown={breakdown} />
            </Space>
          </Col>
          <Col xs={24} xl={12}>
            <Space orientation="vertical" size={8} style={{ width: '100%' }}>
              <Typography.Text strong>来自哪里</Typography.Text>
              <div>
                <SourceTable breakdown={breakdown} />
                <Note testId="perf-breakdown-note">{BREAKDOWN_REALIZED_NOTE}</Note>
                {breakdown.pendingFraction !== null && (
                  <Note testId="perf-breakdown-pending-fraction-note">{BREAKDOWN_PENDING_FRACTION_NOTE}</Note>
                )}
              </div>
            </Space>
          </Col>
        </Row>
      )}
    </section>
  )
}
