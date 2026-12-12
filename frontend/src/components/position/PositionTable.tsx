import { Button, Space, Table, Tag, theme, Tooltip, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useState, type HTMLAttributes, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { OptionPosition, OptionPositionLot } from '../../api/types'
import { decimalSign, EMPTY_VALUE, formatDateTimeNY, formatMoney } from '../../utils/format'
import { BidAskCell, OptionMarkCell, QuoteTimeCell, UnderlyingPriceCell } from '../quote/QuoteCells'
import { carriedFromText, tradeActionLabel } from '../trade/tradeLabels'
import { MarketValueCell, UnrealizedPnlCell } from '../unrealized/UnrealizedCells'
import { GreeksHeader, GreeksIvCell, GreekValueCell } from '../greeks/GreeksCells'
import { GREEKS_COLUMNS } from '../greeks/greeksLabels'
import { ADHOC_CLOSURE_TAG_TEXT } from './adhocClosure'
import { coverageTags } from './coverageLabels'
import { DirectionTag, DteCell, SignedMoney } from './PositionCells'
import { ADJUST_EXPIRATION_BUTTON_TEXT, isExpirationAdjustable } from './expirationAdjustment'
import { tradesUrlForPosition } from './positionLinks'
import { DELIVERABLE_CASH_BUTTON_TEXT, deliverableValueText } from './deliverableCash'
import { DeliverableCashModal } from './DeliverableCashModal'
import { AccountNameCell } from '../account/AccountNameCell'
import { rowAccountKey } from '../account/rowAccountKey'

function FrozenMoney({ value, testId }: { value: string; testId: string }) {
  return (
    <span data-testid={testId} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {decimalSign(value) === 0 ? EMPTY_VALUE : formatMoney(value)}
    </span>
  )
}

/**
 * FEAT-039 (Q62): short calls freeze no cash; the cell shows `已覆盖 N 股` (受检) and / or
 * `未覆盖` (旧批次) with hover text, all values from the backend.
 */
function CoverageCell({ position }: { position: OptionPosition }) {
  const tags = coverageTags(position)
  return (
    <span data-testid="position-cell-frozen" style={{ whiteSpace: 'nowrap' }}>
      {tags.length === 0
        ? EMPTY_VALUE
        : tags.map((tag, index) => (
            <Tooltip key={tag.kind} title={tag.hint}>
              <Tag
                color={tag.kind === 'checked' ? 'success' : 'warning'}
                data-testid={`position-cell-coverage-${tag.kind}`}
                style={{
                  cursor: 'help',
                  marginInlineEnd: index === tags.length - 1 ? 0 : undefined,
                }}
              >
                {tag.label}
              </Tag>
            </Tooltip>
          ))}
    </span>
  )
}

/** FEAT-009 requirement: hover text of the 剩余交易日 column header. */
const REMAINING_TRADING_DAYS_HINT =
  '今天之后到到期日（含）的美股交易日数，不含周末和休市日'

/** FEAT-009 (Q125): the backend's count; null (expired) or missing → "—". No client-side math. */
function RemainingTradingDaysCell({ position }: { position: OptionPosition }) {
  const value = position.remainingTradingDays
  return (
    <span data-testid="position-cell-remaining-trading-days">
      {value == null ? EMPTY_VALUE : value}
    </span>
  )
}

const lotColumns: ColumnsType<OptionPositionLot> = [
  {
    title: '开仓时间（美东）',
    key: 'tradedAt',
    render: (_value: unknown, lot) => (
      <span data-testid="lot-cell-time" style={{ whiteSpace: 'nowrap' }}>
        {formatDateTimeNY(lot.tradedAt)}
      </span>
    ),
  },
  {
    title: '方向',
    key: 'action',
    // FEAT-062: a carried-over lot (拆股调整开仓) names its original opening record.
    render: (_value: unknown, lot) => {
      const carried = carriedFromText(lot.carriedFrom)
      return (
        <Space size={4} style={{ whiteSpace: 'nowrap' }}>
          <span data-testid="lot-cell-action">{tradeActionLabel(lot.action)}</span>
          {carried !== null && (
            <Typography.Text type="secondary" data-testid="lot-cell-carried-from">
              （{carried}）
            </Typography.Text>
          )}
        </Space>
      )
    },
  },
  {
    title: '剩余 / 原张数',
    key: 'contracts',
    align: 'right',
    render: (_value: unknown, lot) => (
      <span data-testid="lot-cell-contracts">
        {lot.remainingContracts} / {lot.originalContracts}
      </span>
    ),
  },
  {
    title: '剩余开仓净额',
    key: 'remainingNetAmount',
    align: 'right',
    render: (_value: unknown, lot) => (
      <SignedMoney value={lot.remainingNetAmount} testId="lot-cell-net-amount" />
    ),
  },
  // FEAT-048: the lot's backend 市值 / 未实现盈亏, rendered exactly like the position row's cells.
  {
    title: '市值',
    key: 'marketValue',
    align: 'right',
    render: (_value: unknown, lot) => <MarketValueCell row={lot} testIdPrefix="lot-cell" />,
  },
  {
    title: '未实现盈亏',
    key: 'unrealizedPnl',
    align: 'right',
    render: (_value: unknown, lot) => <UnrealizedPnlCell row={lot} testIdPrefix="lot-cell" />,
  },
  {
    title: '冻结',
    key: 'remainingFrozen',
    align: 'right',
    render: (_value: unknown, lot) => (
      <FrozenMoney value={lot.remainingFrozen} testId="lot-cell-frozen" />
    ),
  },
  {
    title: '备注',
    key: 'note',
    render: (_value: unknown, lot) => {
      const note = lot.note?.trim() ? lot.note : null
      return (
        <Typography.Text
          data-testid="lot-cell-note"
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

function LotTable({ lots }: { lots: OptionPositionLot[] }) {
  return (
    <Table<OptionPositionLot>
      rowKey="tradeId"
      size="small"
      columns={lotColumns}
      dataSource={lots}
      pagination={false}
      onRow={(lot) =>
        ({ 'data-testid': 'lot-row', 'data-trade-id': lot.tradeId }) as HTMLAttributes<HTMLElement>
      }
      data-testid="position-lots"
    />
  )
}

function positionColumns(
  onClosePosition: (position: OptionPosition) => void,
  onExpirePosition: (position: OptionPosition) => void,
  onAssignPosition: (position: OptionPosition) => void,
  onExercisePosition: (position: OptionPosition) => void,
  onAdjustExpiration: (position: OptionPosition) => void,
  onSetDeliverableCash: (position: OptionPosition) => void,
  showGreeks: boolean,
  allAccounts: boolean,
): ColumnsType<OptionPosition> {
  // FEAT-018 (Q173): IV / Delta / Gamma / Theta / Vega right after 未实现盈亏 while 显示 Greeks is on.
  const greeksColumns: ColumnsType<OptionPosition> = showGreeks
    ? GREEKS_COLUMNS.map(({ key, title, hint }) => ({
        title: <GreeksHeader columnKey={key} title={title} hint={hint} />,
        key: `greeks-${key}`,
        align: 'right' as const,
        render: (_value: unknown, position: OptionPosition) =>
          key === 'iv' ? (
            <GreeksIvCell greeks={position.greeks} />
          ) : (
            <GreekValueCell greeks={position.greeks} greek={key} />
          ),
      }))
    : []
  // FEAT-035 (Q214): 账户 first column, only in 全部账户 mode.
  const accountColumns: ColumnsType<OptionPosition> = allAccounts
    ? [
        {
          title: '账户',
          key: 'account',
          render: (_value: unknown, position: OptionPosition) => (
            <AccountNameCell row={position} testId="position-cell-account" />
          ),
        },
      ]
    : []
  const columns: ColumnsType<OptionPosition> = [
    ...accountColumns,
    {
      title: '合约',
      key: 'contract',
      // FEAT-062: an adjusted contract carries its 交割物 tag (hover: the split it came from).
      render: (_value: unknown, position) => (
        <Space orientation="vertical" size={2}>
          <Link
            to={tradesUrlForPosition(position)}
            data-testid="position-cell-contract"
            style={{ whiteSpace: 'nowrap' }}
          >
            {position.contractLabel}
          </Link>
          {position.adjustmentLabel != null && (
            <Tooltip
              title={
                position.splitRatioLabel == null
                  ? undefined
                  : `${position.splitRatioLabel}（生效日 ${position.splitEffectiveDate ?? EMPTY_VALUE}）`
              }
            >
              <Tag
                color="geekblue"
                style={{ marginInlineEnd: 0 }}
                data-testid="position-adjusted-tag"
              >
                {position.adjustmentLabel}
              </Tag>
            </Tooltip>
          )}
        </Space>
      ),
    },
    {
      title: '方向',
      key: 'direction',
      render: (_value: unknown, position) => (
        <DirectionTag direction={position.direction} testId="position-cell-direction" />
      ),
    },
    {
      title: '张数',
      key: 'contracts',
      align: 'right',
      render: (_value: unknown, position) => (
        <span data-testid="position-cell-contracts" style={{ whiteSpace: 'nowrap' }}>
          {position.contracts}
          {position.multiplier !== 100 && `（multiplier ${String(position.multiplier)}）`}
        </span>
      ),
    },
    // FEAT-016: quotes from the backend (shared across accounts), shown as-is.
    {
      title: '标的价',
      key: 'underlyingPrice',
      align: 'right',
      render: (_value: unknown, position) => (
        // FEAT-062: an adjusted contract's underlying quote is its 交割标的's.
        <UnderlyingPriceCell
          symbol={position.deliverableSymbol ?? position.symbol}
          quote={position.underlyingQuote}
          testId="position-underlying-price"
        />
      ),
    },
    {
      title: 'Bid / Ask',
      key: 'bidAsk',
      align: 'right',
      render: (_value: unknown, position) => <BidAskCell position={position} />,
    },
    {
      title: 'Mark',
      key: 'mark',
      align: 'right',
      // FEAT-062 (rule 7): 估值来源 of an adjusted contract under its mark.
      render: (_value: unknown, position) => {
        const label = position.valuationLabel ?? null
        const value = position.deliverableValuePerContract ?? null
        return (
          <Space orientation="vertical" size={2} style={{ alignItems: 'flex-end' }}>
            <OptionMarkCell position={position} />
            {label !== null && (
              <Typography.Text
                type="secondary"
                style={{ whiteSpace: 'nowrap' }}
                data-testid="position-valuation"
                data-valuation-source={position.valuationSource ?? ''}
              >
                {value !== null && (
                  <span data-testid="position-valuation-value">
                    {deliverableValueText(value)}{' '}
                  </span>
                )}
                <span data-testid="position-valuation-label">{label}</span>
              </Typography.Text>
            )}
          </Space>
        )
      },
    },
    // FEAT-017: market value and unrealized P&L from the backend (labels when not computable).
    {
      title: '市值',
      key: 'marketValue',
      align: 'right',
      render: (_value: unknown, position) => (
        <MarketValueCell row={position} testIdPrefix="position" />
      ),
    },
    {
      title: '未实现盈亏',
      key: 'unrealizedPnl',
      align: 'right',
      render: (_value: unknown, position) => (
        <UnrealizedPnlCell row={position} testIdPrefix="position" />
      ),
    },
    ...greeksColumns,
    {
      title: '报价时间',
      key: 'quoteTime',
      render: (_value: unknown, position) => (
        <QuoteTimeCell quote={position.optionQuote} testId="position-quote-time" />
      ),
    },
    {
      title: '开仓净额合计',
      key: 'openingNetTotal',
      align: 'right',
      render: (_value: unknown, position) => (
        <SignedMoney value={position.openingNetTotal} testId="position-cell-opening-net" />
      ),
    },
    {
      title: '每张平均净额（仅供参考）',
      key: 'averageNetPerContract',
      align: 'right',
      render: (_value: unknown, position) => (
        <SignedMoney value={position.averageNetPerContract} testId="position-cell-average-net" />
      ),
    },
    {
      title: '冻结现金',
      key: 'frozenCash',
      align: 'right',
      render: (_value: unknown, position) =>
        position.direction === 'SHORT' && position.optionType === 'CALL' ? (
          <CoverageCell position={position} />
        ) : (
          <FrozenMoney value={position.frozenCash} testId="position-cell-frozen" />
        ),
    },
    {
      title: '到期日',
      key: 'expirationDate',
      render: (_value: unknown, position) => (
        <span style={{ whiteSpace: 'nowrap' }}>
          <span data-testid="position-cell-expiration">{position.expirationDate}</span>
          {/* FEAT-042 rule 5: backend flag; hover shows the closure's eventName. */}
          {position.expiresOnAdhocClosure === true && (
            <Tooltip title={position.adhocClosureEventName}>
              <Tag
                color="error"
                style={{ marginLeft: 6, marginInlineEnd: 0, cursor: 'help' }}
                data-testid="position-adhoc-closure-tag"
                data-event-name={position.adhocClosureEventName ?? ''}
              >
                {ADHOC_CLOSURE_TAG_TEXT}
              </Tag>
            </Tooltip>
          )}
        </span>
      ),
    },
    {
      title: 'DTE',
      key: 'dte',
      align: 'right',
      render: (_value: unknown, position) => <DteCell position={position} />,
    },
    {
      title: (
        <Tooltip title={REMAINING_TRADING_DAYS_HINT}>
          <span>剩余交易日</span>
        </Tooltip>
      ),
      key: 'remainingTradingDays',
      align: 'right',
      render: (_value: unknown, position) => <RemainingTradingDaysCell position={position} />,
    },
    {
      title: '批次数',
      key: 'lotCount',
      align: 'right',
      render: (_value: unknown, position) => (
        <span data-testid="position-cell-lot-count">{position.lotCount}</span>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      // Backend flags only: 平仓 before 16:00 NY on the expiration date (`closable`), 作废 from
      // 17:30 (`expirable`, FEAT-012), and 被指派 on short puts / calls at any time (`assignable`,
      // FEAT-013 / FEAT-041 Q95 — the only button while 到期待确认), and 行权 on long calls / puts at
      // any time (`exercisable`, FEAT-014 Q81 — next to 平仓 / 作废, alone while 到期待确认).
      // FEAT-043: 调整到期日 on rows the backend marks `expirationAdjustable`.
      render: (_value: unknown, position) => {
        const exercisable = position.exercisable === true
        const adjustable = isExpirationAdjustable(position)
        // FEAT-062 rule 4: 设置交割现金 on adjusted contracts (also once closed is not listed).
        const cashSettable = position.adjusted === true
        if (
          !position.closable &&
          !position.expirable &&
          !position.assignable &&
          !exercisable &&
          !adjustable &&
          !cashSettable
        ) {
          return null
        }
        return (
          <Space size={4} style={{ whiteSpace: 'nowrap' }}>
            {position.closable && (
              <Button
                size="small"
                onClick={() => {
                  onClosePosition(position)
                }}
                data-testid="position-close"
              >
                平仓
              </Button>
            )}
            {position.expirable && (
              <Button
                size="small"
                danger
                onClick={() => {
                  onExpirePosition(position)
                }}
                data-testid="position-expire"
              >
                作废
              </Button>
            )}
            {position.assignable && (
              <Button
                size="small"
                onClick={() => {
                  onAssignPosition(position)
                }}
                data-testid="position-assign"
              >
                被指派
              </Button>
            )}
            {exercisable && (
              <Button
                size="small"
                onClick={() => {
                  onExercisePosition(position)
                }}
                data-testid="position-exercise"
              >
                行权
              </Button>
            )}
            {adjustable && (
              <Button
                size="small"
                onClick={() => {
                  onAdjustExpiration(position)
                }}
                data-testid="position-adjust-expiration"
              >
                {ADJUST_EXPIRATION_BUTTON_TEXT}
              </Button>
            )}
            {cashSettable && (
              <Button
                size="small"
                onClick={() => {
                  onSetDeliverableCash(position)
                }}
                data-testid="position-deliverable-cash-set"
              >
                {DELIVERABLE_CASH_BUTTON_TEXT}
              </Button>
            )}
          </Space>
        )
      },
    },
  ]
  // FEAT-035 rule 5 (Q217): no write buttons at all in 全部账户 mode (hidden, not disabled).
  return allAccounts ? columns.filter((column) => column.key !== 'actions') : columns
}

interface PositionTableProps {
  positions: OptionPosition[]
  loading: boolean
  empty: ReactNode
  /** Opens the 平仓 dialog for a closable position. */
  onClosePosition: (position: OptionPosition) => void
  /** Opens the 作废 dialog for an expirable position (FEAT-012). */
  onExpirePosition: (position: OptionPosition) => void
  /** Opens the 被指派 dialog for an assignable position (FEAT-013). */
  onAssignPosition: (position: OptionPosition) => void
  /** Opens the 行权 dialog for an exercisable long position (FEAT-014). */
  onExercisePosition: (position: OptionPosition) => void
  /** Opens the 调整到期日 dialog for an adjustable position (FEAT-043). */
  onAdjustExpiration?: (position: OptionPosition) => void
  /** FEAT-042: row highlighted after 去调整 (by contract label); null/omitted for none. */
  highlightedContract?: string | null
  /** FEAT-018: adds the IV / Greeks columns after 未实现盈亏 (显示 Greeks switch, default off). */
  showGreeks?: boolean
  /** FEAT-035: 全部账户 mode — adds the 账户 first column and drops the 操作 column. */
  allAccounts?: boolean
}

const NO_ADJUST = () => undefined

/**
 * Positions in backend order; each row expands to its FIFO lots and has 平仓 (closable),
 * 作废 (expirable, FEAT-012), 被指派 (assignable, FEAT-013) and 行权 (exercisable, FEAT-014) by
 * the backend's flags.
 */
export function PositionTable({
  positions,
  loading,
  empty,
  onClosePosition,
  onExpirePosition,
  onAssignPosition,
  onExercisePosition,
  onAdjustExpiration = NO_ADJUST,
  highlightedContract = null,
  showGreeks = false,
  allAccounts = false,
}: PositionTableProps) {
  const { token } = theme.useToken()
  const [cashPosition, setCashPosition] = useState<OptionPosition | null>(null)
  return (
    <>
      <Table<OptionPosition>
        // FEAT-035 (Q215): the same contract may appear once per account.
        rowKey={(position) => rowAccountKey(position, position.contractLabel)}
        size="small"
        columns={positionColumns(
          onClosePosition,
          onExpirePosition,
          onAssignPosition,
          onExercisePosition,
          onAdjustExpiration,
          setCashPosition,
          showGreeks,
          allAccounts,
        )}
        dataSource={positions}
        loading={loading}
        pagination={false}
        onRow={(position) =>
          ({
            'data-testid': 'position-row',
            'data-contract': position.contractLabel,
            'data-account-id': position.accountId,
            ...(!allAccounts && position.contractLabel === highlightedContract
              ? {
                  'data-highlighted': 'true',
                  style: { background: token.colorErrorBg },
                }
              : {}),
          }) as HTMLAttributes<HTMLElement>
        }
        expandable={{
          expandedRowRender: (position) => <LotTable lots={position.lots} />,
          expandIcon: ({ expanded, onExpand, record }) => (
            <Button
              type="text"
              size="small"
              aria-expanded={expanded}
              aria-label={
                expanded
                  ? `收起 ${record.contractLabel} 的批次`
                  : `展开 ${record.contractLabel} 的批次`
              }
              onClick={(event) => {
                onExpand(record, event)
              }}
              data-testid="position-expand"
            >
              {expanded ? '−' : '+'}
            </Button>
          ),
        }}
        locale={{ emptyText: empty }}
        scroll={{ x: 'max-content' }}
      />
      {cashPosition !== null && (
        <DeliverableCashModal
          position={cashPosition}
          onDone={() => {
            setCashPosition(null)
          }}
        />
      )}
    </>
  )
}
