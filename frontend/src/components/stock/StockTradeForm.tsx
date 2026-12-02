import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Form, Input, Radio, Space, Typography } from 'antd'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { createStockTrade, stockTradeQueryKeys } from '../../api/stockTrades'
import type {
  CreateStockTradeRequest,
  SelectedStockLot,
  StockLotMode,
  StockTrade,
  StockTradeType,
} from '../../api/types'
import { formatInteger, nowLocalDateTimeNY } from '../../utils/format'
import {
  NOTE_MAX_LENGTH,
  validateNote,
  validateSymbol,
  validateTradedAt,
} from '../trade/openTradeValidation'
import {
  applySubmitError,
  refreshAfterChange,
  toRule,
  type SubmitError,
} from '../trade/tradeFormSupport'
import { stockAmountLabel, TRANSFER_IN_DATE_HINT, TRANSFER_IN_HINT } from './stockLabels'
import { StockLotPicker } from './StockLotPicker'
import { useNewOutflowLotChoices } from './useStockLotSelection'
import {
  completeLocalDateTime,
  hasInvalidLotInput,
  lotSharesTotal,
  selectedLotsFrom,
  type LotShareInputs,
} from './stockLots'
import { StockTradeConfirmation } from './StockTradeConfirmation'
import {
  normalizeStockAmount,
  todayNY,
  validateShares,
  validateStockAmount,
  validateTradeDate,
} from './stockValidation'

export interface StockTradeFormValues {
  type?: StockTradeType
  symbol: string
  shares: string
  amount: string
  tradedAtLocal: string
  tradeDate: string
  note: string
}

const FIELD_NAMES: readonly (keyof StockTradeFormValues)[] = [
  'type',
  'symbol',
  'shares',
  'amount',
  'tradedAtLocal',
  'tradeDate',
  'note',
]

const TYPE_OPTIONS: { value: StockTradeType; label: string }[] = [
  { value: 'BUY', label: '买入' },
  { value: 'SELL', label: '卖出' },
  { value: 'TRANSFER_IN', label: '转入（期初持仓）' },
]

function blankValues(prefill: { type?: StockTradeType; symbol?: string } = {}): StockTradeFormValues {
  return {
    type: prefill.type,
    symbol: prefill.symbol ?? '',
    shares: '',
    amount: '',
    tradedAtLocal: nowLocalDateTimeNY(),
    tradeDate: todayNY(),
    note: '',
  }
}

/**
 * `selectedLots` null = FIFO (shares sent as typed); otherwise FEAT-054 指定批次: the lots are sent
 * and shares left out (the backend takes their sum).
 */
function toRequest(
  values: StockTradeFormValues,
  selectedLots: SelectedStockLot[] | null,
): CreateStockTradeRequest | null {
  const { type } = values
  if (type === undefined) return null
  return {
    type,
    // Sent as typed; the backend trims and upper-cases it.
    symbol: values.symbol,
    // Already validated as an integer within range, so Number() is exact.
    ...(selectedLots === null ? { shares: Number(values.shares.trim()) } : { selectedLots }),
    amount: normalizeStockAmount(values.amount),
    ...(type === 'TRANSFER_IN'
      ? { tradeDate: values.tradeDate }
      : { tradedAtLocal: values.tradedAtLocal }),
    note: values.note.trim() === '' ? null : values.note,
  }
}

interface StockTradeFormProps {
  /** Prefill from the positions page "卖出" button (type SELL + symbol). */
  initialType?: StockTradeType
  initialSymbol?: string
}

/**
 * 录入股票交易 (FEAT-011): 买入 / 卖出 / 转入. Only format checks run here; shares held, cash and
 * FIFO are the backend's. FEAT-054: a 卖出 with symbol and time shows "扣除批次" (backend lot
 * choices at that time); in 指定批次 mode the shares input becomes the read-only "合计 N 股" of the
 * per-lot inputs and the lots are sent instead of shares. On success the backend result is shown and the form is cleared; on
 * failure field errors go under their fields and other errors (422) are shown verbatim, input kept.
 */
export function StockTradeForm({ initialType, initialSymbol }: StockTradeFormProps) {
  const [form] = Form.useForm<StockTradeFormValues>()
  const queryClient = useQueryClient()
  const [submitError, setSubmitError] = useState<SubmitError | null>(null)
  const [saved, setSaved] = useState<StockTrade | null>(null)
  const type = Form.useWatch('type', form)
  const isTransfer = type === 'TRANSFER_IN'

  // FEAT-054: lot choices once a sale has a valid symbol and a complete trade time.
  const watchedSymbol: unknown = Form.useWatch('symbol', form)
  const watchedTime: unknown = Form.useWatch('tradedAtLocal', form)
  const lotSymbol =
    type === 'SELL' && typeof watchedSymbol === 'string' && validateSymbol(watchedSymbol) === null
      ? watchedSymbol.trim().toUpperCase()
      : null
  const lotTime = type === 'SELL' ? completeLocalDateTime(watchedTime) : null
  const showLots = lotSymbol !== null && lotTime !== null
  const choicesQuery = useNewOutflowLotChoices(lotSymbol, lotTime)
  const [pickedMode, setPickedMode] = useState<StockLotMode>('FIFO')
  const [lotInputs, setLotInputs] = useState<LotShareInputs>({})
  const lotMode: StockLotMode = showLots ? pickedMode : 'FIFO'
  const specified = lotMode === 'SPECIFIED'
  const choices = choicesQuery.data?.lots
  const selectedLots = selectedLotsFrom(choices ?? [], lotInputs)
  const selectedTotal = lotSharesTotal(selectedLots)
  const lotsBlocked =
    specified &&
    (choices === undefined || selectedTotal === 0 || hasInvalidLotInput(choices, lotInputs))

  const resetLots = () => {
    setPickedMode('FIFO')
    setLotInputs({})
  }

  const mutation = useMutation({
    mutationFn: (values: StockTradeFormValues) => {
      const request = toRequest(values, specified ? selectedLots : null)
      return request === null
        ? Promise.reject(new Error('请选择类型'))
        : createStockTrade(request)
    },
    onSuccess: async (trade) => {
      setSaved(trade)
      form.resetFields()
      form.setFieldsValue(blankValues())
      resetLots()
      await refreshAfterChange(queryClient)
      queryClient.setQueryData(stockTradeQueryKeys.detail(trade.id), trade)
    },
    onError: (error) => {
      setSubmitError(
        applySubmitError(FIELD_NAMES, error, (fields) => {
          form.setFields(fields)
        }),
      )
    },
  })

  const handleClear = () => {
    form.resetFields()
    form.setFieldsValue(blankValues())
    setSubmitError(null)
    resetLots()
  }

  return (
    <Card
      title="录入股票交易"
      extra={
        <Link to="/stocks" data-testid="stock-entry-list-link">
          股票交易列表
        </Link>
      }
      data-testid="stock-entry-card"
    >
      {saved !== null && (
        <StockTradeConfirmation
          trade={saved}
          onClose={() => {
            setSaved(null)
          }}
        />
      )}
      <Form<StockTradeFormValues>
        form={form}
        layout="vertical"
        initialValues={blankValues({ type: initialType, symbol: initialSymbol })}
        onFinish={(values) => {
          setSubmitError(null)
          setSaved(null)
          mutation.mutate(values)
        }}
        data-testid="stock-entry-form"
        style={{ maxWidth: 560 }}
      >
        <Form.Item
          label="类型"
          name="type"
          rules={[{ required: true, message: '请选择类型' }]}
          extra={
            isTransfer ? (
              <Typography.Text type="secondary" data-testid="stock-entry-transfer-hint">
                {TRANSFER_IN_HINT}
              </Typography.Text>
            ) : undefined
          }
        >
          <Radio.Group data-testid="stock-entry-type">
            {TYPE_OPTIONS.map((option) => (
              <Radio
                key={option.value}
                value={option.value}
                data-testid={`stock-entry-type-${option.value.toLowerCase().replace('_', '-')}`}
              >
                {option.label}
              </Radio>
            ))}
          </Radio.Group>
        </Form.Item>
        <Form.Item label="标的" name="symbol" required rules={[toRule(validateSymbol)]}>
          <Input placeholder="例如 IXQZ、BRK.B" autoComplete="off" data-testid="stock-entry-symbol" />
        </Form.Item>
        {specified ? (
          <Form.Item label="股数" extra="指定批次时股数 = 各批次扣除股数之和">
            <strong data-testid="stock-entry-shares-total">
              合计 {formatInteger(selectedTotal)} 股
            </strong>
          </Form.Item>
        ) : (
          <Form.Item label="股数" name="shares" required rules={[toRule(validateShares)]}>
            <Input
              inputMode="numeric"
              placeholder="例如 100"
              autoComplete="off"
              data-testid="stock-entry-shares"
            />
          </Form.Item>
        )}
        <Form.Item
          label={<span data-testid="stock-entry-amount-label">{stockAmountLabel(type)}</span>}
          name="amount"
          required
          rules={[toRule(validateStockAmount)]}
          extra={isTransfer ? '只填正数' : '只填正数；类型决定现金流入还是流出'}
        >
          <Input
            inputMode="decimal"
            placeholder="例如 1500.65"
            autoComplete="off"
            data-testid="stock-entry-amount"
          />
        </Form.Item>
        {isTransfer ? (
          <Form.Item
            label="日期（美东）"
            name="tradeDate"
            required
            rules={[toRule((value) => validateTradeDate(value))]}
            extra={<span data-testid="stock-entry-date-hint">{TRANSFER_IN_DATE_HINT}</span>}
          >
            <Input type="date" data-testid="stock-entry-date" />
          </Form.Item>
        ) : (
          <Form.Item
            label="成交时间（美东时间）"
            name="tradedAtLocal"
            required
            rules={[toRule((value) => validateTradedAt(value))]}
            extra="按美东时间（America/New_York）填写，默认当前美东时间"
          >
            <Input type="datetime-local" data-testid="stock-entry-time" />
          </Form.Item>
        )}
        {showLots && (
          <Form.Item>
            <StockLotPicker
              testIdPrefix="stock-entry"
              mode={lotMode}
              onModeChange={setPickedMode}
              inputs={lotInputs}
              onInputChange={(tradeId, value) => {
                setLotInputs((current) => ({ ...current, [tradeId]: value }))
              }}
              lots={choices}
              loading={choicesQuery.isFetching}
              error={choicesQuery.error}
              onRetry={() => {
                void choicesQuery.refetch()
              }}
            />
          </Form.Item>
        )}
        <Form.Item label="备注" name="note" rules={[toRule(validateNote)]}>
          <Input.TextArea
            rows={2}
            showCount={{
              formatter: ({ count }) => `${String(count)} / ${String(NOTE_MAX_LENGTH)}`,
            }}
            data-testid="stock-entry-note"
          />
        </Form.Item>
        {submitError !== null && (
          <Form.Item>
            <Alert
              type="error"
              showIcon
              title={
                <span data-testid="stock-entry-error" data-error-code={submitError.code}>
                  {submitError.message}
                </span>
              }
            />
          </Form.Item>
        )}
        <Form.Item style={{ marginBottom: 0 }}>
          <Space>
            <Button
              type="primary"
              htmlType="submit"
              loading={mutation.isPending}
              disabled={lotsBlocked}
              data-testid="stock-entry-submit"
            >
              保存
            </Button>
            <Button onClick={handleClear} data-testid="stock-entry-clear">
              清空
            </Button>
          </Space>
        </Form.Item>
      </Form>
    </Card>
  )
}
