import { Button, Card, Col, Row, Skeleton, Tag, Typography } from 'antd'
import type { ReactNode } from 'react'
import type { AccountValueHistoryResponse, MoneyString, PnlSummary } from '../../api/types'
import { EMPTY_VALUE, formatLocalDateTime, formatMoney } from '../../utils/format'
import {
  BREAKDOWN_HIDE_TEXT,
  BREAKDOWN_SHOW_TEXT,
  POINT_STATUS_LABELS,
} from '../performance/performanceLabels'
import { RangePnlHelp } from '../performance/RangePnlHelp'
import { SignedMoney } from '../position/PositionCells'

interface SummaryCardProps {
  testId: string
  label: string
  /** Undefined while loading; null shows `—`. */
  value: MoneyString | null | undefined
  /** P&L: with sign and colour. */
  signed?: boolean
  note: ReactNode
  /** Next to the label. */
  help?: ReactNode
  /** Under the note. */
  action?: ReactNode
  /** A click anywhere on the card; keyboard users have the button in `action`. */
  onClick?: () => void
}

function SummaryCard({ testId, label, value, signed = false, note, help, action, onClick }: SummaryCardProps) {
  return (
    <Card
      size="small"
      style={{ height: '100%' }}
      hoverable={onClick !== undefined}
      onClick={onClick}
      data-testid={`${testId}-card`}
    >
      <Typography.Text type="secondary" style={{ display: 'block' }}>
        {label}
        {help}
      </Typography.Text>
      {value === undefined ? (
        <Skeleton active title={false} paragraph={{ rows: 2 }} data-testid={`${testId}-loading`} />
      ) : (
        <>
          <div style={{ fontSize: 22, fontWeight: 600 }}>
            {signed && value !== null ? (
              <SignedMoney value={value} testId={testId} />
            ) : (
              <span data-testid={testId}>{formatMoney(value)}</span>
            )}
          </div>
          <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid={`${testId}-note`}>
            {note}
          </Typography.Text>
        </>
      )}
      {action}
    </Card>
  )
}

/** Undefined while loading, null when it failed. */
export type Loaded<T> = T | null | undefined

/** The value picked from a loaded response; loading stays undefined, failed becomes null. */
function pick<T, R>(loaded: Loaded<T>, get: (data: T) => R): R | null | undefined {
  return loaded === undefined ? undefined : loaded === null ? null : get(loaded)
}

interface OverviewCardsProps {
  /** At the close. */
  history: Loaded<AccountValueHistoryResponse>
  /** At the latest quotes. */
  summary: Loaded<PnlSummary>
  breakdown: {
    /** Of the tables, for `aria-controls`. */
    id: string
    available: boolean
    open: boolean
    onToggle: () => void
  }
}

/** FEAT-069: 总值, 净投入 and 区间盈亏 at the close; 累计盈亏 at the latest quotes (Q364). */
export function OverviewCards({ history, summary, breakdown: { id, available, open, onToggle } }: OverviewCardsProps) {
  const latest = pick(history, (data) => data.summary.latest)
  const rangePnl = pick(history, (data) => data.summary)
  // Without a breakdown the card cannot open, but one left open by another range can be closed.
  const canToggle = available || open
  const closeNote = latest ? `${latest.date} 收盘` : EMPTY_VALUE
  return (
    <Row gutter={[16, 16]} data-testid="perf-cards">
      <Col xs={24} sm={12} xl={6}>
        <SummaryCard
          testId="perf-total-value"
          label="总值"
          value={pick(latest, (day) => day.totalValue)}
          note={
            <>
              {closeNote}
              {latest?.status === 'ESTIMATED' && (
                <Tag color="warning" style={{ marginInlineStart: 8 }} data-testid="perf-latest-estimated">
                  {POINT_STATUS_LABELS.ESTIMATED}
                </Tag>
              )}
            </>
          }
        />
      </Col>
      <Col xs={24} sm={12} xl={6}>
        <SummaryCard
          testId="perf-net-invested"
          label="净投入"
          value={pick(latest, (day) => day.netInvested)}
          note={closeNote}
        />
      </Col>
      <Col xs={24} sm={12} xl={6}>
        <SummaryCard
          testId="perf-cumulative-pnl"
          label="累计盈亏"
          value={pick(summary, (data) => data.allTime.total.pnl)}
          signed
          note={
            summary ? (
              <>
                从第一条记录起，按行情 {formatLocalDateTime(summary.unrealized.quotesLastSuccessAtLocal)}
                {summary.unrealized.excludedLabel !== null && (
                  <span style={{ display: 'block' }} data-testid="perf-cumulative-pnl-excluded">
                    {summary.unrealized.excludedLabel}
                  </span>
                )}
              </>
            ) : (
              EMPTY_VALUE
            )
          }
        />
      </Col>
      <Col xs={24} sm={12} xl={6}>
        <SummaryCard
          testId="perf-range-pnl"
          label="区间盈亏"
          value={pick(rangePnl, (figures) => figures.rangePnl)}
          signed
          note={
            rangePnl && rangePnl.rangePnlFromDate !== null && rangePnl.rangePnlToDate !== null
              ? `${rangePnl.rangePnlFromDate} ~ ${rangePnl.rangePnlToDate}`
              : EMPTY_VALUE
          }
          help={<RangePnlHelp fromDate={rangePnl?.rangePnlFromDate ?? null} />}
          onClick={canToggle ? onToggle : undefined}
          action={
            canToggle && (
              // No handler of its own: its click (also from Enter / Space) bubbles to the card.
              <Button
                type="link"
                size="small"
                style={{ display: 'block', padding: 0 }}
                aria-expanded={open}
                aria-controls={open ? id : undefined}
                data-testid="perf-breakdown-toggle"
              >
                {open ? BREAKDOWN_HIDE_TEXT : BREAKDOWN_SHOW_TEXT}
              </Button>
            )
          }
        />
      </Col>
    </Row>
  )
}
