import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, App, Button, Form, Input, Modal, Space, Typography } from 'antd'
import { useState } from 'react'
import { updateStockSplitNote } from '../../api/stockSplits'
import type { StockTrade } from '../../api/types'
import {
  applySubmitError,
  refreshAfterChange,
  toRule,
  type SubmitError,
} from '../trade/tradeFormSupport'
import { SPLIT_NOTE_MAX_LENGTH, validateSplitNote } from './splitValidation'
import { splitTradeSummary } from './stockLabels'

interface NoteValues {
  note: string
}

const FIELD_NAMES: readonly (keyof NoteValues)[] = ['note']

/** Shown in the dialog (rule 11). */
export const SPLIT_NOTE_ONLY_HINT = '拆股 / 合股只能修改备注，其它录错请删除后重新录入'

/** FEAT-028 修改拆股 / 合股备注: `PUT /api/stock-splits/{id}` with the note only. */
export function EditSplitNoteModal({ trade, onDone }: { trade: StockTrade; onDone: () => void }) {
  const [form] = Form.useForm<NoteValues>()
  const queryClient = useQueryClient()
  const { message } = App.useApp()
  const [submitError, setSubmitError] = useState<SubmitError | null>(null)

  const mutation = useMutation({
    mutationFn: (values: NoteValues) =>
      updateStockSplitNote(trade.id, { note: values.note.trim() === '' ? null : values.note }),
    onSuccess: async () => {
      void message.success('已修改备注')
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

  return (
    <Modal
      open
      title={`修改拆股 / 合股备注 #${String(trade.id)}`}
      onCancel={onDone}
      footer={null}
      mask={{ closable: false }}
      data-testid="split-note-modal"
    >
      <Form<NoteValues>
        form={form}
        layout="vertical"
        initialValues={{ note: trade.note ?? '' }}
        onFinish={(values) => {
          setSubmitError(null)
          mutation.mutate(values)
        }}
        data-testid="split-note-form"
      >
        <Typography.Paragraph strong data-testid="split-note-summary">
          {splitTradeSummary(trade)}
        </Typography.Paragraph>
        <Typography.Paragraph type="secondary" data-testid="split-note-hint">
          {SPLIT_NOTE_ONLY_HINT}
        </Typography.Paragraph>
        <Form.Item label="备注" name="note" rules={[toRule(validateSplitNote)]}>
          <Input.TextArea
            rows={2}
            showCount={{
              formatter: ({ count }) => `${String(count)} / ${String(SPLIT_NOTE_MAX_LENGTH)}`,
            }}
            data-testid="split-note-input"
          />
        </Form.Item>
        {submitError !== null && (
          <Form.Item>
            <Alert
              type="error"
              showIcon
              title={
                <span data-testid="split-note-error" data-error-code={submitError.code}>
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
            data-testid="split-note-submit"
          >
            保存修改
          </Button>
          <Button onClick={onDone} data-testid="split-note-cancel">
            取消
          </Button>
        </Space>
      </Form>
    </Modal>
  )
}
