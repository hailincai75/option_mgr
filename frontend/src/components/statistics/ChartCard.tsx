import { Card, Skeleton, Typography } from 'antd'
import type { ReactNode } from 'react'
import { QueryError } from '../QueryError'

export interface ChartQueryState<T> {
  data: T | undefined
  error: Error | null
  isFetching: boolean
  refetch: () => unknown
}

interface ChartCardProps<T> {
  /** Card testid; also the prefix of `-loading`, `-error`, `-retry`, `-note`. */
  testId: string
  title: string
  note: string
  /** Title of the error alert. */
  errorTitle: string
  query: ChartQueryState<T>
  children: (data: T) => ReactNode
}

/**
 * FEAT-031: one chart's card with its own loading / error + 重试 states. Charts A–E share one
 * request, so they fail and retry together; chart F has its own.
 */
export function ChartCard<T>({ testId, title, note, errorTitle, query, children }: ChartCardProps<T>) {
  const { data, error, isFetching, refetch } = query
  let content: ReactNode
  if (error && !isFetching) {
    content = (
      <QueryError
        title={errorTitle}
        error={error}
        retrying={isFetching}
        onRetry={() => void refetch()}
        testIdPrefix={testId}
      />
    )
  } else if (data === undefined) {
    content = (
      <div data-testid={`${testId}-loading`}>
        <Skeleton active paragraph={{ rows: 4 }} />
      </div>
    )
  } else {
    content = children(data)
  }
  return (
    <Card title={title} size="small" data-testid={testId}>
      <Typography.Paragraph
        type="secondary"
        style={{ fontSize: 12, marginBottom: 12 }}
        data-testid={`${testId}-note`}
      >
        {note}
      </Typography.Paragraph>
      {content}
    </Card>
  )
}

/** Empty state of a chart ("所选范围内没有记录" / "当前没有期权持仓"). */
export function ChartEmpty({ testId, text }: { testId: string; text: string }) {
  return (
    <Typography.Text type="secondary" data-testid={testId}>
      {text}
    </Typography.Text>
  )
}
