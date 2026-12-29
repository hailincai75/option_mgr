import { screen, waitFor, within } from '@testing-library/react'
import { useLocation } from 'react-router-dom'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type { Account, AccountValueHistoryResponse, AccountValuePoint, AccountValueReason } from '../api/types'
import { App } from '../App'
import { refreshQuotes } from '../components/quote/marketDataRefresh'
import { refreshAfterChange } from '../components/trade/tradeFormSupport'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import userEvent from '../test/userEvent'
import { PerformancePage } from './PerformancePage'

// The chart library draws on canvas, which jsdom lacks.
vi.mock('@ant-design/plots', () => ({ DualAxes: () => <div data-testid="plot-DualAxes" /> }))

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
  asOfDate: '2026-12-16',
  range: 'ALL',
  startDate: '2026-12-14',
  endDate: '2026-12-16',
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
  asOfDate: '2026-12-16',
  range: 'ALL',
  startDate: null,
  endDate: '2026-12-16',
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

function errorBody(code: string, status: number, details: { field: string; message: string }[] = []) {
  return jsonResponse(
    { code, message: '服务器错误', status, path: '/api/account-value-history', timestamp: '2026-12-16T21:30:00Z', details },
    status,
  )
}

function startServer(respond: (query: URLSearchParams) => Response = () => jsonResponse(SCENARIO_V), accounts?: Account[]) {
  const requests: { query: string; account: string | undefined }[] = []
  mockFetch({ accounts: accounts === undefined }).mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const parsed = new URL(url, 'http://localhost')
    if (parsed.pathname === '/api/accounts') return Promise.resolve(jsonResponse(accounts ?? []))
    if (parsed.pathname !== '/api/account-value-history') return Promise.resolve(errorBody('NOT_FOUND', 404))
    const headers = (init?.headers ?? {}) as Record<string, string>
    requests.push({ query: parsed.search, account: headers['X-Account-Id'] })
    return Promise.resolve(respond(parsed.searchParams))
  })
  return requests
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>
}

function renderPage(route = '/performance') {
  return renderWithProviders(
    <>
      <PerformancePage />
      <LocationProbe />
    </>,
    { route },
  )
}

const byTestId = (id: string) => screen.getByTestId(id)

describe('PerformancePage (FEAT-064)', () => {
  it('shows the cards, both charts and the daily figures of scenario V (AC 1, 2)', async () => {
    const requests = startServer()
    renderPage()

    expect(await screen.findByTestId('perf-total-value')).toHaveTextContent('29,949.35')
    expect(requests).toEqual([{ query: '?range=ALL', account: '1' }])
    expect(byTestId('perf-total-value-note')).toHaveTextContent('2026-12-16 收盘')
    expect(byTestId('perf-net-invested')).toHaveTextContent('29,800.00')
    expect(byTestId('perf-cumulative-pnl')).toHaveTextContent('+149.35')
    expect(byTestId('perf-cumulative-pnl')).toHaveStyle({ color: '#389e0d' })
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
    expect(screen.queryByTestId('perf-cards')).not.toBeInTheDocument()
    expect(screen.queryByTestId('plot-DualAxes')).not.toBeInTheDocument()
  })

  it('keeps the reasons when every day so far is a gap', async () => {
    startServer(() =>
      jsonResponse({ ...NOTHING, startDate: '2026-12-17', summary: { ...NOTHING.summary, gapCount: 1 }, points: [DAY_17_GAP] }),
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
          rangePnl: null, rangePnlFromDate: null, rangePnlToDate: null,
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
      jsonResponse({ ...NOTHING, range: 'LAST_1_MONTH', firstValuedDate: '2026-10-01', lastValuedDate: '2026-10-05' }),
    )
    renderPage('/performance?range=LAST_1_MONTH')
    expect(await screen.findByTestId('perf-no-value-in-range')).toBeInTheDocument()
    expect(screen.queryByTestId('perf-empty')).not.toBeInTheDocument()
    expect(byTestId('perf-total-value')).toHaveTextContent('—')
  })

  it('keeps the range in the URL and applies a custom range (AC 10)', async () => {
    const requests = startServer()
    renderPage()
    await screen.findByTestId('perf-total-value')

    await userEvent.click(byTestId('perf-range-LAST_3_MONTHS'))
    await waitFor(() => {
      expect(byTestId('location')).toHaveTextContent('/performance?range=LAST_3_MONTHS')
    })
    await screen.findByTestId('perf-total-value')

    await userEvent.click(byTestId('perf-range-CUSTOM'))
    expect(byTestId('perf-start-date')).toHaveValue('2026-12-14')
    expect(byTestId('location')).toHaveTextContent('/performance?range=LAST_3_MONTHS')
    await userEvent.clear(byTestId('perf-start-date'))
    await userEvent.type(byTestId('perf-start-date'), '2026-12-15')
    await userEvent.click(byTestId('perf-custom-submit'))
    await waitFor(() => {
      expect(requests.map((request) => request.query)).toEqual([
        '?range=ALL',
        '?range=LAST_3_MONTHS',
        '?range=CUSTOM&startDate=2026-12-15&endDate=2026-12-16',
      ])
    })
    expect(byTestId('location')).toHaveTextContent('/performance?range=CUSTOM&startDate=2026-12-15&endDate=2026-12-16')
  })

  it.each([
    ['?range=CUSTOM&startDate=2026-12-16&endDate=2026-12-15', 'perf-end-date-error', '开始日期不能晚于结束日期'],
    ['?range=CUSTOM&endDate=2026-12-15', 'perf-start-date-error', '自定义范围需要开始日期'],
    ['?range=WEEK', 'perf-range-error', '范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、ALL、CUSTOM'],
  ])('reports %s without requesting', async (search, testId, text) => {
    const requests = startServer()
    renderPage(`/performance${search}`)
    expect(await screen.findByTestId(testId)).toHaveTextContent(text)
    expect(byTestId('perf-invalid')).toBeInTheDocument()
    expect(requests).toHaveLength(0)
  })

  it('shows backend field errors under the date fields', async () => {
    startServer(() => errorBody('BAD_REQUEST', 400, [{ field: 'startDate', message: '日期格式不正确（YYYY-MM-DD）' }]))
    renderPage('/performance?range=CUSTOM&startDate=2026-02-30&endDate=2026-03-31')
    expect(await screen.findByTestId('perf-start-date-error')).toHaveTextContent('日期格式不正确')
  })

  it('shows an error with 重新加载', async () => {
    let fail = true
    startServer(() => (fail ? errorBody('INTERNAL_ERROR', 500) : jsonResponse(SCENARIO_V)))
    renderPage()
    expect(await screen.findByTestId('perf-error')).toHaveTextContent('服务器错误')
    expect(byTestId('perf-retry')).toHaveTextContent('重新加载')
    fail = false
    await userEvent.click(byTestId('perf-retry'))
    expect(await screen.findByTestId('perf-total-value')).toHaveTextContent('29,949.35')
  })

  it('reloads after a write and after a quote refresh or manual value', async () => {
    const requests = startServer()
    const { queryClient } = renderPage()
    await screen.findByTestId('perf-total-value')
    await refreshAfterChange(queryClient)
    expect(requests).toHaveLength(2)
    await refreshQuotes(queryClient)
    expect(requests).toHaveLength(3)
  })

  it('opens from the navigation, right after 统计 (Q348)', async () => {
    startServer()
    renderWithProviders(<App />, { route: '/performance' })
    expect(await screen.findByTestId('performance-page')).toBeInTheDocument()
    const link = screen.getAllByTestId('nav-performance')[0]
    expect(link).toHaveAttribute('href', '/performance')
    expect(link?.closest('li')).toHaveClass('ant-menu-item-selected')
    expect(link?.closest('li')?.previousElementSibling).toHaveTextContent('统计')
  })
})
