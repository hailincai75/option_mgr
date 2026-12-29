import { ApiError } from '../../api/client'
import type { RangeField, RangeFieldErrors } from './analysisSearch'

function isRangeField(field: string): field is RangeField {
  return field === 'range' || field === 'startDate' || field === 'endDate'
}

/** `VALIDATION_ERROR` / `BAD_REQUEST` details of a request with a time range, by field. */
export function rangeFieldErrors(error: Error | null): RangeFieldErrors {
  const errors: RangeFieldErrors = {}
  if (!(error instanceof ApiError)) return errors
  if (error.code !== 'VALIDATION_ERROR' && error.code !== 'BAD_REQUEST') return errors
  for (const detail of error.details) {
    if (isRangeField(detail.field) && errors[detail.field] === undefined) {
      errors[detail.field] = detail.message
    }
  }
  return errors
}
