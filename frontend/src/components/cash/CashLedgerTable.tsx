import { useIsAllAccounts } from '../../account/AccountContext'
import { useAccountQuery } from '../../account/useAccountQuery'
import { Button, Card, Pagination, Space, Table, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { type HTMLAttributes, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CASH_LEDGER_PAGE_SIZE,
  cashQueryKeys,
  deleteCashTransfer,
  getCashLedger,
} from '../../api/cash'
import { AccountNameCell } from '../account/AccountNameCell'
import { HistoryLink } from '../account/HistoryLink'
import { DeleteConfirmModal } from '../DeleteConfirmModal'
import { EditTransferModal } from './EditTransferModal'
import { isTransferType, LEDGER_FEE_HINT, TRANSFER_TYPE_LABELS, withSymbol } from './transferTypes'
import type { CashLedgerEntry, CashSourceType } from '../../api/types'
import { decimalSign, EMPTY_VALUE, formatDateTimeNY, formatMoney } from '../../utils/format'
import { QueryError } from '../QueryError'

const SOURCE_TYPE_LABELS: Record<string, string> = {
  ...TRANSFER_TYPE_LABELS,
  OPTION_OPEN: '期权开仓',
  OPTION_CLOSE: '期权平仓',
  OPTION_EXPIRE: '到期作废',
  OPTION_ASSIGN: '被指派',
  OPTION_EXERCISE: '行权',
  STOCK_BUY: '股票买入',
  STOCK_SELL: '股票卖出',
  // FEAT-028: cash for a split's fractional share (edited on the 股票 page).
  STOCK_FRACTION_CASH: '零股现金',
}

/** Known source types get a Chinese label; unknown ones (added by later features) are shown as-is. */
function sourceTypeLabel(sourceType: CashSourceType): string {
  return SOURCE_TYPE_LABELS[sourceType] ?? sourceType
}

const AMOUNT_COLORS = { 1: '#389e0d', [-1]: '#cf1322', 0: undefined } as const

/** FEAT-046 (Q228): in 全部账户 mode each balance is that row's own account balance. */
export const BALANCE_TITLE = '余额'
export const ACCOUNT_BALANCE_TITLE = '账户余额'

const columns: ColumnsType<CashLedgerEntry> = [
  {
    title: '时间（美东）',
    dataIndex: 'occurredAt',
    key: 'occurredAt',
    render: (value: string) => (
      <span data-testid="cash-ledger-time">{formatDateTimeNY(value)}</span>
    ),
  },
  {
    title: '类型',
    dataIndex: 'sourceType',
    key: 'sourceType',
    render: (value: CashSourceType, entry: CashLedgerEntry) => (
      <span data-testid="cash-ledger-type">{withSymbol(sourceTypeLabel(value), entry.symbol)}</span>
    ),
  },
  {
    title: '金额',
    dataIndex: 'amount',
    key: 'amount',
    align: 'right',
    render: (value: string) => (
      <span
        data-testid="cash-ledger-amount"
        style={{ color: AMOUNT_COLORS[decimalSign(value)], fontVariantNumeric: 'tabular-nums' }}
      >
        {formatMoney(value, { signed: true })}
      </span>
    ),
  },
  {
    title: BALANCE_TITLE,
    dataIndex: 'balanceAfter',
    key: 'balanceAfter',
    align: 'right',
    render: (value: string) => (
      <span data-testid="cash-ledger-balance" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {formatMoney(value)}
      </span>
    ),
  },
  {
    title: '冻结变动',
    dataIndex: 'frozenChange',
    key: 'frozenChange',
    align: 'right',
    // Zero (deposits, withdrawals, BTO) is shown as a dash to keep the column quiet.
    render: (value: string | undefined) => (
      <span data-testid="cash-ledger-frozen" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {decimalSign(value) === 0 ? EMPTY_VALUE : formatMoney(value, { signed: true })}
      </span>
    ),
  },
  {
    title: '说明 / 备注',
    key: 'note',
    render: (_value: unknown, entry: CashLedgerEntry) => {
      const parts = [entry.description, entry.remark].filter(
        (part): part is string => part != null && part.trim() !== '',
      )
      return (
        <span data-testid="cash-ledger-note" style={{ whiteSpace: 'pre-wrap' }}>
          {parts.length > 0 ? parts.join(' — ') : EMPTY_VALUE}
        </span>
      )
    },
  },
]

/** FEAT-046 (Q214): 账户 first column, only in 全部账户 mode. */
const accountColumn: ColumnsType<CashLedgerEntry>[number] = {
  title: '账户',
  key: 'account',
  render: (_value: unknown, entry: CashLedgerEntry) => (
    <AccountNameCell row={entry} testId="cash-ledger-account" />
  ),
}

/** FEAT-046: 全部账户 mode adds the 账户 column and titles the balance 账户余额 (Q228). */
function buildColumns(allAccounts: boolean): ColumnsType<CashLedgerEntry> {
  if (!allAccounts) return columns
  return [
    accountColumn,
    ...columns.map((column) =>
      column.key === 'balanceAfter' ? { ...column, title: ACCOUNT_BALANCE_TITLE } : column,
    ),
  ]
}

/**
 * Only cash transfers (deposits, withdrawals, dividends, interest, fees) are edited here; option rows are edited in the trade list and stock
 * rows (FEAT-011) on the 股票 page.
 */
function isTransfer(entry: CashLedgerEntry): boolean {
  return isTransferType(entry.sourceType)
}

function isStockEntry(entry: CashLedgerEntry): boolean {
  return (
    entry.sourceType === 'STOCK_BUY' ||
    entry.sourceType === 'STOCK_SELL' ||
    entry.sourceType === 'STOCK_FRACTION_CASH'
  )
}

/** e.g. "入金 +80,000.00，2026-10-26 10:00", "股息 ZEXA +45.00，2026-12-21 11:00". */
function transferSummary(entry: CashLedgerEntry): string {
  const amount = formatMoney(entry.amount, { signed: true })
  const label = withSymbol(sourceTypeLabel(entry.sourceType), entry.symbol)
  return `${label} ${amount}，${formatDateTimeNY(entry.occurredAt)}`
}

function historyLink(entry: CashLedgerEntry) {
  return entry.hasAuditLog ? (
    <HistoryLink
      objectType="CASH_TRANSFER"
      objectId={entry.sourceId}
      row={entry}
      testId="cash-ledger-history"
    />
  ) : null
}

/**
 * FEAT-046: in 全部账户 mode only 历史 on deposit / withdrawal / fee rows with audit records (Q231); 修改 /
 * 删除 (Q217) and the 在交易列表中修改 / 在股票交易中修改 links (Q232) are hidden.
 */
function actionsColumn(
  allAccounts: boolean,
  onEdit: (entry: CashLedgerEntry) => void,
  onDelete: (entry: CashLedgerEntry) => void,
): ColumnsType<CashLedgerEntry>[number] {
  return {
    title: '操作',
    key: 'actions',
    render: (_value: unknown, entry: CashLedgerEntry) =>
      allAccounts ? (
        isTransfer(entry) ? (
          historyLink(entry)
        ) : null
      ) : isTransfer(entry) ? (
        <Space size={4} style={{ whiteSpace: 'nowrap' }}>
          <Button
            size="small"
            type="link"
            onClick={() => {
              onEdit(entry)
            }}
            data-testid="cash-ledger-edit"
          >
            修改
          </Button>
          <Button
            size="small"
            type="link"
            danger
            onClick={() => {
              onDelete(entry)
            }}
            data-testid="cash-ledger-delete"
          >
            删除
          </Button>
          {historyLink(entry)}
        </Space>
      ) : isStockEntry(entry) ? (
        <Link to="/stocks" data-testid="cash-ledger-stocks-link">
          在股票交易中修改
        </Link>
      ) : (
        <Link to="/trades" data-testid="cash-ledger-trades-link">
          在交易列表中修改
        </Link>
      ),
  }
}

interface CashLedgerTableProps {
  /** 1-based page number (controlled by the parent so a new entry can jump back to page 1). */
  page: number
  onPageChange: (page: number) => void
  pageSize?: number
}

/**
 * Paginated cash ledger (`GET /api/cash/ledger`), newest first. Deposit / withdrawal / fee rows have
 * 修改 / 删除 / 历史 (FEAT-005). FEAT-046: in 全部账户 mode the merged ledger of all accounts with a
 * 账户 column and 账户余额 (Q228); read-only.
 */
export function CashLedgerTable({
  page,
  onPageChange,
  pageSize = CASH_LEDGER_PAGE_SIZE,
}: CashLedgerTableProps) {
  const { data, error, isPending, isFetching, refetch } = useAccountQuery({
    // FEAT-033: per-account key; runs only once the current account is known.
    queryKey: cashQueryKeys.ledger(page, pageSize),
    queryFn: ({ signal }) => getCashLedger(page, pageSize, signal),
    keepPrevious: true,
  })
  const allAccounts = useIsAllAccounts()
  const [editing, setEditing] = useState<CashLedgerEntry | null>(null)
  const [deleting, setDeleting] = useState<CashLedgerEntry | null>(null)

  return (
    <Card title="现金流水" data-testid="cash-ledger">
      {error && !isFetching ? (
        <QueryError
          title="无法加载现金流水"
          error={error}
          retrying={isFetching}
          onRetry={() => void refetch()}
          testIdPrefix="cash-ledger"
        />
      ) : (
        <>
          {/* 全部账户 has no 修改 button. */}
          {!allAccounts && (
            <Typography.Paragraph
              type="secondary"
              style={{ fontSize: 12, marginBottom: 8 }}
              data-testid="cash-ledger-fee-hint"
            >
              {LEDGER_FEE_HINT}
            </Typography.Paragraph>
          )}
          <Table<CashLedgerEntry>
            rowKey="id"
            size="small"
            columns={[
              ...buildColumns(allAccounts),
              actionsColumn(allAccounts, setEditing, setDeleting),
            ]}
            dataSource={data?.items ?? []}
            loading={isPending || isFetching}
            pagination={false}
            onRow={(entry) =>
              ({
                'data-testid': 'cash-ledger-row',
                'data-account-id': entry.accountId,
              }) as HTMLAttributes<HTMLElement>
            }
            locale={{
              emptyText: isPending ? ' ' : <span data-testid="cash-ledger-empty">暂无流水</span>,
            }}
            scroll={{ x: 'max-content' }}
          />
          {data && data.totalItems > 0 && (
            <div
              data-testid="cash-ledger-pagination"
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                alignItems: 'center',
                gap: 16,
                marginTop: 16,
              }}
            >
              <Typography.Text type="secondary" data-testid="cash-ledger-total">
                共 {data.totalItems} 条
              </Typography.Text>
              <Pagination
                current={page}
                pageSize={pageSize}
                total={data.totalItems}
                showSizeChanger={false}
                onChange={onPageChange}
              />
            </div>
          )}
        </>
      )}
      {editing !== null && (
        <EditTransferModal
          key={editing.id}
          entry={editing}
          onDone={() => {
            setEditing(null)
          }}
        />
      )}
      {deleting !== null && (
        <DeleteConfirmModal
          key={deleting.id}
          title={`删除${sourceTypeLabel(deleting.sourceType)} #${String(deleting.sourceId)}`}
          summary={transferSummary(deleting)}
          onConfirm={() => deleteCashTransfer(deleting.sourceId)}
          onDone={() => {
            setDeleting(null)
          }}
          testIdPrefix="transfer-delete"
        />
      )}
    </Card>
  )
}
