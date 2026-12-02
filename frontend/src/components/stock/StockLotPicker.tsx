import { Alert, Button, Input, Radio, Space, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import type { HTMLAttributes, ReactNode } from 'react'
import type { StockLotChoice, StockLotMode } from '../../api/types'
import { formatInteger, formatMoney } from '../../utils/format'
import { stockTimeText, stockTypeLabel } from './stockLabels'
import {
  LOT_MODE_OPTIONS,
  lotSharesTotal,
  selectedLotsFrom,
  validateLotShares,
  type LotShareInputs,
} from './stockLots'

export interface StockLotPickerProps {
  /** `stock-entry` (sell form), `stock-edit`, `assign`, `exercise`. */
  testIdPrefix: string
  mode: StockLotMode
  onModeChange: (mode: StockLotMode) => void
  inputs: LotShareInputs
  onInputChange: (tradeId: number, value: string) => void
  /** Backend choices; undefined while not loaded. */
  lots: StockLotChoice[] | undefined
  loading: boolean
  error: Error | null
  onRetry: () => void
  /** Shown instead of the list when the choices cannot be asked for yet (no symbol / time). */
  waitingText?: string | null
  /** Dialogs: contracts × multiplier from the backend's choice ("需要 300 股"); null = not shown. */
  requiredShares?: number | null
  /** Show "合计 N 股" under the list in 指定批次 mode (dialogs; the sell form shows it as 股数). */
  showTotal?: boolean
}

/**
 * FEAT-054 "扣除批次" section: `按 FIFO（默认）` / `指定批次`, and the backend's lots (Q300: 来源,
 * 时间 (transfers: date), 剩余股数, 剩余成本, 每股成本; the earliest marked "FIFO 默认"). In FIFO
 * mode the list is read-only; in 指定批次 mode each row has a 扣除股数 input (empty = not taken).
 * Every value comes from the backend; the only arithmetic is the "合计" of the typed shares.
 */
export function StockLotPicker({
  testIdPrefix,
  mode,
  onModeChange,
  inputs,
  onInputChange,
  lots,
  loading,
  error,
  onRetry,
  waitingText = null,
  requiredShares = null,
  showTotal = false,
}: StockLotPickerProps) {
  const id = (suffix: string) => `${testIdPrefix}-${suffix}`
  const specified = mode === 'SPECIFIED'
  const total = lotSharesTotal(selectedLotsFrom(lots ?? [], inputs))

  const columns: ColumnsType<StockLotChoice> = [
    {
      title: '来源',
      key: 'source',
      render: (_value: unknown, lot) => (
        <Space size={4} wrap={false}>
          <span data-testid={id('lot-source')} style={{ whiteSpace: 'nowrap' }}>
            {stockTypeLabel(lot.type)}
          </span>
          {lot.fifoDefault && (
            <Tag color="blue" data-testid={id('lot-fifo-default')} style={{ marginInlineEnd: 0 }}>
              FIFO 默认
            </Tag>
          )}
        </Space>
      ),
    },
    {
      title: '时间（美东）',
      key: 'time',
      render: (_value: unknown, lot) => (
        <span data-testid={id('lot-time')} style={{ whiteSpace: 'nowrap' }}>
          {stockTimeText(lot)}
        </span>
      ),
    },
    {
      title: '剩余股数',
      key: 'remainingShares',
      align: 'right',
      render: (_value: unknown, lot) => (
        <span data-testid={id('lot-shares')} style={{ whiteSpace: 'nowrap' }}>
          {formatInteger(lot.remainingShares)} 股
        </span>
      ),
    },
    {
      title: '剩余成本',
      key: 'remainingCost',
      align: 'right',
      render: (_value: unknown, lot) => (
        <span data-testid={id('lot-cost')} style={{ fontVariantNumeric: 'tabular-nums' }}>
          {formatMoney(lot.remainingCost)}
        </span>
      ),
    },
    {
      title: '每股成本',
      key: 'costPerShare',
      align: 'right',
      render: (_value: unknown, lot) => (
        <span
          data-testid={id('lot-cost-per-share')}
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {formatMoney(lot.costPerShare)}
        </span>
      ),
    },
    ...(specified
      ? [
          {
            title: '扣除股数',
            key: 'take',
            width: 140,
            render: (_value: unknown, lot: StockLotChoice) => {
              const text = inputs[lot.tradeId] ?? ''
              const problem = validateLotShares(text)
              return (
                <Space orientation="vertical" size={0}>
                  <Input
                    size="small"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="不扣"
                    value={text}
                    status={problem === null ? undefined : 'error'}
                    onChange={(event) => {
                      onInputChange(lot.tradeId, event.target.value)
                    }}
                    aria-label={`从 ${stockTypeLabel(lot.type)} ${stockTimeText(lot)} 扣除的股数`}
                    data-testid={id('lot-input')}
                    style={{ width: 110 }}
                  />
                  {problem !== null && (
                    <Typography.Text type="danger" style={{ fontSize: 12 }}>
                      <span data-testid={id('lot-input-error')}>{problem}</span>
                    </Typography.Text>
                  )}
                </Space>
              )
            },
          },
        ]
      : []),
  ]

  let body: ReactNode
  if (waitingText !== null) {
    body = (
      <Typography.Text type="secondary">
        <span data-testid={id('lots-waiting')}>{waitingText}</span>
      </Typography.Text>
    )
  } else if (error !== null && lots === undefined) {
    body = (
      <Alert
        type="error"
        showIcon
        title={<span data-testid={id('lots-error')}>批次加载失败：{error.message}</span>}
        action={
          <Button size="small" onClick={onRetry} data-testid={id('lots-retry')}>
            重试
          </Button>
        }
      />
    )
  } else {
    body = (
      <Table<StockLotChoice>
        rowKey="tradeId"
        size="small"
        pagination={false}
        loading={loading}
        dataSource={lots ?? []}
        columns={columns}
        scroll={{ x: 'max-content' }}
        locale={{
          emptyText: loading ? (
            <span data-testid={id('lots-loading')}>正在加载批次…</span>
          ) : (
            <span data-testid={id('lots-empty')}>该时间没有可扣的股票批次</span>
          ),
        }}
        onRow={(lot, index) =>
          ({
            'data-testid': id('lot-row'),
            'data-trade-id': lot.tradeId,
            'data-lot-index': (index ?? 0) + 1,
            'data-fifo-default': lot.fifoDefault ? 'true' : 'false',
          }) as HTMLAttributes<HTMLElement>
        }
      />
    )
  }

  return (
    <div data-testid={id('lots')} data-lot-mode={mode}>
      <div style={{ marginBottom: 8 }}>
        <strong>扣除批次</strong>
        {requiredShares !== null && (
          <span data-testid={id('lots-required')} style={{ marginInlineStart: 12 }}>
            需要 {formatInteger(requiredShares)} 股
          </span>
        )}
      </div>
      <Radio.Group
        value={mode}
        onChange={(event) => {
          onModeChange(event.target.value as StockLotMode)
        }}
        data-testid={id('lot-mode')}
        style={{ marginBottom: 8 }}
      >
        {LOT_MODE_OPTIONS.map((option) => (
          <Radio
            key={option.value}
            value={option.value}
            data-testid={id(`lot-mode-${option.value === 'FIFO' ? 'fifo' : 'specified'}`)}
          >
            {option.label}
          </Radio>
        ))}
      </Radio.Group>
      {body}
      {specified && waitingText === null && (
        <div style={{ marginTop: 8 }}>
          {showTotal && <strong data-testid={id('lots-total')}>合计 {formatInteger(total)} 股</strong>}
          {total === 0 && (
            <Typography.Text type="warning" style={{ marginInlineStart: showTotal ? 8 : 0 }}>
              <span data-testid={id('lots-none-selected')}>请至少给一个批次填写扣除股数</span>
            </Typography.Text>
          )}
        </div>
      )}
    </div>
  )
}
