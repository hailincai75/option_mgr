import { QueryClient } from '@tanstack/react-query'
import { refreshAfterChange } from './tradeFormSupport'

describe('refreshAfterChange', () => {
  it('invalidates cash, trades, positions, audit log and closed trades and stocks and unrealized totals, the Greeks summary and the 按标的 summaries and the 统计 charts and the 账户表现 and the 展期链 and the 到期提醒 (FEAT-005, FEAT-006, FEAT-011, FEAT-017, FEAT-019, FEAT-023, FEAT-031, FEAT-064, FEAT-024, FEAT-065)', async () => {
    const queryClient = new QueryClient()
    const spy = vi.spyOn(queryClient, 'invalidateQueries')
    await refreshAfterChange(queryClient)
    expect(spy.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      ['cash'],
      ['option-trades'],
      ['option-positions'],
      ['unrealized-summary'],
      ['underlying-summary'],
      ['greeks-summary'],
      ['audit-log'],
      ['closed-trades'],
      ['dashboard'],
      ['pnl-summary'],
      ['stock-trades'],
      ['stock-positions'],
      ['adhoc-closure-alerts'],
      ['statistics'],
      ['account-value-history'],
      ['option-rolls'],
      ['expiration-alerts'],
    ])
  })
})
