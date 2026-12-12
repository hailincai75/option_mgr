import { Button, Space, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { HTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useIsAllAccounts } from '../../account/AccountContext'
import type {
  ClosedExercise,
  ClosedOptionRecord,
  ClosedSoldLot,
  ClosedTrade,
  CoveredLot,
} from '../../api/types'
import {
  decimalSign,
  EMPTY_VALUE,
  formatDateTimeNY,
  formatFractionalShares,
  formatInteger,
  formatMoney,
} from '../../utils/format'
import { AccountNameCell } from '../account/AccountNameCell'
import { HistoryLink } from '../account/HistoryLink'
import {
  tradesUrlForAssignment,
  tradesUrlForContract,
  tradesUrlForExercise,
} from '../position/positionLinks'
import { SoldLotsTitle } from '../stock/SoldLotTable'
import { stockTimeText, stockTypeLabel, STOCK_TYPE_COLORS } from '../stock/stockLabels'
import { stocksUrlForAssignment, stocksUrlForSymbol } from '../stock/stockListFilters'
import {
  carriedFromText,
  isDeleteOnlyAction,
  SIGNED_MONEY_COLORS,
  SPECIAL_ACTION_COLORS,
  tradeActionLabel,
} from '../trade/tradeLabels'

const DIRECTION_TAGS: Record<string, { label: string; color: string }> = {
  SHORT: { label: '空头', color: 'orange' },
  LONG: { label: '多头', color: 'blue' },
}

/** FEAT-040: record type tags (期权 / 股票 told apart by color). */
const RECORD_TYPE_TAGS: Record<string, { label: string; color: string }> = {
  OPTION: { label: '期权', color: 'geekblue' },
  STOCK: { label: '股票', color: 'cyan' },
}

/** Row key: option trade ids and stock record ids are separate sequences (FEAT-040). */
function closedRowKey(trade: Pick<ClosedTrade, 'type' | 'id'>): string {
  return `${trade.type}-${String(trade.id)}`
}

function SignedMoney({
  value,
  testId,
  strong,
}: {
  value: string
  testId: string
  strong?: boolean
}) {
  return (
    <span
      data-testid={testId}
      style={{
        color: SIGNED_MONEY_COLORS[decimalSign(value)],
        fontVariantNumeric: 'tabular-nums',
        fontWeight: strong ? 600 : undefined,
        whiteSpace: 'nowrap',
      }}
    >
      {formatMoney(value, { signed: true })}
    </span>
  )
}

/**
 * Total on top, per-unit average as small text below: options "每张 ±X.XX" (Q22), stocks
 * "每股 X.XXXX" (4 decimals as returned by the backend, Q88). Display only.
 */
function MoneyWithPerUnit({
  total,
  perUnit,
  testId,
}: {
  total: string
  perUnit: string
  testId: string
}) {
  return (
    <div style={{ textAlign: 'right' }}>
      <SignedMoney value={total} testId={testId} />
      <div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }} data-testid={`${testId}-per`}>
          {perUnit}
        </Typography.Text>
      </div>
    </div>
  )
}

const lotColumns: ColumnsType<CoveredLot> = [
  {
    title: '开仓时间（美东）',
    key: 'time',
    render: (_value: unknown, lot) => (
      <span data-testid="closed-lot-time">{formatDateTimeNY(lot.tradedAt)}</span>
    ),
  },
  {
    title: '方向',
    key: 'action',
    // FEAT-062: a carried-over lot (拆股调整开仓) names its original opening record.
    render: (_value: unknown, lot) => {
      const carried = carriedFromText(lot.carriedFrom)
      return (
        <span style={{ whiteSpace: 'nowrap' }}>
          <span data-testid="closed-lot-action">{tradeActionLabel(lot.action)}</span>
          {carried !== null && (
            <Typography.Text type="secondary" data-testid="closed-lot-carried-from">
              （{carried}）
            </Typography.Text>
          )}
        </span>
      )
    },
  },
  {
    title: '张数',
    key: 'contracts',
    align: 'right',
    render: (_value: unknown, lot) => (
      <span data-testid="closed-lot-contracts">{lot.contracts} 张</span>
    ),
  },
  {
    title: '开仓净额',
    key: 'netAmount',
    align: 'right',
    render: (_value: unknown, lot) => (
      <SignedMoney value={lot.netAmount} testId="closed-lot-net-amount" />
    ),
  },
]

/** FEAT-040: lots a stock sale took shares from (FIFO, earliest first). */
const soldLotColumns: ColumnsType<ClosedSoldLot> = [
  {
    title: '批次时间（美东）',
    key: 'time',
    render: (_value: unknown, lot) => (
      // 转入: the date only; 买入: "YYYY-MM-DD HH:mm" (backend local time).
      <span data-testid="closed-sold-lot-time" style={{ whiteSpace: 'nowrap' }}>
        {stockTimeText(lot)}
      </span>
    ),
  },
  {
    title: '来源',
    key: 'source',
    render: (_value: unknown, lot) => (
      <span data-testid="closed-sold-lot-source">{stockTypeLabel(lot.type)}</span>
    ),
  },
  {
    title: '股数',
    key: 'shares',
    align: 'right',
    render: (_value: unknown, lot) => (
      <span data-testid="closed-sold-lot-shares">{formatInteger(lot.shares)} 股</span>
    ),
  },
  {
    title: '成本',
    key: 'netAmount',
    align: 'right',
    render: (_value: unknown, lot) => (
      <SignedMoney value={lot.netAmount} testId="closed-sold-lot-cost" />
    ),
  },
]

/**
 * FEAT-014: the option P&L of a 行权 is 0.00; the premium went into the stock cost (call) or was
 * deducted from the stock sale proceeds (put). Backend values only.
 */
function ExerciseNote({
  trade,
  exercise,
  pnl,
}: {
  trade: ClosedOptionRecord
  exercise: ClosedExercise
  pnl: ReactNode
}) {
  const isCall = trade.optionType === 'CALL'
  const shares = `${formatInteger(exercise.shares)} 股 ${trade.symbol}`
  return (
    <div style={{ textAlign: 'right' }}>
      {pnl}
      <div>
        <Typography.Text
          type="secondary"
          style={{ fontSize: 12, whiteSpace: 'nowrap' }}
          data-testid="closed-cell-exercise"
        >
          {isCall
            ? `得到 ${shares}，成本 ${formatMoney(exercise.stockCost)}`
            : `交出 ${shares}，实收 ${formatMoney(exercise.proceeds)}`}
        </Typography.Text>{' '}
        <Link
          to={stocksUrlForAssignment(
            trade.symbol,
            trade.tradedAtLocal,
            isCall ? 'EXERCISE_BUY' : 'EXERCISE_SELL',
          )}
          style={{ fontSize: 12, whiteSpace: 'nowrap' }}
          data-testid="closed-exercise-stock-link"
        >
          股票记录 #{exercise.stockTradeId}
        </Link>
      </div>
    </div>
  )
}

const columns: ColumnsType<ClosedTrade> = [
  {
    title: '平仓时间（美东时间）',
    key: 'tradedAt',
    render: (_value: unknown, trade) => (
      <span data-testid="closed-cell-time" style={{ whiteSpace: 'nowrap' }}>
        {formatDateTimeNY(trade.tradedAt)}
      </span>
    ),
  },
  {
    title: '类型',
    key: 'type',
    render: (_value: unknown, trade) => {
      const tag = RECORD_TYPE_TAGS[trade.type]
      return (
        <Tag color={tag?.color} data-testid="closed-cell-type">
          {tag?.label ?? trade.type}
        </Tag>
      )
    },
  },
  {
    title: '合约 / 标的',
    key: 'contract',
    render: (_value: unknown, trade) =>
      trade.type === 'STOCK' ? (
        <Link
          to={stocksUrlForSymbol(trade.symbol)}
          data-testid="closed-cell-contract"
          style={{ whiteSpace: 'nowrap' }}
        >
          {trade.symbol}
        </Link>
      ) : (
        <Link
          to={tradesUrlForContract(trade)}
          data-testid="closed-cell-contract"
          style={{ whiteSpace: 'nowrap' }}
        >
          {trade.contractLabel}
        </Link>
      ),
  },
  {
    title: '方向',
    key: 'action',
    render: (_value: unknown, trade) => {
      if (trade.type === 'STOCK') {
        // Same tag as 卖出 / 指派卖出 / 行权卖出 on the 股票 page; stocks have no 空头 / 多头.
        const assignmentTradeId = trade.assignmentTradeId ?? null
        const exerciseTradeId = trade.exerciseTradeId ?? null
        return (
          <Space size={4} style={{ whiteSpace: 'nowrap' }}>
            <Tag
              color={STOCK_TYPE_COLORS[trade.action] ?? STOCK_TYPE_COLORS.SELL}
              data-testid="closed-cell-action"
              style={{ marginInlineEnd: 0 }}
            >
              {stockTypeLabel(trade.action)}
            </Tag>
            {assignmentTradeId !== null && (
              // FEAT-041: the 指派卖出 row links back to its 被指派 record.
              <Link
                to={tradesUrlForAssignment(trade.symbol, trade.tradedAtLocal)}
                style={{ fontSize: 12 }}
                data-testid="closed-stock-assignment-link"
              >
                来自被指派 #{assignmentTradeId}
              </Link>
            )}
            {exerciseTradeId !== null && (
              // FEAT-014: the 行权卖出 row links back to its 行权 record.
              <Link
                to={tradesUrlForExercise(trade.symbol, trade.tradedAtLocal)}
                style={{ fontSize: 12 }}
                data-testid="closed-stock-exercise-link"
              >
                来自行权 #{exerciseTradeId}
              </Link>
            )}
          </Space>
        )
      }
      const tag = DIRECTION_TAGS[trade.closedDirection]
      return (
        <Space size={4} style={{ whiteSpace: 'nowrap' }}>
          {isDeleteOnlyAction(trade.action) ? (
            // FEAT-012 到期作废 / FEAT-013 被指派 / FEAT-014 行权 (recorded at a date's 16:00 NY).
            <Tag
              color={SPECIAL_ACTION_COLORS[trade.action]}
              data-testid="closed-cell-action"
              style={{ marginInlineEnd: 0 }}
            >
              {tradeActionLabel(trade.action)}
            </Tag>
          ) : (
            <span data-testid="closed-cell-action">{tradeActionLabel(trade.action)}</span>
          )}
          <Tag color={tag?.color} data-testid="closed-cell-direction">
            {tag?.label ?? trade.closedDirection}
          </Tag>
        </Space>
      )
    },
  },
  {
    title: '张数 / 股数',
    key: 'contracts',
    align: 'right',
    render: (_value: unknown, trade) => (
      <span data-testid="closed-cell-contracts" style={{ whiteSpace: 'nowrap' }}>
        {trade.type === 'STOCK' ? (
          // FEAT-028: 零股现金 rows have no whole shares, only the backend's fractional shares.
          trade.shares === null ? (
            `${formatFractionalShares(trade.fractionalShares)} 股`
          ) : (
            `${formatInteger(trade.shares)} 股`
          )
        ) : (
          <>
            {trade.contracts}
            {trade.multiplier !== 100 && `（multiplier ${String(trade.multiplier)}）`}
          </>
        )}
      </span>
    ),
  },
  {
    title: '开仓净额合计 / 成本',
    key: 'openingNetTotal',
    align: 'right',
    render: (_value: unknown, trade) => (
      <MoneyWithPerUnit
        total={trade.openingNetTotal}
        perUnit={
          trade.type === 'STOCK'
            ? `每股 ${formatMoney(trade.costPerShare)}`
            : `每张 ${formatMoney(trade.openingNetPerContract, { signed: true })}`
        }
        testId="closed-cell-opening-net"
      />
    ),
  },
  {
    title: '平仓净额 / 卖出实收',
    key: 'closeNetAmount',
    align: 'right',
    render: (_value: unknown, trade) => (
      <MoneyWithPerUnit
        total={trade.closeNetAmount}
        perUnit={
          trade.type === 'STOCK'
            ? `每股 ${formatMoney(trade.pricePerShare)}`
            : `每张 ${formatMoney(trade.closeNetPerContract, { signed: true })}`
        }
        testId="closed-cell-close-net"
      />
    ),
  },
  {
    title: '已实现盈亏',
    key: 'realizedPnl',
    align: 'right',
    render: (_value: unknown, trade) => {
      const pnl = <SignedMoney value={trade.realizedPnl} testId="closed-cell-pnl" strong />
      if (trade.type === 'OPTION' && trade.exercise != null) {
        return <ExerciseNote trade={trade} exercise={trade.exercise} pnl={pnl} />
      }
      const assignment = trade.assignment
      if (assignment === null) return pnl
      // FEAT-013 / FEAT-041 / FEAT-061: the option P&L of a 被指派 is the premium (backend value);
      // the small text names the stock side: shares received at cost (put) or given up (call).
      const isCall = trade.optionType === 'CALL'
      return (
        <div style={{ textAlign: 'right' }}>
          {pnl}
          <div>
            <Typography.Text
              type="secondary"
              style={{ fontSize: 12, whiteSpace: 'nowrap' }}
              data-testid="closed-cell-assignment"
            >
              {isCall
                ? `交出 ${formatInteger(assignment.shares)} 股 ${trade.symbol}，实收 ${formatMoney(assignment.proceeds)}`
                : `得到 ${formatInteger(assignment.shares)} 股 ${trade.symbol}，成本 ${formatMoney(assignment.stockCost)}`}
            </Typography.Text>{' '}
            <Link
              to={stocksUrlForAssignment(
                trade.symbol,
                trade.tradedAtLocal,
                isCall ? 'ASSIGN_SELL' : 'ASSIGN_BUY',
              )}
              style={{ fontSize: 12, whiteSpace: 'nowrap' }}
              data-testid="closed-assignment-stock-link"
            >
              股票记录 #{assignment.stockTradeId}
            </Link>
          </div>
        </div>
      )
    },
  },
  {
    title: '备注',
    key: 'note',
    render: (_value: unknown, trade) => {
      const note = trade.note?.trim() ? trade.note : null
      return (
        <Typography.Text
          data-testid="closed-cell-note"
          style={{ maxWidth: 200 }}
          ellipsis={note === null ? false : { tooltip: note }}
          title={note ?? undefined}
        >
          {note ?? EMPTY_VALUE}
        </Typography.Text>
      )
    },
  },
  {
    title: '操作',
    key: 'actions',
    // 历史 only when the closing trade / sell record itself has audit records (FEAT-040: the
    // audit object is chosen by the row type, ids of the two types can be equal).
    render: (_value: unknown, trade) =>
      trade.hasAuditLog ? (
        <HistoryLink
          objectType={trade.type === 'STOCK' ? 'STOCK_TRADE' : 'OPTION_TRADE'}
          objectId={trade.id}
          row={trade}
          testId="closed-history"
        />
      ) : null,
  },
]

/** FEAT-046 (Q214): 账户 first column, only in 全部账户 mode (expanded lots belong to the row's account). */
const accountColumn: ColumnsType<ClosedTrade>[number] = {
  title: '账户',
  key: 'account',
  render: (_value: unknown, trade: ClosedTrade) => (
    <AccountNameCell row={trade} testId="closed-cell-account" />
  ),
}

function ExpandedLots({ trade }: { trade: ClosedTrade }) {
  if (trade.type === 'STOCK') {
    return (
      <div data-testid="closed-sold-lots">
        <div style={{ marginBottom: 4 }}>
          <SoldLotsTitle title="被卖出批次" mode={trade.lotMode} testId="closed-sold-lot-mode" />
        </div>
        <Table<ClosedSoldLot>
          rowKey="tradeId"
          size="small"
          columns={soldLotColumns}
          dataSource={trade.soldLots ?? []}
          pagination={false}
          onRow={(lot) =>
            ({
              'data-testid': 'closed-sold-lot-row',
              'data-trade-id': lot.tradeId,
            }) as HTMLAttributes<HTMLElement>
          }
        />
      </div>
    )
  }
  return (
    <Table<CoveredLot>
      rowKey="tradeId"
      size="small"
      columns={lotColumns}
      dataSource={trade.coveredLots}
      pagination={false}
      onRow={(lot) =>
        ({
          'data-testid': 'closed-lot-row',
          'data-trade-id': lot.tradeId,
        }) as HTMLAttributes<HTMLElement>
      }
    />
  )
}

function hasExpandedLots(trade: ClosedTrade): boolean {
  return trade.type !== 'STOCK' || trade.soldLots !== null
}

interface ClosedTradeTableProps {
  trades: ClosedTrade[]
  loading: boolean
  empty: ReactNode
}

/**
 * Read-only closed records in backend order (option closes and FEAT-040 stock sales); each row
 * expands to its covered lots (options) or sold lots (stocks), FIFO. Rows are keyed by type + id.
 * FEAT-046: 全部账户 mode adds the 账户 column; 历史 switches to the row's account first (Q231).
 */
export function ClosedTradeTable({ trades, loading, empty }: ClosedTradeTableProps) {
  const allAccounts = useIsAllAccounts()
  return (
    <Table<ClosedTrade>
      rowKey={closedRowKey}
      size="small"
      columns={allAccounts ? [accountColumn, ...columns] : columns}
      dataSource={trades}
      loading={loading}
      pagination={false}
      onRow={(trade) =>
        ({
          'data-testid': 'closed-row',
          'data-trade-id': trade.id,
          'data-record-type': trade.type,
          'data-account-id': trade.accountId,
        }) as HTMLAttributes<HTMLElement>
      }
      expandable={{
        // FEAT-028: 零股现金 rows have no sold lots (their source lot is on the split record).
        rowExpandable: hasExpandedLots,
        expandedRowRender: (trade) => <ExpandedLots trade={trade} />,
        expandIcon: ({ expanded, onExpand, record }) => {
          if (!hasExpandedLots(record)) return null
          const what = record.type === 'STOCK' ? '被卖出批次' : '被平批次'
          return (
            <Button
              type="text"
              size="small"
              aria-expanded={expanded}
              aria-label={expanded ? `收起${what}` : `展开${what}`}
              onClick={(event) => {
                onExpand(record, event)
              }}
              data-testid="closed-expand"
            >
              {expanded ? '−' : '+'}
            </Button>
          )
        },
      }}
      locale={{ emptyText: empty }}
      scroll={{ x: 'max-content' }}
    />
  )
}
