import { Button, Space, Table, Tag, Tooltip, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { HTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type {
  StockPendingFraction,
  StockPosition,
  StockPositionLot,
  UnderlyingQuote,
} from '../../api/types'
import { EMPTY_VALUE, formatFractionalShares, formatInteger, formatMoney } from '../../utils/format'
import { QuoteTimeCell, UnderlyingPriceCell } from '../quote/QuoteCells'
import { quotePriceText } from '../quote/quoteLabels'
import { MarketValueCell, UnrealizedPnlCell } from '../unrealized/UnrealizedCells'
import { splitAdjustmentText, stockTimeText, stockTypeLabel } from './stockLabels'
import { stocksUrlForSymbol } from './stockListFilters'
import { AccountNameCell } from '../account/AccountNameCell'
import { rowAccountKey } from '../account/rowAccountKey'

const NUMERIC = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const

const lotColumns = (quote: UnderlyingQuote | undefined): ColumnsType<StockPositionLot> => [
  {
    title: '来源',
    key: 'source',
    render: (_value: unknown, lot) => (
      <Space size={4} style={{ whiteSpace: 'nowrap' }}>
        <span data-testid="stock-lot-source">
          {stockTypeLabel(lot.type)} #{lot.tradeId}
        </span>
        {/* FEAT-028: one tag per split this lot went through ("合股 8 : 1"). */}
        {(lot.splitAdjustments ?? []).map((adjustment) => {
          const detail = splitAdjustmentText(adjustment)
          return (
            <Tooltip key={adjustment.splitTradeId} title={detail}>
              <Tag
                color="cyan"
                style={{ marginInlineEnd: 0 }}
                data-testid="stock-lot-split-tag"
                data-detail={detail}
              >
                {adjustment.ratioLabel}
              </Tag>
            </Tooltip>
          )
        })}
      </Space>
    ),
  },
  {
    title: '时间（美东）',
    key: 'time',
    render: (_value: unknown, lot) => (
      <span data-testid="stock-lot-time" style={{ whiteSpace: 'nowrap' }}>
        {stockTimeText(lot)}
      </span>
    ),
  },
  {
    title: '原股数',
    key: 'originalShares',
    align: 'right',
    render: (_value: unknown, lot) => (
      <span data-testid="stock-lot-original-shares" style={NUMERIC}>
        {formatInteger(lot.originalShares)}
      </span>
    ),
  },
  {
    title: '剩余股数',
    key: 'remainingShares',
    align: 'right',
    render: (_value: unknown, lot) => (
      <span data-testid="stock-lot-remaining-shares" style={NUMERIC}>
        {formatInteger(lot.remainingShares)}
      </span>
    ),
  },
  // FEAT-059: the backend's per-share cost, formatted like the row's 每股平均成本.
  {
    title: '每股成本',
    key: 'costPerShare',
    align: 'right',
    render: (_value: unknown, lot) => (
      <span data-testid="stock-lot-cost-per-share" style={NUMERIC}>
        {formatMoney(lot.costPerShare)}
      </span>
    ),
  },
  {
    title: '剩余成本',
    key: 'remainingCost',
    align: 'right',
    render: (_value: unknown, lot) => (
      <span data-testid="stock-lot-remaining-cost" style={NUMERIC}>
        {formatMoney(lot.remainingCost)}
      </span>
    ),
  },
  // FEAT-059: the position row's 现价, number only (labels and actions stay on the row).
  {
    title: '现价',
    key: 'price',
    align: 'right',
    render: () => (
      <span data-testid="stock-lot-price" style={NUMERIC}>
        {quotePriceText(quote?.price)}
      </span>
    ),
  },
  // FEAT-048 (Q237): the lot's backend 市值 / 未实现盈亏, rendered exactly like the position row's cells.
  {
    title: '市值',
    key: 'marketValue',
    align: 'right',
    render: (_value: unknown, lot) => <MarketValueCell row={lot} testIdPrefix="stock-lot" />,
  },
  {
    title: '未实现盈亏',
    key: 'unrealizedPnl',
    align: 'right',
    render: (_value: unknown, lot) => <UnrealizedPnlCell row={lot} testIdPrefix="stock-lot" />,
  },
  {
    title: '备注',
    key: 'note',
    render: (_value: unknown, lot) => {
      const note = lot.note?.trim() ? lot.note : null
      return (
        <Typography.Text
          data-testid="stock-lot-note"
          style={{ maxWidth: 240 }}
          ellipsis={note === null ? false : { tooltip: note }}
          title={note ?? undefined}
        >
          {note ?? EMPTY_VALUE}
        </Typography.Text>
      )
    },
  },
]

interface StockLotTableProps {
  lots: StockPositionLot[]
  /** Quote of the position row the lots belong to. */
  quote: UnderlyingQuote | undefined
}

function StockLotTable({ lots, quote }: StockLotTableProps) {
  return (
    <Table<StockPositionLot>
      rowKey="tradeId"
      size="small"
      columns={lotColumns(quote)}
      dataSource={lots}
      pagination={false}
      onRow={(lot) =>
        ({
          'data-testid': 'stock-lot-row',
          'data-trade-id': lot.tradeId,
        }) as HTMLAttributes<HTMLElement>
      }
      data-testid="stock-position-lots"
    />
  )
}

const pendingFractionColumns = (
  onSettle: ((fraction: StockPendingFraction) => void) | undefined,
): ColumnsType<StockPendingFraction> => [
  {
    title: '零股（待现金入账）',
    key: 'label',
    render: (_value: unknown, fraction) => (
      <span data-testid="stock-fraction-label" style={{ whiteSpace: 'nowrap' }}>
        零股（待现金入账）{fraction.ratioLabel}
      </span>
    ),
  },
  {
    title: '股数',
    key: 'shares',
    align: 'right',
    render: (_value: unknown, fraction) => (
      <span data-testid="stock-fraction-shares" style={NUMERIC}>
        {formatFractionalShares(fraction.fractionalShares)}
      </span>
    ),
  },
  {
    title: '成本',
    key: 'cost',
    align: 'right',
    render: (_value: unknown, fraction) => (
      <span data-testid="stock-fraction-cost" style={NUMERIC}>
        {formatMoney(fraction.cost)}
      </span>
    ),
  },
  {
    title: '来源批次',
    key: 'sourceLot',
    render: (_value: unknown, fraction) => (
      <span data-testid="stock-fraction-source" style={{ whiteSpace: 'nowrap' }}>
        {stockTypeLabel(fraction.sourceLot.type)} #{fraction.sourceLot.tradeId}（
        {stockTimeText(fraction.sourceLot)}）
      </span>
    ),
  },
  {
    title: '生效日',
    key: 'effectiveDate',
    render: (_value: unknown, fraction) => (
      <span data-testid="stock-fraction-effective-date" style={{ whiteSpace: 'nowrap' }}>
        {fraction.effectiveDate}
      </span>
    ),
  },
  ...(onSettle === undefined
    ? []
    : [
        {
          title: '操作',
          key: 'actions',
          render: (_value: unknown, fraction: StockPendingFraction) => (
            <Button
              size="small"
              onClick={() => {
                onSettle(fraction)
              }}
              data-testid="stock-fraction-settle"
            >
              零股入账
            </Button>
          ),
        },
      ]),
]

interface PositionLotsProps {
  position: StockPosition
  /** FEAT-028: 零股入账; undefined in 全部账户 mode (read-only). */
  onSettle: ((fraction: StockPendingFraction) => void) | undefined
}

/** Expanded row: the FIFO lots, then (FEAT-028) the pending fractional shares, if any. */
function PositionLots({ position, onSettle }: PositionLotsProps) {
  const fractions = position.pendingFractions ?? []
  return (
    <Space orientation="vertical" size={8} style={{ width: '100%' }}>
      {(position.lots.length > 0 || fractions.length === 0) && (
        <StockLotTable lots={position.lots} quote={position.quote} />
      )}
      {fractions.length > 0 && (
        <Table<StockPendingFraction>
          rowKey="splitTradeId"
          size="small"
          columns={pendingFractionColumns(onSettle)}
          dataSource={fractions}
          pagination={false}
          onRow={(fraction) =>
            ({
              'data-testid': 'stock-fraction-row',
              'data-split-trade-id': fraction.splitTradeId,
            }) as HTMLAttributes<HTMLElement>
          }
          data-testid="stock-position-fractions"
        />
      )}
    </Space>
  )
}

interface StockPositionTableProps {
  positions: StockPosition[]
  loading: boolean
  empty: ReactNode
  /** "卖出": opens the stock entry form with type SELL and the symbol prefilled. */
  onSell: (position: StockPosition) => void
  /** FEAT-035: 全部账户 mode — adds the 账户 first column and drops the 操作 (卖出) column. */
  allAccounts?: boolean
  /** FEAT-028 "拆股 / 合股": opens the split dialog for the row's symbol. */
  onSplit?: (position: StockPosition) => void
  /** FEAT-028 "零股入账" of one pending fraction (expanded row). */
  onSettleFraction?: (position: StockPosition, fraction: StockPendingFraction) => void
}

/** Stock positions in backend order (symbol ascending); rows expand to their FIFO lots. */
export function StockPositionTable({
  positions,
  loading,
  empty,
  onSell,
  allAccounts = false,
  onSplit,
  onSettleFraction,
}: StockPositionTableProps) {
  const allColumns: ColumnsType<StockPosition> = [
    // FEAT-035 (Q214): 账户 first column, only in 全部账户 mode.
    ...(allAccounts
      ? [
          {
            title: '账户',
            key: 'account',
            render: (_value: unknown, position: StockPosition) => (
              <AccountNameCell row={position} testId="stock-position-account" />
            ),
          },
        ]
      : []),
    {
      title: '标的',
      key: 'symbol',
      render: (_value: unknown, position) => (
        <Link
          to={stocksUrlForSymbol(position.symbol)}
          data-testid="stock-position-symbol"
          title="查看该标的的股票交易"
        >
          {position.symbol}
        </Link>
      ),
    },
    {
      title: '持股',
      key: 'shares',
      align: 'right',
      render: (_value: unknown, position) => (
        <>
          <span data-testid="stock-position-shares" style={NUMERIC}>
            {formatInteger(position.shares)}
          </span>
          {/* FEAT-028: not part of the shares held (Q318). */}
          {position.pendingFractionalShares != null && (
            <Typography.Text
              type="secondary"
              style={{ fontSize: 12, whiteSpace: 'nowrap', marginInlineStart: 6 }}
              data-testid="stock-position-pending-fraction"
            >
              + 零股 {formatFractionalShares(position.pendingFractionalShares)} 待入账
            </Typography.Text>
          )}
        </>
      ),
    },
    // FEAT-016: 现价 / 报价时间 from the backend's quote (shared across accounts).
    {
      title: '现价',
      key: 'price',
      align: 'right',
      render: (_value: unknown, position) => (
        <UnderlyingPriceCell
          symbol={position.symbol}
          quote={position.quote}
          testId="stock-position-price"
        />
      ),
    },
    // FEAT-017: market value and unrealized P&L from the backend (无报价 when no price).
    {
      title: '市值',
      key: 'marketValue',
      align: 'right',
      render: (_value: unknown, position) => (
        <MarketValueCell row={position} testIdPrefix="stock-position" />
      ),
    },
    {
      title: '未实现盈亏',
      key: 'unrealizedPnl',
      align: 'right',
      render: (_value: unknown, position) => (
        <UnrealizedPnlCell row={position} testIdPrefix="stock-position" />
      ),
    },
    {
      title: '报价时间',
      key: 'quoteTime',
      render: (_value: unknown, position) => (
        <QuoteTimeCell quote={position.quote} testId="stock-position-quote-time" />
      ),
    },
    // FEAT-039: shares covering short calls and the rest (both from the backend).
    {
      title: '被覆盖',
      key: 'coveredShares',
      align: 'right',
      render: (_value: unknown, position) => (
        <span data-testid="stock-position-covered-shares" style={NUMERIC}>
          {formatInteger(position.coveredShares)}
        </span>
      ),
    },
    {
      title: '可用',
      key: 'availableShares',
      align: 'right',
      render: (_value: unknown, position) => (
        <span data-testid="stock-position-available-shares" style={NUMERIC}>
          {formatInteger(position.availableShares)}
        </span>
      ),
    },
    {
      title: '总成本',
      key: 'totalCost',
      align: 'right',
      render: (_value: unknown, position) => (
        <span data-testid="stock-position-total-cost" style={NUMERIC}>
          {formatMoney(position.totalCost)}
        </span>
      ),
    },
    {
      title: '每股平均成本',
      key: 'averageCost',
      align: 'right',
      render: (_value: unknown, position) => (
        <span data-testid="stock-position-average-cost" style={NUMERIC}>
          {formatMoney(position.averageCost)}
        </span>
      ),
    },
    {
      title: '批次数',
      key: 'lotCount',
      align: 'right',
      render: (_value: unknown, position) => (
        <span data-testid="stock-position-lot-count">{position.lotCount}</span>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      // FEAT-028: a row with 0 shares (only pending fractional shares) has nothing to sell or split.
      render: (_value: unknown, position) =>
        position.shares > 0 ? (
          <Space size={4} style={{ whiteSpace: 'nowrap' }}>
            <Button
              size="small"
              onClick={() => {
                onSell(position)
              }}
              data-testid="stock-position-sell"
            >
              卖出
            </Button>
            {onSplit !== undefined && (
              <Button
                size="small"
                onClick={() => {
                  onSplit(position)
                }}
                data-testid="stock-position-split"
              >
                拆股 / 合股
              </Button>
            )}
          </Space>
        ) : null,
    },
  ]
  // FEAT-035 rule 5 (Q217): no 卖出 in 全部账户 mode (hidden, not disabled).
  const columns = allAccounts
    ? allColumns.filter((column) => column.key !== 'actions')
    : allColumns

  return (
    <Table<StockPosition>
      // FEAT-035 (Q215): the same symbol may appear once per account.
      rowKey={(position) => rowAccountKey(position, position.symbol)}
      size="small"
      columns={columns}
      dataSource={positions}
      loading={loading}
      pagination={false}
      onRow={(position) =>
        ({
          'data-testid': 'stock-position-row',
          'data-symbol': position.symbol,
          'data-account-id': position.accountId,
        }) as HTMLAttributes<HTMLElement>
      }
      expandable={{
        expandedRowRender: (position) => (
          <PositionLots
            position={position}
            onSettle={
              allAccounts || onSettleFraction === undefined
                ? undefined
                : (fraction) => {
                    onSettleFraction(position, fraction)
                  }
            }
          />
        ),
        expandIcon: ({ expanded, onExpand, record }) => (
          <Button
            type="text"
            size="small"
            aria-expanded={expanded}
            aria-label={expanded ? `收起 ${record.symbol} 的批次` : `展开 ${record.symbol} 的批次`}
            onClick={(event) => {
              onExpand(record, event)
            }}
            data-testid="stock-position-expand"
          >
            {expanded ? '−' : '+'}
          </Button>
        ),
      }}
      locale={{ emptyText: empty }}
      scroll={{ x: 'max-content' }}
    />
  )
}
