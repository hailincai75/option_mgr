import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, App, Button, Form, Input, Modal, Space, Tag, Typography } from 'antd'
import { useState } from 'react'
import { ApiError } from '../../api/client'
import { createStockSplit, previewStockSplit } from '../../api/stockSplits'
import type {
  StockSplitOption,
  StockSplitOptionAdjustment,
  StockSplitPreview,
  StockSplitRequest,
} from '../../api/types'
import {
  applySubmitError,
  refreshAfterChange,
  toRule,
  type SubmitError,
} from '../trade/tradeFormSupport'
import {
  parseRatio,
  SPLIT_FRACTION_NOTE,
  SPLIT_NOTE_MAX_LENGTH,
  SPLIT_RATIO_HINT,
  splitKindText,
  validateEffectiveDate,
  validateRatio,
  validateRatioNew,
  validateSplitNote,
} from './splitValidation'
import {
  initialNewSymbols,
  SPLIT_OPTION_SYMBOL_HINT,
  splitOptionFieldErrors,
  splitOptionKey,
  toOptionAdjustments,
  validateSplitNewSymbol,
} from './splitOptions'
import { StockSplitDetail } from './StockSplitDetail'
import { todayNY } from './stockValidation'

interface SplitFormValues {
  effectiveDate: string
  ratioOld: string
  ratioNew: string
  note: string
}

const FIELD_NAMES: readonly (keyof SplitFormValues)[] = [
  'effectiveDate',
  'ratioOld',
  'ratioNew',
  'note',
]

function toRequest(
  symbol: string,
  values: SplitFormValues,
  optionAdjustments: StockSplitOptionAdjustment[],
): StockSplitRequest {
  return {
    symbol,
    effectiveDate: values.effectiveDate,
    ratioOld: parseRatio(values.ratioOld) ?? Number(values.ratioOld),
    ratioNew: parseRatio(values.ratioNew) ?? Number(values.ratioNew),
    note: values.note.trim() === '' ? null : values.note,
    optionAdjustments,
  }
}

interface SplitSubmission {
  values: SplitFormValues
  optionAdjustments: StockSplitOptionAdjustment[]
}

interface StockSplitModalProps {
  /** The stock row's symbol (read-only). */
  symbol: string
  onDone: () => void
}

/**
 * FEAT-028 记录拆股 / 合股 dialog (持仓页股票行, Q324): 标的 (read-only), 生效日 (default today, no
 * future dates), ratio 旧 : 新 with a 合股 / 拆股 tag, 备注. 试算 shows the backend's preview (H → N,
 * fractional share and its cost, every lot); any change of the inputs clears it. Backend
 * rejections are shown above the buttons (field errors under their fields), keeping the input.
 *
 * FEAT-062: the 试算 lists the affected options, each with a 新代码 input prefilled with the
 * backend's `newSymbolDefault` (kept outside the form, so editing it keeps the preview; the next
 * 试算 sends it). 保存 sends one `optionAdjustments` item per option of the last 试算; problems
 * of a new symbol (`newSymbolProblem`, 400 details) are shown under its input.
 */
export function StockSplitModal({ symbol, onDone }: StockSplitModalProps) {
  const [form] = Form.useForm<SplitFormValues>()
  const queryClient = useQueryClient()
  const { message } = App.useApp()
  const [submitError, setSubmitError] = useState<SubmitError | null>(null)
  const [preview, setPreview] = useState<StockSplitPreview | null>(null)
  // FEAT-062: the affected options of the last 试算 and the 新代码 typed for them (by contract).
  const [splitOptions, setSplitOptions] = useState<StockSplitOption[]>([])
  const [newSymbols, setNewSymbols] = useState<Record<string, string>>({})
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({})
  const ratioOld = Form.useWatch('ratioOld', form)
  const ratioNew = Form.useWatch('ratioNew', form)
  const kind = splitKindText(ratioOld, ratioNew)
  const today = todayNY()

  const showError = (error: Error, submission: SplitSubmission) => {
    const split = splitOptionFieldErrors(error, submission.optionAdjustments)
    setRowErrors(split.rowErrors)
    const formError =
      split.rest === null
        ? null
        : applySubmitError(FIELD_NAMES, split.rest, (fields) => {
            form.setFields(fields)
          })
    // Row errors show under the 新代码 inputs, which exist only while a 试算 is shown.
    const rowMessages = preview === null ? Object.values(split.rowErrors) : []
    if (rowMessages.length === 0) {
      setSubmitError(formError)
      return
    }
    setSubmitError({
      code: error instanceof ApiError ? error.code : 'UNKNOWN',
      message: [...rowMessages, ...(formError === null ? [] : [formError.message])].join('；'),
    })
  }

  const previewMutation = useMutation({
    mutationFn: (submission: SplitSubmission) =>
      previewStockSplit(toRequest(symbol, submission.values, submission.optionAdjustments)),
    onSuccess: (result) => {
      const options = result.options ?? []
      setPreview(result)
      setSplitOptions(options)
      setNewSymbols((current) => initialNewSymbols(options, current))
      setRowErrors({})
    },
    onError: showError,
  })

  const saveMutation = useMutation({
    mutationFn: (submission: SplitSubmission) =>
      createStockSplit(toRequest(symbol, submission.values, submission.optionAdjustments)),
    onSuccess: async (trade) => {
      void message.success(`已记录${trade.split?.ratioLabel ?? '拆股 / 合股'}`)
      await refreshAfterChange(queryClient)
      onDone()
    },
    onError: showError,
  })

  const run = async (mode: 'preview' | 'save') => {
    setSubmitError(null)
    let values: SplitFormValues
    try {
      values = await form.validateFields()
    } catch {
      return
    }
    if (mode === 'preview') {
      // Empty inputs are left out: the backend then uses its default.
      previewMutation.mutate({
        values,
        optionAdjustments: toOptionAdjustments(splitOptions, newSymbols, { skipEmpty: true }),
      })
      return
    }
    if (preview !== null) {
      const errors: Record<string, string> = {}
      for (const option of splitOptions) {
        const key = splitOptionKey(option)
        const error = validateSplitNewSymbol(newSymbols[key] ?? '', option, symbol)
        if (error !== null) errors[key] = error
      }
      setRowErrors(errors)
      if (Object.keys(errors).length > 0) return
    }
    saveMutation.mutate({
      values,
      optionAdjustments: toOptionAdjustments(splitOptions, newSymbols, { skipEmpty: false }),
    })
  }

  const renderNewSymbol = (option: StockSplitOption) => {
    const key = splitOptionKey(option)
    const value = newSymbols[key] ?? ''
    // The preview's problem belongs to the symbol it was computed for.
    const problem =
      option.newSymbolProblem !== null && value.trim().toUpperCase() === option.newSymbol
        ? option.newSymbolProblem
        : null
    const error = rowErrors[key] ?? null
    return (
      <Space orientation="vertical" size={2}>
        <Space size={8} wrap>
          <span>→ 新代码</span>
          <Input
            value={value}
            onChange={(event) => {
              const next = event.target.value
              setNewSymbols((current) => ({ ...current, [key]: next }))
              setRowErrors((current) =>
                Object.fromEntries(Object.entries(current).filter(([other]) => other !== key)),
              )
            }}
            autoComplete="off"
            maxLength={20}
            style={{ width: 140 }}
            status={error !== null || problem !== null ? 'error' : undefined}
            aria-label={`${option.contractLabel} 新代码`}
            data-testid="split-option-new-symbol"
          />
          <Typography.Text type="secondary">{SPLIT_OPTION_SYMBOL_HINT}</Typography.Text>
        </Space>
        {problem !== null && (
          <Typography.Text type="danger" data-testid="split-option-problem">
            {problem}
          </Typography.Text>
        )}
        {error !== null && (
          <Typography.Text type="danger" data-testid="split-option-error">
            {error}
          </Typography.Text>
        )}
      </Space>
    )
  }

  const busy = previewMutation.isPending || saveMutation.isPending

  return (
    <Modal
      open
      title={`记录拆股 / 合股：${symbol}`}
      onCancel={onDone}
      footer={null}
      mask={{ closable: false }}
      width={720}
      data-testid="split-modal"
    >
      <Form<SplitFormValues>
        form={form}
        layout="vertical"
        initialValues={{ effectiveDate: today, ratioOld: '', ratioNew: '', note: '' }}
        onValuesChange={() => {
          // The preview belongs to the inputs it was made for.
          setPreview(null)
        }}
        data-testid="split-form"
      >
        <Form.Item label="标的">
          <Typography.Text strong data-testid="split-symbol">
            {symbol}
          </Typography.Text>
        </Form.Item>
        <Form.Item
          label="生效日"
          name="effectiveDate"
          required
          rules={[toRule((value) => validateEffectiveDate(value))]}
        >
          <Input type="date" max={today} data-testid="split-effective-date" />
        </Form.Item>
        <Form.Item label="比例（旧 : 新）" required extra={SPLIT_RATIO_HINT}>
          <Space align="start" wrap>
            <Form.Item name="ratioOld" noStyle rules={[toRule(validateRatio)]}>
              <Input
                inputMode="numeric"
                autoComplete="off"
                placeholder="旧"
                style={{ width: 96 }}
                aria-label="旧"
                data-testid="split-ratio-old"
              />
            </Form.Item>
            <span style={{ lineHeight: '32px' }}>:</span>
            <Form.Item
              name="ratioNew"
              noStyle
              dependencies={['ratioOld']}
              rules={[
                ({ getFieldValue }) =>
                  toRule((value) => validateRatioNew(value, getFieldValue('ratioOld'))),
              ]}
            >
              <Input
                inputMode="numeric"
                autoComplete="off"
                placeholder="新"
                style={{ width: 96 }}
                aria-label="新"
                data-testid="split-ratio-new"
              />
            </Form.Item>
            {kind !== null && (
              <Tag
                color={kind === '合股' ? 'orange' : 'blue'}
                style={{ lineHeight: '30px' }}
                data-testid="split-kind"
              >
                {kind}
              </Tag>
            )}
          </Space>
        </Form.Item>
        {/* Field-level errors of the two ratio inputs (noStyle items show none of their own). */}
        <Form.Item noStyle shouldUpdate>
          {() => {
            const errors = [...form.getFieldError('ratioOld'), ...form.getFieldError('ratioNew')]
            const first = errors[0]
            return first === undefined ? null : (
              <Typography.Text
                type="danger"
                style={{ display: 'block', marginTop: -16, marginBottom: 16 }}
                data-testid="split-ratio-error"
              >
                {first}
              </Typography.Text>
            )
          }}
        </Form.Item>
        <Form.Item label="备注" name="note" rules={[toRule(validateSplitNote)]}>
          <Input.TextArea
            rows={2}
            showCount={{
              formatter: ({ count }) => `${String(count)} / ${String(SPLIT_NOTE_MAX_LENGTH)}`,
            }}
            data-testid="split-note"
          />
        </Form.Item>
        <Typography.Paragraph type="secondary" data-testid="split-fraction-note">
          {SPLIT_FRACTION_NOTE}
        </Typography.Paragraph>
        {preview !== null && (
          <Form.Item label="试算">
            <StockSplitDetail
              detail={preview}
              testIdPrefix="split-preview"
              renderNewSymbol={renderNewSymbol}
            />
          </Form.Item>
        )}
        {submitError !== null && (
          <Form.Item>
            <Alert
              type="error"
              showIcon
              title={
                <span data-testid="split-error" data-error-code={submitError.code}>
                  {submitError.message}
                </span>
              }
            />
          </Form.Item>
        )}
        <Space>
          <Button
            onClick={() => void run('preview')}
            loading={previewMutation.isPending}
            disabled={busy && !previewMutation.isPending}
            data-testid="split-preview-button"
          >
            试算
          </Button>
          <Button
            type="primary"
            onClick={() => void run('save')}
            loading={saveMutation.isPending}
            disabled={busy && !saveMutation.isPending}
            data-testid="split-submit"
          >
            保存
          </Button>
          <Button onClick={onDone} data-testid="split-cancel">
            取消
          </Button>
        </Space>
      </Form>
    </Modal>
  )
}
