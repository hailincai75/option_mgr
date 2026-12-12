import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, App, Button, Form, Input, Modal, Space, Typography } from 'antd'
import { useState } from 'react'
import { setDeliverableCash } from '../../api/adjustedContracts'
import type { OptionPosition } from '../../api/types'
import {
  applySubmitError,
  refreshAfterChange,
  toRule,
  type SubmitError,
} from '../trade/tradeFormSupport'
import {
  DELIVERABLE_CASH_HINT,
  deliverableCashInitial,
  toDeliverableCashRequest,
  validateDeliverableCash,
} from './deliverableCash'

interface CashValues {
  deliverableCashPerContract: string
}

const FIELD_NAMES: readonly (keyof CashValues)[] = ['deliverableCashPerContract']

interface DeliverableCashModalProps {
  /** An adjusted contract row (`adjusted`). */
  position: OptionPosition
  onDone: () => void
}

/**
 * FEAT-062 设置交割现金 (rule 4): `PUT /api/adjusted-contracts/deliverable-cash` for the row's
 * contract. 保存 with an empty input, or 清空, sets it back to 未定 (`null`). Backend rejections
 * are shown verbatim (field errors under the input).
 */
export function DeliverableCashModal({ position, onDone }: DeliverableCashModalProps) {
  const [form] = Form.useForm<CashValues>()
  const queryClient = useQueryClient()
  const { message } = App.useApp()
  const [submitError, setSubmitError] = useState<SubmitError | null>(null)

  const mutation = useMutation({
    mutationFn: (input: string) => setDeliverableCash(toDeliverableCashRequest(position, input)),
    onSuccess: async (contract) => {
      void message.success(`已保存：${contract.adjustmentLabel}`)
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

  const submit = (input: string) => {
    setSubmitError(null)
    mutation.mutate(input)
  }

  return (
    <Modal
      open
      title="设置交割现金"
      onCancel={onDone}
      footer={null}
      mask={{ closable: false }}
      data-testid="deliverable-cash-modal"
    >
      <Form<CashValues>
        form={form}
        layout="vertical"
        initialValues={{
          deliverableCashPerContract: deliverableCashInitial(position.deliverableCashPerContract),
        }}
        onFinish={(values) => {
          submit(values.deliverableCashPerContract)
        }}
        data-testid="deliverable-cash-form"
      >
        <Typography.Paragraph data-testid="deliverable-cash-contract">
          {position.contractLabel}
          {position.splitRatioLabel == null ? '' : `（${position.splitRatioLabel}）`}
        </Typography.Paragraph>
        {position.adjustmentLabel != null && (
          <Typography.Paragraph strong data-testid="deliverable-cash-current">
            {position.adjustmentLabel}
          </Typography.Paragraph>
        )}
        <Form.Item
          label="每张交割现金"
          name="deliverableCashPerContract"
          extra={DELIVERABLE_CASH_HINT}
          rules={[toRule(validateDeliverableCash)]}
        >
          <Input
            inputMode="decimal"
            autoComplete="off"
            placeholder="未定"
            style={{ width: 200 }}
            data-testid="deliverable-cash-input"
          />
        </Form.Item>
        {submitError !== null && (
          <Form.Item>
            <Alert
              type="error"
              showIcon
              title={
                <span data-testid="deliverable-cash-error" data-error-code={submitError.code}>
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
            data-testid="deliverable-cash-submit"
          >
            保存
          </Button>
          {position.deliverableCashPerContract != null && (
            <Button
              onClick={() => {
                form.setFields([{ name: 'deliverableCashPerContract', value: '', errors: [] }])
                submit('')
              }}
              disabled={mutation.isPending}
              data-testid="deliverable-cash-clear"
            >
              清空（未定）
            </Button>
          )}
          <Button onClick={onDone} data-testid="deliverable-cash-cancel">
            取消
          </Button>
        </Space>
      </Form>
    </Modal>
  )
}
