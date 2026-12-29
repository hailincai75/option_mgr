import type { ReactNode } from 'react'
import { formatMoney } from '../../utils/format'

/** Plain (unsigned) money, e.g. premium received / paid and frozen cash. */
export function PlainMoney({ value, testId }: { value: string; testId: string }) {
  return (
    <span data-testid={testId} style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
      {formatMoney(value)}
    </span>
  )
}

export function Cell({ testId, children }: { testId: string; children: ReactNode }) {
  return <span data-testid={testId}>{children}</span>
}
