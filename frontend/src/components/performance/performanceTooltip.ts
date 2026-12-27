import type { AccountValuePoint } from '../../api/types'
import { formatMoney } from '../../utils/format'
import { POINT_STATUS_LABELS, reasonText } from './performanceLabels'

/** More reasons than this are left to the list under the charts. */
const MAX_REASONS = 5

/**
 * Hover content of one day, for both charts (the chart library takes a DOM element). Built with
 * `textContent` only: account names are user input.
 */
export function buildPerformanceTooltip(point: AccountValuePoint, showAccount: boolean): HTMLElement {
  const root = document.createElement('div')
  root.dataset.testid = 'perf-tooltip'
  root.style.maxWidth = '320px'
  root.style.whiteSpace = 'normal'

  const add = (parent: HTMLElement, tag: 'div' | 'span', text = '', testId?: string) => {
    const element = document.createElement(tag)
    element.textContent = text
    if (testId !== undefined) element.dataset.testid = testId
    parent.append(element)
    return element
  }

  const suffix = point.status === 'OK' ? '' : `（${POINT_STATUS_LABELS[point.status]}）`
  add(root, 'div', `${point.date}${suffix}`, 'perf-tooltip-title').style.fontWeight = '600'

  const line = (label: string, value: string, testId: string) => {
    const row = add(root, 'div')
    row.style.display = 'flex'
    row.style.justifyContent = 'space-between'
    row.style.gap = '24px'
    row.style.marginTop = '4px'
    add(row, 'span', label)
    add(row, 'span', value, testId).style.fontVariantNumeric = 'tabular-nums'
  }
  line('总值', formatMoney(point.totalValue), 'perf-tooltip-total')
  line('现金', formatMoney(point.cash), 'perf-tooltip-cash')
  line('股票', formatMoney(point.stockMarketValue), 'perf-tooltip-stock')
  line('期权', formatMoney(point.optionMarketValue), 'perf-tooltip-option')
  line('净投入', formatMoney(point.netInvested), 'perf-tooltip-net-invested')
  line('累计盈亏', formatMoney(point.cumulativePnl, { signed: true }), 'perf-tooltip-pnl')

  const reasons = point.reasons.slice(0, MAX_REASONS).map((reason) => reasonText(reason, showAccount))
  const hidden = point.reasons.length - reasons.length
  if (hidden > 0) reasons.push(`另有 ${String(hidden)} 项，见图下列表`)
  for (const text of reasons) {
    add(root, 'div', text, 'perf-tooltip-reason').style.marginTop = '4px'
  }
  return root
}
