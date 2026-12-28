import { Alert } from 'antd'
import type { RollActionError } from './rollLabels'

/** A rejected link / unlink / dismissal: the backend message verbatim. */
export function RollActionErrorAlert({
  error,
  testId,
}: {
  error: RollActionError | null
  testId: string
}) {
  if (error === null) return null
  return (
    <Alert
      type="error"
      showIcon
      title={
        <span data-testid={testId} data-error-code={error.code}>
          {error.message}
        </span>
      }
    />
  )
}
