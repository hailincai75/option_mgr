import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, App, Button, Form, Input, Modal, Space, Typography } from 'antd'
import { useState } from 'react'
import { createFractionCash, updateFractionCash } from '../../api/stockSplits'
import type { FractionCashRequest, StockPendingFraction, StockTrade } from '../../api/types'
import { formatFractionalShares, formatMoney } from '../../utils/format'
import {
  applySubmitError,
  refreshAfterChange,
  toRule,
  type SubmitError,
} from '../trade/tradeFormSupport'
import {
  normalizeFractionAmount,
  SPLIT_NOTE_MAX_LENGTH,
  validateFractionAmount,
  validateReceivedDate,
  validateSplitNote,
} from './splitValidation'
import { stockTimeText, stockTypeLabel } from './stockLabels'
import { todayNY } from './stockValidation'

interface FractionCashValues {
  amount: string
  receivedDate: string
  note: string
}

const FIELD_NAMES: readonly (keyof FractionCashValues)[] = ['amount', 'receivedDate', 'note']

/** 零股入账 of a pending fraction (持仓页), or 修改 of an existing 零股现金 record (股票交易列表). */
export type FractionCashTarget =
  | { mode: 'create'; symbol: string; fraction: StockPendingFraction }
  | { mode: 'edit'; trade: StockTrade }

function splitIdOf(target: FractionCashTarget): number {
  return target.mode === 'create' ? target.fraction.splitTradeId : (target.trade.splitTradeId ?? 0)
}

/** The line describing what is being settled (backend values only). */
function targetText(target: FractionCashTarget): string {
  if (target.mode === 'edit') {
    const { trade } = target
    return `${trade.symbol} 零股 ${formatFractionalShares(trade.fractionalShares)} 股，成本 ${formatMoney(trade.soldCost)}（拆股 / 合股 #${String(trade.splitTradeId ?? '')}）`
  }
  const { symbol, fraction } = target
  return `${symbol} 零股 ${formatFractionalShares(fraction.fractionalShares)} 股，成本 ${formatMoney(fraction.cost)}（${fraction.ratioLabel}，生效日 ${fraction.effectiveDate}，来自${stockTypeLabel(fraction.sourceLot.type)} #${String(fraction.sourceLot.tradeId)} ${stockTimeText(fraction.sourceLot)}）`
}

interface FractionCashModalProps {
  target: FractionCashTarget
  onDone: () => void
}

/**
 * FEAT-028 零股入账 / 修改零股入账 (rule 6): 到账金额 (≥ 0.00), 到账日期 (default today; not before
 * the effective date, not after today), 备注. `POST` / `PUT /api/stock-splits/{id}/fraction-cash`;
 * the result (realized P&L, cash) shows up through the refreshed queries.
 */
export function FractionCashModal({ target, onDone }: FractionCashModalProps) {
  const [form] = Form.useForm<FractionCashValues>()
  const queryClient = useQueryClient()
  const { message } = App.useApp()
  const [submitError, setSubmitError] = useState<SubmitError | null>(null)
  const editing = target.mode === 'edit'
  const effectiveDate = target.mode === 'create' ? target.fraction.effectiveDate : null
  const today = todayNY()

  const mutation = useMutation({
    mutationFn: (values: FractionCashValues) => {
      const request: FractionCashRequest = {
        amount: normalizeFractionAmount(values.amount),
        receivedDate: values.receivedDate,
        note: values.note.trim() === '' ? null : values.note,
      }
      const id = splitIdOf(target)
      return editing ? updateFractionCash(id, request) : createFractionCash(id, request)
    },
    onSuccess: async () => {
      void message.success(editing ? '已修改零股入账' : '零股已入账')
      await refreshAfterChange(queryClient)
      onDone()
    },
    onError: (error) => {
      setSubmitError(
        applySubmitError(FIELD_NAMES, error, (fields) => {
          form.setFields(fields)
        }),
      )
    },
  })

  const initialValues: FractionCashValues =
    target.mode === 'edit'
      ? {
          amount: target.trade.amount ?? '',
          receivedDate: target.trade.tradeDate ?? target.trade.tradedAtLocal.slice(0, 10),
          note: target.trade.note ?? '',
        }
      : { amount: '', receivedDate: today, note: '' }

  return (
    <Modal
      open
      title={editing ? `修改零股入账 #${String(target.trade.id)}` : '零股入账'}
      onCancel={onDone}
      footer={null}
      mask={{ closable: false }}
      data-testid="fraction-cash-modal"
    >
      <Form<FractionCashValues>
        form={form}
        layout="vertical"
        initialValues={initialValues}
        onFinish={(values) => {
          setSubmitError(null)
          mutation.mutate(values)
        }}
        data-testid="fraction-cash-form"
      >
        <Typography.Paragraph data-testid="fraction-cash-target">
          {targetText(target)}
        </Typography.Paragraph>
        <Form.Item
          label="到账金额（USD）"
          name="amount"
          required
          rules={[toRule(validateFractionAmount)]}
        >
          <Input inputMode="decimal" autoComplete="off" data-testid="fraction-cash-amount" />
        </Form.Item>
        <Form.Item
          label="到账日期（美东）"
          name="receivedDate"
          required
          rules={[toRule((value) => validateReceivedDate(value, effectiveDate))]}
          extra="记在到账日 16:00（美东）"
        >
          <Input
            type="date"
            min={effectiveDate ?? undefined}
            max={today}
            data-testid="fraction-cash-date"
          />
        </Form.Item>
        <Form.Item label="备注" name="note" rules={[toRule(validateSplitNote)]}>
          <Input.TextArea
            rows={2}
            showCount={{
              formatter: ({ count }) => `${String(count)} / ${String(SPLIT_NOTE_MAX_LENGTH)}`,
            }}
            data-testid="fraction-cash-note"
          />
        </Form.Item>
        {submitError !== null && (
          <Form.Item>
            <Alert
              type="error"
              showIcon
              title={
                <span data-testid="fraction-cash-error" data-error-code={submitError.code}>
                  {submitError.message}
                </span>
              }
            />
          </Form.Item>
        )}
        <Space>
          <Button
            type="primary"
            htmlType="submit"
            loading={mutation.isPending}
            data-testid="fraction-cash-submit"
          >
            {editing ? '保存修改' : '入账'}
          </Button>
          <Button onClick={onDone} data-testid="fraction-cash-cancel">
            取消
          </Button>
        </Space>
      </Form>
    </Modal>
  )
}
