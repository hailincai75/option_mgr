import { Button, Form, Input } from 'antd'
import type { CustomDateErrors } from './statisticsSearch'

export function FieldError({ testId, text }: { testId: string; text: string }) {
  return <span data-testid={testId}>{text}</span>
}

interface CustomRangeFormProps {
  /** Prefix of `-custom-form`, `-start-date`, `-end-date`, `-…-date-error`, `-custom-submit`. */
  testIdPrefix: string
  initialValues: { startDate: string; endDate: string }
  errors: CustomDateErrors
  onApply: (dates: { startDate: string; endDate: string }) => void
}

/** 自定义: two New York dates (inclusive) and 查询; the URL changes only on 查询. */
export function CustomRangeForm({ testIdPrefix, initialValues, errors, onApply }: CustomRangeFormProps) {
  const itemProps = (field: 'startDate' | 'endDate') => {
    const error = errors[field]
    return error === undefined
      ? { name: field }
      : {
          name: field,
          validateStatus: 'error' as const,
          help: (
            <FieldError
              testId={`${testIdPrefix}-${field === 'startDate' ? 'start' : 'end'}-date-error`}
              text={error}
            />
          ),
        }
  }
  return (
    <Form<{ startDate: string; endDate: string }>
      layout="inline"
      initialValues={initialValues}
      onFinish={(values) => {
        onApply({ startDate: values.startDate, endDate: values.endDate })
      }}
      data-testid={`${testIdPrefix}-custom-form`}
      style={{ rowGap: 8 }}
    >
      <Form.Item label="开始日期（美东）" {...itemProps('startDate')}>
        <Input type="date" data-testid={`${testIdPrefix}-start-date`} />
      </Form.Item>
      <Form.Item label="结束日期（美东）" {...itemProps('endDate')}>
        <Input type="date" data-testid={`${testIdPrefix}-end-date`} />
      </Form.Item>
      <Form.Item>
        <Button type="primary" htmlType="submit" data-testid={`${testIdPrefix}-custom-submit`}>
          查询
        </Button>
      </Form.Item>
    </Form>
  )
}
