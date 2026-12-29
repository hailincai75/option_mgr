import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type { Account, AccountValueHistoryResponse, AccountValueSummary, RangePnlBreakdown } from '../api/types'
import { App } from '../App'
import { rangePnlHelpLines } from '../components/performance/performanceLabels'
import { SUMMARY_ALL } from '../test/pnlFixtures'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import userEvent from '../test/userEvent'
import { PnlAnalysisPage } from './PnlAnalysisPage'

// The chart library draws on canvas, which jsdom lacks.
vi.mock('@ant-design/plots', () => import('../test/plotsMock'))

// FEAT-066 scenario W (fictional tickers and accounts), contract examples.
const AC1: RangePnlBreakdown = {
  from: { date: '2026-12-14', status: 'OK', totalValue: '30048.70', netInvested: '30000.00', cumulativePnl: '48.70' },
  to: { date: '2026-12-15', status: 'OK', totalValue: '27928.05', netInvested: '28000.00', cumulativePnl: '-71.95' },
  change: { totalValue: '-2120.65', netInvested: '-2000.00', cumulativePnl: '-120.65' },
  stock: { realizedPnl: '0.00', unrealizedPnlChange: '-150.00', unrealizedPnlFrom: '50.00', unrealizedPnlTo: '-100.00', pnl: '-150.00' },
  option: { realizedPnl: '68.70', unrealizedPnlChange: '-39.35', unrealizedPnlFrom: '-1.30', unrealizedPnlTo: '-40.65', pnl: '29.35' },
  total: { realizedPnl: '68.70', unrealizedPnlChange: '-189.35', unrealizedPnlFrom: '48.70', unrealizedPnlTo: '-140.65', pnl: '-120.65' },
  accountFees: null,
  pendingFraction: null,
  unclassified: null,
}
const AC2: RangePnlBreakdown = {
  from: { date: '2026-12-16', status: 'OK', totalValue: '28078.05', netInvested: '28000.00', cumulativePnl: '78.05' },
  to: { date: '2026-12-18', status: 'OK', totalValue: '28088.05', netInvested: '28000.00', cumulativePnl: '88.05' },
  change: { totalValue: '10.00', netInvested: '0.00', cumulativePnl: '10.00' },
  stock: { realizedPnl: '0.00', unrealizedPnlChange: '-200.00', unrealizedPnlFrom: '100.00', unrealizedPnlTo: '-100.00', pnl: '-200.00' },
  option: { realizedPnl: '119.35', unrealizedPnlChange: '90.65', unrealizedPnlFrom: '-90.65', unrealizedPnlTo: '0.00', pnl: '210.00' },
  total: { realizedPnl: '119.35', unrealizedPnlChange: '-109.35', unrealizedPnlFrom: '9.35', unrealizedPnlTo: '-100.00', pnl: '10.00' },
  accountFees: null,
  pendingFraction: null,
  unclassified: null,
}
const AC7: RangePnlBreakdown = {
  from: { date: '2026-12-15', status: 'OK', totalValue: '2069.35', netInvested: '2000.00', cumulativePnl: '69.35' },
  to: { date: '2026-12-16', status: 'OK', totalValue: '2033.35', netInvested: '2000.00', cumulativePnl: '33.35' },
  change: { totalValue: '-36.00', netInvested: '0.00', cumulativePnl: '-36.00' },
  stock: { realizedPnl: '0.00', unrealizedPnlChange: '-26.00', unrealizedPnlFrom: '50.00', unrealizedPnlTo: '24.00', pnl: '-26.00' },
  option: { realizedPnl: '0.00', unrealizedPnlChange: '30.00', unrealizedPnlFrom: '19.35', unrealizedPnlTo: '49.35', pnl: '30.00' },
  total: { realizedPnl: '0.00', unrealizedPnlChange: '4.00', unrealizedPnlFrom: '69.35', unrealizedPnlTo: '73.35', pnl: '-36.00' },
  accountFees: null,
  pendingFraction: '-40.00',
  unclassified: null,
}

function response(breakdown: RangePnlBreakdown): AccountValueHistoryResponse {
  const { from, to, total } = breakdown
  return {
    firstValuedDate: from.date,
    lastValuedDate: to.date,
    summary: {
      valuedCount: 2, estimatedCount: 0, gapCount: 0, latest: to,
      rangePnl: total.pnl, rangePnlFromDate: from.date, rangePnlToDate: to.date, breakdown,
    },
    points: [from, to].map((day) => ({ ...day, cash: '0.00', stockMarketValue: '0.00', optionMarketValue: '0.00', reasons: [] })),
  }
}

const ONE_POINT: AccountValueHistoryResponse = {
  ...response(AC2),
  summary: {
    valuedCount: 1, estimatedCount: 0, gapCount: 1, latest: AC2.to,
    rangePnl: null, rangePnlFromDate: null, rangePnlToDate: null, breakdown: null,
  },
}

const TWO_ACCOUNTS: Account[] = [
  { id: 1, name: '测试甲', brokerNote: null, createdAt: '2026-12-14T14:00:00Z' },
  { id: 2, name: '测试丙', brokerNote: null, createdAt: '2026-12-14T14:00:00Z' },
]

function startServer(respond: (query: URLSearchParams, account: string | undefined) => unknown, accounts?: Account[]) {
  return mockFetch({ accounts: accounts === undefined }).mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const parsed = new URL(url, 'http://localhost')
    if (parsed.pathname === '/api/accounts') return Promise.resolve(jsonResponse(accounts ?? []))
    if (parsed.pathname === '/api/pnl-summary') return Promise.resolve(jsonResponse(SUMMARY_ALL))
    if (parsed.pathname !== '/api/account-value-history') return Promise.resolve(jsonResponse({}, 404))
    const headers = (init?.headers ?? {}) as Record<string, string>
    return Promise.resolve(jsonResponse(respond(parsed.searchParams, headers['X-Account-Id'])))
  })
}

const byTestId = (id: string) => screen.getByTestId(id)

function rowTexts(rowId: string, cells: string[]) {
  const row = within(byTestId(rowId))
  return cells.map((cell) => row.getByTestId(`perf-breakdown-${cell}`).textContent)
}
const valueRow = (key: string) => rowTexts(`perf-breakdown-value-row-${key}`, ['from', 'to', 'change'])
const sourceRow = (key: string) => rowTexts(`perf-breakdown-source-row-${key}`, ['realized', 'unrealized', 'pnl'])
const unrealizedRange = (key: string) => rowTexts(`perf-breakdown-source-row-${key}`, ['unrealized-range'])[0]

async function renderPage(route = '/pnl-analysis') {
  renderWithProviders(<PnlAnalysisPage />, { route })
  await screen.findByTestId('perf-range-pnl')
}

describe('区间盈亏 breakdown (FEAT-066)', () => {
  it('opens under the cards with the figures of AC 1 and closes again', async () => {
    startServer(() => response(AC1))
    await renderPage()
    const toggle = byTestId('perf-breakdown-toggle')
    expect(toggle).toHaveTextContent('查看拆分')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('perf-breakdown')).not.toBeInTheDocument()

    await userEvent.click(byTestId('perf-range-pnl-card'))
    expect(byTestId('perf-breakdown-toggle')).toHaveAttribute('aria-expanded', 'true')
    expect(byTestId('perf-breakdown-toggle')).toHaveAttribute('aria-controls', byTestId('perf-breakdown').id)
    expect(byTestId('perf-breakdown-from-title')).toHaveTextContent('期初（2026-12-14 收盘）')
    expect(byTestId('perf-breakdown-to-title')).toHaveTextContent('期末（2026-12-15 收盘）')
    expect(valueRow('total')).toEqual(['30,048.70', '27,928.05', '−2,120.65'])
    expect(valueRow('net-invested')).toEqual(['30,000.00', '28,000.00', '−2,000.00'])
    expect(valueRow('pnl')).toEqual(['+48.70', '−71.95', '−120.65'])
    expect(sourceRow('stock')).toEqual(['0.00', '−150.00', '−150.00'])
    expect(sourceRow('option')).toEqual(['+68.70', '−39.35', '+29.35'])
    expect(sourceRow('total')).toEqual(['+68.70', '−189.35', '−120.65'])
    expect(unrealizedRange('stock')).toBe('期初 +50.00 → 期末 −100.00')
    expect(unrealizedRange('option')).toBe('期初 −1.30 → 期末 −40.65')
    expect(unrealizedRange('total')).toBe('期初 +48.70 → 期末 −140.65')
    expect(byTestId('perf-breakdown-note')).toHaveTextContent('已实现从开仓算起。')
    // Neither row nor its note without an amount.
    expect(screen.queryByTestId('perf-breakdown-source-row-pending-fraction')).not.toBeInTheDocument()
    expect(screen.queryByTestId('perf-breakdown-pending-fraction-note')).not.toBeInTheDocument()
    expect(screen.queryByTestId('perf-breakdown-source-row-unclassified')).not.toBeInTheDocument()

    // P&L is coloured, the change of 总值 / 净投入 is not.
    const pnl = within(byTestId('perf-breakdown-value-row-pnl'))
    expect(pnl.getByTestId('perf-breakdown-from')).toHaveStyle({ color: '#389e0d' })
    expect(pnl.getByTestId('perf-breakdown-change')).toHaveStyle({ color: '#cf1322' })
    const total = within(byTestId('perf-breakdown-value-row-total'))
    expect(total.getByTestId('perf-breakdown-change').style.color).toBe('')

    await userEvent.click(byTestId('perf-breakdown-toggle'))
    expect(screen.queryByTestId('perf-breakdown')).not.toBeInTheDocument()
  })

  it.each(['{Enter}', ' '])('opens with the keyboard (%j)', async (key) => {
    startServer(() => response(AC1))
    await renderPage()
    byTestId('perf-breakdown-toggle').focus()
    await userEvent.setup().keyboard(key)
    expect(byTestId('perf-breakdown')).toBeInTheDocument()
    expect(byTestId('perf-breakdown-toggle')).toHaveFocus()
  })

  it('opens the help by hover, focus and tap without opening the breakdown (AC 3)', async () => {
    startServer(() => response(AC1))
    await renderPage()
    const help = byTestId('perf-range-pnl-help')
    // Not a button inside a button.
    expect(help.parentElement?.closest('button, [role="button"]')).toBeNull()

    const user = userEvent.setup()
    await user.hover(help)
    const text = await screen.findByTestId('perf-range-pnl-help-text')
    expect(text).toHaveTextContent('区间盈亏 = 期末累计盈亏 − 期初累计盈亏。')
    expect(text).toHaveTextContent('（2026-12-14 收盘）')
    await user.click(help)
    await user.click(text)
    expect(text).toBeVisible()
    expect(screen.queryByTestId('perf-breakdown')).not.toBeInTheDocument()
  })

  it.each([
    ['focus', (help: HTMLElement) => fireEvent.focus(help)],
    ['tap', (help: HTMLElement) => fireEvent.touchStart(help)],
  ])('opens the help by %s', async (_name, act) => {
    startServer(() => response(AC1))
    await renderPage()
    act(byTestId('perf-range-pnl-help'))
    await waitFor(() => {
      expect(byTestId('perf-range-pnl-help-text')).toBeVisible()
    })
    expect(screen.queryByTestId('perf-breakdown')).not.toBeInTheDocument()
  })

  it('stays open and follows the range (AC 10), also into a range without a breakdown', async () => {
    startServer((query) => {
      if (query.get('range') === 'THIS_YEAR') return ONE_POINT
      return response(query.get('range') === 'LAST_1_MONTH' ? AC2 : AC1)
    })
    await renderPage()
    await userEvent.click(byTestId('perf-range-pnl-card'))
    await userEvent.click(byTestId('perf-range-LAST_1_MONTH'))
    await waitFor(() => {
      expect(sourceRow('option')).toEqual(['+119.35', '+90.65', '+210.00'])
    })
    expect(byTestId('perf-range-pnl')).toHaveTextContent('+10.00')

    await userEvent.click(byTestId('perf-range-THIS_YEAR'))
    expect(await screen.findByTestId('perf-breakdown-unavailable')).toHaveTextContent('至少两个有总值的交易日才能拆分')
    expect(screen.queryByTestId('perf-breakdown-value-table')).not.toBeInTheDocument()
  })

  it('stays open when the account changes', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, '1')
    startServer((_query, account) => response(account === '1' ? AC1 : AC7), TWO_ACCOUNTS)
    renderWithProviders(<App />, { route: '/pnl-analysis' })
    // The card is there while loading; it opens the breakdown once loaded.
    await screen.findByTestId('perf-breakdown-toggle')
    await userEvent.click(byTestId('perf-range-pnl-card'))
    expect(sourceRow('total')[2]).toBe('−120.65')

    await userEvent.click(byTestId('account-switcher'))
    await userEvent.click(await screen.findByTestId('account-option-2'))
    await waitFor(() => {
      expect(sourceRow('total')[2]).toBe('−36.00')
    })
  })

  it('shows 待入账零股 with its note, only in the last column (AC 7)', async () => {
    startServer(() => response(AC7))
    await renderPage('/pnl-analysis?breakdown=1')
    expect(sourceRow('pending-fraction')).toEqual(['—', '—', '−40.00'])
    expect(sourceRow('total')).toEqual(['0.00', '+4.00', '−36.00'])
    expect(byTestId('perf-breakdown-pending-fraction-note')).toHaveTextContent(
      '拆股零股的现金到账前，成本暂时算作减少；到账后加回。',
    )
  })

  it('shows 未归类差额 on its own row, right before 合计', async () => {
    startServer(() => response({ ...AC1, unclassified: '0.01' }))
    await renderPage('/pnl-analysis?breakdown=1')
    expect(sourceRow('unclassified')).toEqual(['—', '—', '+0.01'])
    expect(byTestId('perf-breakdown-source-row-unclassified').nextElementSibling).toBe(
      byTestId('perf-breakdown-source-row-total'),
    )
  })

  it('marks an estimated start in the column title (AC 8)', async () => {
    startServer(() => response({ ...AC2, from: { ...AC2.from, status: 'ESTIMATED', totalValue: '28128.05' } }))
    await renderPage('/pnl-analysis?breakdown=1')
    expect(byTestId('perf-breakdown-from-title-estimated')).toHaveTextContent('估算')
    expect(screen.queryByTestId('perf-breakdown-to-title-estimated')).not.toBeInTheDocument()
  })

  it('cannot open with fewer than two totals, the help still does (AC 9)', async () => {
    startServer(() => ONE_POINT)
    await renderPage()
    expect(byTestId('perf-range-pnl')).toHaveTextContent('—')
    expect(screen.queryByTestId('perf-breakdown-toggle')).not.toBeInTheDocument()
    await userEvent.click(byTestId('perf-range-pnl-card'))
    expect(screen.queryByTestId('perf-breakdown')).not.toBeInTheDocument()
    await userEvent.hover(byTestId('perf-range-pnl-help'))
    expect(await screen.findByTestId('perf-range-pnl-help-text')).toHaveTextContent('有收盘总值的日期，那天和更早')
  })

  it('works with a backend that does not send the field yet', async () => {
    const summary: Partial<AccountValueSummary> = { ...response(AC1).summary }
    delete summary.breakdown
    startServer(() => ({ ...response(AC1), summary }))
    await renderPage()
    expect(byTestId('perf-range-pnl')).toHaveTextContent('−120.65')
    expect(screen.queryByTestId('perf-breakdown-toggle')).not.toBeInTheDocument()
  })

  it('leaves out the bracket without a start day', () => {
    expect(rangePnlHelpLines('2026-12-14')[2]).toContain('日期（2026-12-14 收盘），')
    expect(rangePnlHelpLines(null).join('')).not.toContain('收盘）')
  })
})
