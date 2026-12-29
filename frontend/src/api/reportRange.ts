import type { ReportRangeParams } from './types'

/** Query string of a range (FEAT-069); dates are sent only with `CUSTOM` (else 400). */
export function reportRangeQuery({ range, startDate, endDate }: ReportRangeParams): string {
  const query = new URLSearchParams({ range })
  if (range === 'CUSTOM') {
    if (startDate) query.set('startDate', startDate)
    if (endDate) query.set('endDate', endDate)
  }
  return query.toString()
}
