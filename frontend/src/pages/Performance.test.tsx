import { screen, within } from '@testing-library/react'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type { Account, AccountValueHistoryResponse, AccountValuePoint, AccountValueReason } from '../api/types'
import { SUMMARY_ALL } from '../test/pnlFixtures'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import userEvent from '../test/userEvent'
import { PnlAnalysisPage } from './PnlAnalysisPage'

// The chart library draws on canvas, which jsdom lacks.
vi.mock('@ant-design/plots', () => import('../test/plotsMock'))

// FEAT-064 scenario V (fictional ticker and accounts), contract examples.
const DAY_14: AccountValuePoint = {
  date: '2026-12-14', status: 'OK', totalValue: '24999.35', cash: '20149.35', stockMarketValue: '5000.00',
  optionMarketValue: '-150.00', netInvested: '24800.00', cumulativePnl: '199.35', reasons: [],
}
const DAY_15: AccountValuePoint = {
  date: '2026-12-15', status: 'OK', totalValue: '25069.35', cash: '20149.35', stockMarketValue: '5100.00',
  optionMarketValue: '-180.00', netInvested: '24800.00', cumulativePnl: '269.35', reasons: [],
}
const DAY_16: AccountValuePoint = {
  date: '2026-12-16', status: 'OK', totalValue: '29949.35', cash: '25149.35', stockMarketValue: '4900.00',
  optionMarketValue: '-100.00', netInvested: '29800.00', cumulativePnl: '149.35', reasons: [],
}
const NO_CLOSE: AccountValueReason = {
  code: 'NO_CLOSE_RECORD', accountId: 1, accountName: '测试甲', holding: null, priceDate: null, message: '当天没有收盘记录',
}
const DAY_17_GAP: AccountValuePoint = {
  date: '2026-12-17', status: 'GAP', totalValue: null, cash: '25149.35', stockMarketValue: null,
  optionMarketValue: null, netInvested: '29800.00', cumulativePnl: null, reasons: [NO_CLOSE],
}
const DAY_17_ESTIMATED: AccountValuePoint = {
  date: '2026-12-17', status: 'ESTIMATED', totalValue: '30049.35', cash: '25149.35', stockMarketValue: '5000.00',
  optionMarketValue: '-100.00', netInvested: '29800.00', cumulativePnl: '249.35',
  reasons: [
    {
      code: 'ESTIMATED_PRICE', accountId: 1, accountName: '测试甲',
      holding: { type: 'OPTION', symbol: 'ZEXA', expirationDate: '2027-01-15', strike: '55', optionType: 'CALL', label: 'ZEXA 2027-01-15 55C' },
      priceDate: '2026-12-16', message: 'ZEXA 2027-01-15 55C，用 2026-12-16 报价',
    },
  ],
}

const SCENARIO_V: AccountValueHistoryResponse = {
  firstValuedDate: '2026-12-14',
  lastValuedDate: '2026-12-16',
  summary: {
    valuedCount: 3,
    estimatedCount: 0,
    gapCount: 0,
    latest: { date: '2026-12-16', status: 'OK', totalValue: '29949.35', netInvested: '29800.00', cumulativePnl: '149.35' },
    rangePnl: '-50.00',
    rangePnlFromDate: '2026-12-14',
    rangePnlToDate: '2026-12-16',
    breakdown: null,
  },
  points: [DAY_14, DAY_15, DAY_16],
}

const NOTHING: AccountValueHistoryResponse = {
  firstValuedDate: null,
  lastValuedDate: null,
  summary: {
    valuedCount: 0, estimatedCount: 0, gapCount: 0, latest: null,
    rangePnl: null, rangePnlFromDate: null, rangePnlToDate: null, breakdown: null,
  },
  points: [],
}

const TWO_ACCOUNTS: Account[] = [
  { id: 1, name: '测试甲', brokerNote: null, createdAt: '2026-12-14T14:00:00Z' },
  { id: 2, name: '测试乙', brokerNote: null, createdAt: '2026-12-14T14:00:00Z' },
]

function startServer(respond: (query: URLSearchParams) => Response = () => jsonResponse(SCENARIO_V), accounts?: Account[]) {
  const requests: { query: string; account: string | undefined }[] = []
  mockFetch({ accounts: accounts === undefined }).mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const parsed = new URL(url, 'http://localhost')
    if (parsed.pathname === '/api/accounts') return Promise.resolve(jsonResponse(accounts ?? []))
    if (parsed.pathname === '/api/pnl-summary') return Promise.resolve(jsonResponse(SUMMARY_ALL))
    if (parsed.pathname !== '/api/account-value-history') return Promise.resolve(jsonResponse({}, 404))
    const headers = (init?.headers ?? {}) as Record<string, string>
    requests.push({ query: parsed.search, account: headers['X-Account-Id'] })
    return Promise.resolve(respond(parsed.searchParams))
  })
  return requests
}

function renderPage(route = '/pnl-analysis') {
  return renderWithProviders(<PnlAnalysisPage />, { route })
}

const byTestId = (id: string) => screen.getByTestId(id)

describe('盈亏分析 总览: value history (FEAT-064)', () => {
  it('shows the cards, both charts and the daily figures of scenario V (AC 1, 2)', async () => {
    const requests = startServer()
    renderPage()

    expect(await screen.findByTestId('perf-total-value')).toHaveTextContent('29,949.35')
    expect(requests).toEqual([{ query: '?range=ALL', account: '1' }])
    expect(byTestId('perf-total-value-note')).toHaveTextContent('2026-12-16 收盘')
    expect(byTestId('perf-net-invested')).toHaveTextContent('29,800.00')
    expect(byTestId('perf-range-pnl')).toHaveTextContent('−50.00')
    expect(byTestId('perf-range-pnl')).toHaveStyle({ color: '#cf1322' })
    expect(byTestId('perf-range-pnl-note')).toHaveTextContent('2026-12-14 ~ 2026-12-16')
    expect(byTestId('perf-account-name')).toHaveTextContent('默认账户')
    expect(screen.getAllByTestId('plot-DualAxes')).toHaveLength(2)
    expect(byTestId('perf-note')).toHaveTextContent('利息、股息未计入盈利')
    expect(screen.queryByTestId('perf-issues-toggle')).not.toBeInTheDocument()
    expect(screen.queryByTestId('perf-one-point')).not.toBeInTheDocument()

    await userEvent.click(byTestId('perf-days-toggle'))
    const day = within(await screen.findByTestId('perf-day-row-2026-12-16'))
    expect(day.getByTestId('perf-day-cash')).toHaveTextContent('25,149.35')
    expect(day.getByTestId('perf-day-stock')).toHaveTextContent('4,900.00')
    expect(day.getByTestId('perf-day-option')).toHaveTextContent('−100.00')
    expect(day.getByTestId('perf-day-pnl')).toHaveTextContent('+149.35')
    expect(screen.getAllByTestId('perf-day-date').map((cell) => cell.textContent)).toEqual([
      '2026-12-16', '2026-12-15', '2026-12-14',
    ])
  })

  it('lists gap days collapsed, with the count in the title (AC 4)', async () => {
    startServer(() =>
      jsonResponse({ ...SCENARIO_V, summary: { ...SCENARIO_V.summary, gapCount: 1 }, points: [...SCENARIO_V.points, DAY_17_GAP] }),
    )
    renderPage()

    expect(await screen.findByTestId('perf-issues-toggle')).toHaveTextContent('缺口 1 天、估算 0 天')
    expect(screen.queryByTestId('perf-issues-table')).not.toBeInTheDocument()
    await userEvent.click(byTestId('perf-issues-toggle'))
    const row = within(await screen.findByTestId('perf-issue-row-2026-12-17'))
    expect(row.getByTestId('perf-issue-status')).toHaveTextContent('缺口')
    expect(row.getByTestId('perf-issue-reason').textContent).toBe('当天没有收盘记录')

    await userEvent.click(byTestId('perf-days-toggle'))
    const day = within(await screen.findByTestId('perf-day-row-2026-12-17'))
    expect(day.getByTestId('perf-day-total')).toHaveTextContent('—')
    expect(day.getByTestId('perf-day-pnl')).toHaveTextContent('—')
    expect(day.getByTestId('perf-day-net-invested')).toHaveTextContent('29,800.00')
  })

  it('marks an estimated latest day and shows its reason (AC 5)', async () => {
    startServer(() =>
      jsonResponse({
        ...SCENARIO_V,
        summary: {
          ...SCENARIO_V.summary,
          valuedCount: 4,
          estimatedCount: 1,
          latest: { date: '2026-12-17', status: 'ESTIMATED', totalValue: '30049.35', netInvested: '29800.00', cumulativePnl: '249.35' },
        },
        points: [...SCENARIO_V.points, DAY_17_ESTIMATED],
      }),
    )
    renderPage()
    expect(await screen.findByTestId('perf-latest-estimated')).toHaveTextContent('估算')
    await userEvent.click(byTestId('perf-issues-toggle'))
    expect(await screen.findByTestId('perf-issue-reason')).toHaveTextContent('ZEXA 2027-01-15 55C，用 2026-12-16 报价')
  })

  it('works for 全部账户 and names the account in the reasons (AC 7)', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    const requests = startServer(
      () =>
        jsonResponse({ ...SCENARIO_V, summary: { ...SCENARIO_V.summary, gapCount: 1 }, points: [...SCENARIO_V.points, DAY_17_GAP] }),
      TWO_ACCOUNTS,
    )
    renderPage()
    expect(await screen.findByTestId('perf-total-value')).toBeInTheDocument()
    expect(requests[0]?.account).toBe('ALL')
    expect(byTestId('perf-account-name')).toHaveTextContent('全部账户')
    await userEvent.click(byTestId('perf-issues-toggle'))
    expect((await screen.findByTestId('perf-issue-reason')).textContent).toBe('测试甲：当天没有收盘记录')
  })

  it('shows the empty state without any total (AC 10)', async () => {
    startServer(() => jsonResponse(NOTHING))
    renderPage()
    expect(await screen.findByTestId('perf-empty')).toHaveTextContent(
      '还没有收盘记录。应用在交易日 16:20 后运行时会自动记录',
    )
    expect(byTestId('perf-total-value')).toHaveTextContent('—')
    expect(screen.queryByTestId('plot-DualAxes')).not.toBeInTheDocument()
  })

  it('keeps the reasons when every day so far is a gap', async () => {
    startServer(() =>
      jsonResponse({ ...NOTHING, summary: { ...NOTHING.summary, gapCount: 1 }, points: [DAY_17_GAP] }),
    )
    renderPage()
    expect(await screen.findByTestId('perf-empty')).toBeInTheDocument()
    expect(byTestId('perf-gap-count')).toHaveTextContent('1')
  })

  it('shows one point with a hint and — for the range P&L (AC 10)', async () => {
    startServer(() =>
      jsonResponse({
        ...SCENARIO_V,
        lastValuedDate: '2026-12-14',
        summary: {
          valuedCount: 1, estimatedCount: 0, gapCount: 0,
          latest: { date: '2026-12-14', status: 'OK', totalValue: '24999.35', netInvested: '24800.00', cumulativePnl: '199.35' },
          rangePnl: null, rangePnlFromDate: null, rangePnlToDate: null, breakdown: null,
        },
        points: [DAY_14],
      }),
    )
    renderPage()
    expect(await screen.findByTestId('perf-one-point')).toHaveTextContent('至少两个交易日才能看走势')
    expect(byTestId('perf-total-value')).toHaveTextContent('24,999.35')
    expect(byTestId('perf-range-pnl')).toHaveTextContent('—')
    expect(screen.getAllByTestId('plot-DualAxes')).toHaveLength(2)
  })

  it('does not show the empty state when only the range has no totals', async () => {
    startServer(() =>
      jsonResponse({ ...NOTHING, firstValuedDate: '2026-10-01', lastValuedDate: '2026-10-05' }),
    )
    renderPage('/pnl-analysis?range=LAST_1_MONTH')
    expect(await screen.findByTestId('perf-no-value-in-range')).toBeInTheDocument()
    expect(screen.queryByTestId('perf-empty')).not.toBeInTheDocument()
    expect(byTestId('perf-total-value')).toHaveTextContent('—')
  })
})
