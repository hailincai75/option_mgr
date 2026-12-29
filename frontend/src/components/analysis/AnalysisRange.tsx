import { Button, Form, Input, Radio, Space } from 'antd'
import { useState } from 'react'
import type { ReportPeriod, ReportRange } from '../../api/types'
import { RANGE_LABELS } from './analysisLabels'
import {
  REPORT_RANGES,
  type CustomDates,
  type RangeFieldErrors,
  type RangeSearch,
} from './analysisSearch'

function FieldError({ testId, text }: { testId: string; text: string }) {
  return <span data-testid={testId}>{text}</span>
}

interface CustomRangeFormProps {
  initialValues: CustomDates
  errors: RangeFieldErrors
  onApply: (dates: CustomDates) => void
}

/** 自定义: two New York dates (inclusive), at least one; nothing changes before 查询. */
function CustomRangeForm({ initialValues, errors, onApply }: CustomRangeFormProps) {
  const itemProps = (field: keyof CustomDates, testId: string) => {
    const error = errors[field]
    return error === undefined
      ? { name: field }
      : { name: field, validateStatus: 'error' as const, help: <FieldError testId={testId} text={error} /> }
  }
  return (
    <Form<CustomDates>
      layout="inline"
      initialValues={initialValues}
      onFinish={({ startDate, endDate }) => {
        onApply({ startDate, endDate })
      }}
      data-testid="perf-custom-form"
      style={{ rowGap: 8 }}
    >
      <Form.Item label="开始日期（美东）" {...itemProps('startDate', 'perf-start-date-error')}>
        <Input type="date" data-testid="perf-start-date" />
      </Form.Item>
      <Form.Item label="结束日期（美东）" {...itemProps('endDate', 'perf-end-date-error')}>
        <Input type="date" data-testid="perf-end-date" />
      </Form.Item>
      <Form.Item>
        <Button type="primary" htmlType="submit" data-testid="perf-custom-submit">
          查询
        </Button>
      </Form.Item>
    </Form>
  )
}

interface AnalysisRangeProps {
  /** The range in the URL. */
  search: RangeSearch
  errors: RangeFieldErrors
  /** Its dates, once known: the start values of 自定义. */
  period: ReportPeriod | undefined
  /** Also called with the range that is already in the URL. */
  onChange: (range: ReportRange, dates?: CustomDates) => void
}

/** FEAT-069: the time range shared by the three tabs. */
export function AnalysisRange({ search, errors, period, onChange }: AnalysisRangeProps) {
  const current = JSON.stringify(search)
  // 自定义 picked but not applied yet: the figures stay on the URL's range. Tied to that range, so
  // the browser's back button also closes it.
  const [picked, setPicked] = useState<{ on: string; dates: CustomDates } | null>(null)
  const customDates =
    picked?.on === current
      ? picked.dates
      : search.range === 'CUSTOM'
        ? { startDate: search.startDate, endDate: search.endDate }
        : null

  const select = (range: ReportRange) => {
    if (range === 'CUSTOM') {
      setPicked({
        on: current,
        dates: { startDate: period?.startDate ?? '', endDate: period?.endDate ?? '' },
      })
      return
    }
    setPicked(null)
    onChange(range)
  }

  return (
    <Space orientation="vertical" size={8} style={{ width: '100%' }}>
      <Form layout="inline">
        <Form.Item
          label="时间范围"
          style={{ maxWidth: '100%' }}
          validateStatus={errors.range === undefined ? undefined : 'error'}
          help={
            errors.range === undefined ? undefined : (
              <FieldError testId="perf-range-error" text={errors.range} />
            )
          }
        >
          <div data-testid="perf-range">
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              style={{ display: 'flex', flexWrap: 'wrap', rowGap: 8 }}
              value={customDates !== null ? 'CUSTOM' : search.range}
              onChange={(event) => {
                select(event.target.value as ReportRange)
              }}
            >
              {REPORT_RANGES.map((range) => (
                <Radio.Button
                  key={range}
                  value={range}
                  onClick={() => {
                    // No change event for the range still shown while another one is on its way.
                    if (range !== 'CUSTOM' && range === search.range) select(range)
                  }}
                >
                  {/* testid on the visible text (antd's radio input is hidden), so E2E can click it. */}
                  <span data-testid={`perf-range-${range}`}>{RANGE_LABELS[range]}</span>
                </Radio.Button>
              ))}
            </Radio.Group>
          </div>
        </Form.Item>
      </Form>
      {customDates !== null && (
        <CustomRangeForm
          key={JSON.stringify(customDates)}
          initialValues={customDates}
          errors={errors}
          onApply={(dates) => {
            setPicked(null)
            onChange('CUSTOM', dates)
          }}
        />
      )}
    </Space>
  )
}
