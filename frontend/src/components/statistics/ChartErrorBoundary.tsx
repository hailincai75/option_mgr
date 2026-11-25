import { Alert, Button } from 'antd'
import { Component, type ErrorInfo, type ReactNode } from 'react'

interface ChartErrorBoundaryProps {
  /** `${testId}-render-error` / `${testId}-render-retry`. */
  testId: string
  children: ReactNode
}

interface ChartErrorBoundaryState {
  error: Error | null
}

/**
 * FEAT-031: one per chart, so a rendering failure (e.g. inside the chart library) only replaces
 * that chart; the other charts and this chart's data table keep showing. 重试 renders it again.
 */
export class ChartErrorBoundary extends Component<ChartErrorBoundaryProps, ChartErrorBoundaryState> {
  override state: ChartErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ChartErrorBoundaryState {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Chart rendering failed', error, info.componentStack)
  }

  override render(): ReactNode {
    const { error } = this.state
    if (error === null) return this.props.children
    return (
      <Alert
        type="error"
        showIcon
        title="图表显示出错"
        description={<span data-testid={`${this.props.testId}-render-error`}>{error.message}</span>}
        action={
          <Button
            data-testid={`${this.props.testId}-render-retry`}
            onClick={() => {
              this.setState({ error: null })
            }}
          >
            重试
          </Button>
        }
      />
    )
  }
}
