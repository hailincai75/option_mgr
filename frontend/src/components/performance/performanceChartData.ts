import type { AccountValuePoint } from '../../api/types'
import { plotNumber } from '../statistics/statisticsLabels'

/** One day of the charts. Numbers are only for drawing; every text shows the backend string. */
export interface PerformanceDatum {
  date: string
  /** Null on a gap: the line breaks there. */
  total: number | null
  pnl: number | null
  netInvested: number
  zero: number
  estimated: boolean
}

export function toPerformanceData(points: AccountValuePoint[]): PerformanceDatum[] {
  return points.map((point) => ({
    date: point.date,
    total: point.totalValue === null ? null : plotNumber(point.totalValue),
    pnl: point.cumulativePnl === null ? null : plotNumber(point.cumulativePnl),
    netInvested: plotNumber(point.netInvested),
    zero: 0,
    estimated: point.status === 'ESTIMATED',
  }))
}

/** Up to this many days every day gets a marker. */
const ALL_MARKERS_LIMIT = 45

/**
 * Days drawn with a marker: all of them in short ranges; in long ones only estimated days
 * (hollow) and days with a gap on both sides, which no line segment would show.
 */
export function markerData(data: PerformanceDatum[]): PerformanceDatum[] {
  const hasValue = (index: number) => data[index] !== undefined && data[index].total !== null
  return data.filter(
    (datum, index) =>
      datum.total !== null &&
      (data.length <= ALL_MARKERS_LIMIT ||
        datum.estimated ||
        (!hasValue(index - 1) && !hasValue(index + 1))),
  )
}
