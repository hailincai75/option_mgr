import { Card, Empty, Space, Spin, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { HTMLAttributes, ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useIsAllAccounts } from '../../account/AccountContext'
import type { ExpirationAlertRow } from '../../api/types'
import { EMPTY_VALUE } from '../../utils/format'
import { AccountNameCell } from '../account/AccountNameCell'
import { coverageTags } from '../position/coverageLabels'
import { positionsUrlForExpiry } from '../position/expiryFilter'
import { DirectionTag } from '../position/PositionCells'
import { QueryError } from '../QueryError'
import { ALERTS_FAILED, useExpirationAlerts } from './useExpirationAlerts'

/** Requirement wording. */
export const ALERTS_EMPTY =
  '没有符合提醒条件的期权（已过期未处理、7 天内到期、较远到期的价内空头）'
export const ALERTS_NOTE =
  '按延迟行情计算，仅供参考。空头期权到期前也可能被提前指派；系统没有除息日数据，不提示除息日前的提前指派。'

const NOWRAP = { whiteSpace: 'nowrap' } as const
const SMALL = { fontSize: 12 } as const

const TAG_COLORS: Record<string, string> = {
  EARLY_CLOSE: 'red',
  ADHOC_CLOSURE: 'red',
  NEAR_STRIKE: 'orange',
  QUOTE_STALE: 'gold',
}

function alertUrl(row: ExpirationAlertRow): string {
  return positionsUrlForExpiry(row.expiryFilter ?? 'all')
}

function StatusCell({ row }: { row: ExpirationAlertRow }) {
  const type = row.phase === 'EXPIRED' ? 'danger' : row.phase === 'UPCOMING' ? undefined : 'warning'
  return (
    <Typography.Text type={type} strong={type !== undefined} data-testid="expiration-alert-status">
      {row.statusLabel}
    </Typography.Text>
  )
}

function SettlementCell({ row }: { row: ExpirationAlertRow }) {
  if (row.settlement === null) return EMPTY_VALUE
  return (
    <>
      <span data-testid="expiration-alert-settlement">{row.settlement.label}</span>
      {row.settlement.note !== null && (
        <div>
          <Typography.Text
            type="secondary"
            style={SMALL}
            data-testid="expiration-alert-settlement-note"
          >
            {row.settlement.note}
          </Typography.Text>
        </div>
      )}
    </>
  )
}

function TagsCell({ row }: { row: ExpirationAlertRow }) {
  const coverage = coverageTags(row)
  if (row.tags.length === 0 && coverage.length === 0) return EMPTY_VALUE
  return (
    <Space size={4} wrap>
      {row.tags.map((tag) => (
        <Tag
          key={tag.code}
          color={TAG_COLORS[tag.code]}
          title={
            tag.code === 'ADHOC_CLOSURE' ? (row.adhocClosureEventName ?? undefined) : undefined
          }
          data-testid="expiration-alert-tag"
          data-code={tag.code}
        >
          {tag.label}
        </Tag>
      ))}
      {coverage.map((tag) => (
        <Tag
          key={tag.kind}
          color={tag.kind === 'checked' ? 'green' : 'orange'}
          title={tag.hint}
          data-testid="expiration-alert-tag"
          data-code={tag.kind === 'checked' ? 'COVERED' : 'UNCOVERED'}
        >
          {tag.label}
        </Tag>
      ))}
    </Space>
  )
}

const accountColumn: ColumnsType<ExpirationAlertRow>[number] = {
  title: '账户',
  key: 'account',
  width: '11%',
  render: (_value: unknown, row: ExpirationAlertRow) => (
    <div
      title={row.accountName}
      style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
    >
      <AccountNameCell row={row} testId="expiration-alert-account" />
    </div>
  ),
}

const columns: ColumnsType<ExpirationAlertRow> = [
  {
    title: '合约',
    key: 'contract',
    width: '17%',
    render: (_value: unknown, row) => (
      <>
        <Link
          to={alertUrl(row)}
          // The whole row navigates too; one click must not do it twice.
          onClick={(event) => {
            event.stopPropagation()
          }}
          style={NOWRAP}
          data-testid="expiration-alert-contract"
        >
          {row.contractLabel}
        </Link>
        <div>
          <Space size={4} style={NOWRAP}>
            <DirectionTag direction={row.direction} testId="expiration-alert-direction" />
            <span data-testid="expiration-alert-contracts">{`${String(row.contracts)} 张`}</span>
          </Space>
        </div>
        {row.adjustmentLabel !== null && (
          <Typography.Text
            type="secondary"
            style={SMALL}
            data-testid="expiration-alert-adjustment"
          >
            {row.adjustmentLabel}
          </Typography.Text>
        )}
      </>
    ),
  },
  {
    title: '到期',
    key: 'status',
    width: '13%',
    render: (_value: unknown, row) => <StatusCell row={row} />,
  },
  {
    title: '价内 / 价外',
    key: 'moneyness',
    width: '13%',
    render: (_value: unknown, row) =>
      row.moneynessLabel === null ? (
        EMPTY_VALUE
      ) : (
        <Typography.Text
          strong={row.moneyness === 'ITM'}
          data-testid="expiration-alert-moneyness"
          data-moneyness={row.moneyness ?? ''}
        >
          {row.moneynessLabel}
        </Typography.Text>
      ),
  },
  {
    title: '标的报价（美东）',
    key: 'quote',
    width: '13%',
    render: (_value: unknown, row) =>
      row.quote === null ? (
        EMPTY_VALUE
      ) : (
        <span data-testid="expiration-alert-quote">{row.quote.label}</span>
      ),
  },
  {
    title: '指派 / 行权',
    key: 'settlement',
    width: '17%',
    render: (_value: unknown, row) => <SettlementCell row={row} />,
  },
  {
    title: '标签',
    key: 'tags',
    render: (_value: unknown, row) => <TagsCell row={row} />,
  },
]

function AlertGroup({
  title,
  rows,
  testId,
}: {
  title: string
  rows: ExpirationAlertRow[]
  testId: string
}) {
  const allAccounts = useIsAllAccounts()
  const navigate = useNavigate()
  return (
    <div data-testid={testId}>
      <Typography.Text strong data-testid={`${testId}-title`}>
        {title}
      </Typography.Text>
      {rows.length === 0 ? (
        <Typography.Text type="secondary"> 无</Typography.Text>
      ) : (
        <Table<ExpirationAlertRow>
          rowKey={(row) =>
            [row.accountId, row.symbol, row.expirationDate, row.strike, row.optionType].join('|')
          }
          size="small"
          // Fixed widths, so the columns of both groups line up and long texts wrap.
          tableLayout="fixed"
          columns={allAccounts ? [accountColumn, ...columns] : columns}
          dataSource={rows}
          pagination={false}
          onRow={(row) =>
            ({
              'data-testid': 'expiration-alert-row',
              'data-contract': row.contractLabel,
              'data-account-id': row.accountId,
              'data-group': row.group,
              'data-phase': row.phase,
              'data-far': row.far,
              style: { cursor: 'pointer' },
              onClick: () => {
                void navigate(alertUrl(row))
              },
            }) as HTMLAttributes<HTMLElement>
          }
          scroll={{ x: 1000 }}
        />
      )}
    </div>
  )
}

/**
 * FEAT-065 到期与指派提醒 on the home page. Groups, counts and texts are the backend's (rule 11:
 * facts only). Read-only, and no close button: a row goes away when it no longer applies (Q357).
 */
export function ExpirationAlertsCard() {
  const query = useExpirationAlerts()

  let content: ReactNode
  if (query.error !== null) {
    // Never the old rows, and never the empty text: "failed" must not look like "no alerts".
    content = (
      <div data-testid="expiration-alerts-failed">
        <QueryError
          title={ALERTS_FAILED}
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
          testIdPrefix="expiration-alerts"
        />
      </div>
    )
  } else if (query.data === undefined) {
    content = (
      <div data-testid="expiration-alerts-loading" style={{ textAlign: 'center', padding: 16 }}>
        <Spin />
      </div>
    )
  } else {
    const { attention, attentionCount, upcoming, upcomingCount, totalCount, unjudged } = query.data
    content = (
      <>
        {totalCount === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={<span data-testid="expiration-alerts-empty">{ALERTS_EMPTY}</span>}
          />
        ) : (
          <>
            <AlertGroup
              title={`需关注（${String(attentionCount)}）`}
              rows={attention}
              testId="expiration-alerts-attention"
            />
            <AlertGroup
              title={`7 天内到期（${String(upcomingCount)}）`}
              rows={upcoming}
              testId="expiration-alerts-upcoming"
            />
          </>
        )}
        {unjudged.label !== null && (
          <Typography.Text data-testid="expiration-alerts-unjudged">
            {unjudged.label}
          </Typography.Text>
        )}
      </>
    )
  }

  return (
    <Card
      size="small"
      title={<span data-testid="expiration-alerts-title">到期与指派提醒</span>}
      data-testid="expiration-alerts"
    >
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        {content}
        <Typography.Text type="secondary" style={SMALL} data-testid="expiration-alerts-note">
          {ALERTS_NOTE}
        </Typography.Text>
      </Space>
    </Card>
  )
}
