import { Collapse, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { HTMLAttributes, ReactNode } from 'react'
import type { AccountValuePoint, AccountValueSummary, MoneyString } from '../../api/types'
import { EMPTY_VALUE, formatMoney } from '../../utils/format'
import { SignedMoney } from '../position/PositionCells'
import { POINT_STATUS_LABELS, reasonText } from './performanceLabels'

const PAGE_SIZE = 20

function StatusTag({ point, testId }: { point: AccountValuePoint; testId: string }) {
  const color = point.status === 'GAP' ? 'error' : point.status === 'ESTIMATED' ? 'warning' : undefined
  return (
    <Tag color={color} data-testid={testId} data-status={point.status}>
      {POINT_STATUS_LABELS[point.status]}
    </Tag>
  )
}

function Money({ value, testId }: { value: MoneyString | null; testId: string }) {
  return (
    <span data-testid={testId} style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
      {formatMoney(value)}
    </span>
  )
}

function DateCell({ date, testId }: { date: string; testId: string }) {
  return (
    <span data-testid={testId} style={{ whiteSpace: 'nowrap' }}>
      {date}
    </span>
  )
}

const pagination = { pageSize: PAGE_SIZE, hideOnSinglePage: true, showSizeChanger: false }

function rowProps(prefix: string) {
  return (point: AccountValuePoint) =>
    ({ 'data-testid': `${prefix}-${point.date}` }) as HTMLAttributes<HTMLElement>
}

const dailyColumns: ColumnsType<AccountValuePoint> = [
  { title: '日期（美东）', key: 'date', render: (_v: unknown, row) => <DateCell date={row.date} testId="perf-day-date" /> },
  { title: '状态', key: 'status', render: (_v: unknown, row) => <StatusTag point={row} testId="perf-day-status" /> },
  { title: '总值', key: 'total', align: 'right', render: (_v: unknown, row) => <Money value={row.totalValue} testId="perf-day-total" /> },
  { title: '现金', key: 'cash', align: 'right', render: (_v: unknown, row) => <Money value={row.cash} testId="perf-day-cash" /> },
  { title: '股票', key: 'stock', align: 'right', render: (_v: unknown, row) => <Money value={row.stockMarketValue} testId="perf-day-stock" /> },
  { title: '期权', key: 'option', align: 'right', render: (_v: unknown, row) => <Money value={row.optionMarketValue} testId="perf-day-option" /> },
  { title: '净投入', key: 'net', align: 'right', render: (_v: unknown, row) => <Money value={row.netInvested} testId="perf-day-net-invested" /> },
  {
    title: '累计盈亏',
    key: 'pnl',
    align: 'right',
    render: (_v: unknown, row) =>
      row.cumulativePnl === null ? (
        <span data-testid="perf-day-pnl">{EMPTY_VALUE}</span>
      ) : (
        <SignedMoney value={row.cumulativePnl} testId="perf-day-pnl" />
      ),
  },
]

interface PerformanceDetailsProps {
  points: AccountValuePoint[]
  summary: AccountValueSummary
  /** 全部账户: reasons name the account. */
  showAccount: boolean
}

/** Under the charts, both collapsed: gap / estimated days with reasons, and the figures per day. */
export function PerformanceDetails({ points, summary, showAccount }: PerformanceDetailsProps) {
  const issues = points.filter((point) => point.status !== 'OK')
  const issueColumns: ColumnsType<AccountValuePoint> = [
    { title: '日期（美东）', key: 'date', width: 130, render: (_v: unknown, row) => <DateCell date={row.date} testId="perf-issue-date" /> },
    { title: '状态', key: 'status', width: 80, render: (_v: unknown, row) => <StatusTag point={row} testId="perf-issue-status" /> },
    {
      title: '原因',
      key: 'reasons',
      render: (_v: unknown, row) =>
        row.reasons.map((reason, index) => (
          <div key={index} data-testid="perf-issue-reason" data-code={reason.code}>
            {reasonText(reason, showAccount)}
          </div>
        )),
    },
  ]
  const items: { key: string; label: ReactNode; children: ReactNode }[] = []
  if (issues.length > 0) {
    items.push({
      key: 'issues',
      label: (
        <span data-testid="perf-issues-toggle">
          缺口 <span data-testid="perf-gap-count">{summary.gapCount}</span> 天、估算{' '}
          <span data-testid="perf-estimated-count">{summary.estimatedCount}</span> 天
        </span>
      ),
      children: (
        <Table<AccountValuePoint>
          rowKey="date"
          size="small"
          columns={issueColumns}
          dataSource={issues}
          pagination={pagination}
          onRow={rowProps('perf-issue-row')}
          data-testid="perf-issues-table"
        />
      ),
    })
  }
  if (points.length > 0) {
    items.push({
      key: 'days',
      label: <span data-testid="perf-days-toggle">每日数据</span>,
      children: (
        <Table<AccountValuePoint>
          rowKey="date"
          size="small"
          columns={dailyColumns}
          // Newest first: the latest days are on the first page.
          dataSource={points.toReversed()}
          pagination={pagination}
          scroll={{ x: 'max-content' }}
          onRow={rowProps('perf-day-row')}
          data-testid="perf-days-table"
        />
      ),
    })
  }
  return items.length === 0 ? null : <Collapse items={items} data-testid="perf-details" />
}
