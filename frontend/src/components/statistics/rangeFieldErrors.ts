import { ApiError } from '../../api/client'
import { isStatisticsField, type StatisticsFieldErrors } from './statisticsSearch'

/** `VALIDATION_ERROR` / `BAD_REQUEST` details of a ranged request (统计, 账户表现), by field. */
export function rangeFieldErrors(error: Error | null): StatisticsFieldErrors {
  const errors: StatisticsFieldErrors = {}
  if (!(error instanceof ApiError)) return errors
  if (error.code !== 'VALIDATION_ERROR' && error.code !== 'BAD_REQUEST') return errors
  for (const detail of error.details) {
    if (isStatisticsField(detail.field) && errors[detail.field] === undefined) {
      errors[detail.field] = detail.message
    }
  }
  return errors
}
