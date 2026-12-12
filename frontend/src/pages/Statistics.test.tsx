import { screen, waitFor, within } from '@testing-library/react'
import { useLocation } from 'react-router-dom'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type {
  Account,
  ApiErrorResponse,
  StatisticsExpirationWeeksResponse,
  StatisticsResponse,
} from '../api/types'
import { App } from '../App'
import { refreshAfterChange } from '../components/trade/tradeFormSupport'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import userEvent from '../test/userEvent'
import { StatisticsPage } from './StatisticsPage'

// The chart library draws on canvas, which jsdom lacks: each chart is a placeholder here. Every
// figure the page shows is also in the DOM (totals, tables, cards), which these tests check.
const plotState = vi.hoisted(() => ({ throwFor: null as string | null }))
vi.mock('@ant-design/plots', () => {
  const make = (name: string) =>
    function MockPlot() {
      if (plotState.throwFor === name) throw new Error(`${name} failed`)
      return <div data-testid={`plot-${name}`} />
    }
  return { DualAxes: make('DualAxes'), Bar: make('Bar'), Column: make('Column'), Pie: make('Pie') }
})

// ---------------------------------------------------------------------------
// FEAT-031 scenario S (fictional tickers IXQZ / QRTL / ZVNX), contract examples.
// ---------------------------------------------------------------------------

const NONE = { closedCount: 0, realizedPnl: '0.00' }

const SCENARIO_ALL: StatisticsResponse = {
  range: 'ALL',
  startDate: '2026-09-01',
  endDate: '2026-11-24',
  asOfDate: '2026-11-24',
  monthlyRealized: {
    closedCount: 6,
    realizedPnlTotal: '285.00',
    months: [
      { month: '2026-09', closedCount: 1, realizedPnl: '80.00', cumulativeRealizedPnl: '80.00' },
      { month: '2026-10', closedCount: 3, realizedPnl: '-30.00', cumulativeRealizedPnl: '50.00' },
      { month: '2026-11', closedCount: 2, realizedPnl: '235.00', cumulativeRealizedPnl: '285.00' },
    ],
  },
  monthlyPremium: {
    tradeCount: 10,
    received: '875.00',
    paid: '390.00',
    net: '485.00',
    months: [
      { month: '2026-09', tradeCount: 3, received: '120.00', paid: '340.00', net: '-220.00' },
      { month: '2026-10', tradeCount: 3, received: '345.00', paid: '0.00', net: '345.00' },
      { month: '2026-11', tradeCount: 4, received: '410.00', paid: '50.00', net: '360.00' },
    ],
  },
  bySymbol: [
    { symbol: 'IXQZ', closedCount: 4, realizedPnl: '315.00', option: { closedCount: 3, realizedPnl: '80.00' }, stock: { closedCount: 1, realizedPnl: '235.00' } },
    { symbol: 'ZVNX', closedCount: 1, realizedPnl: '90.00', option: { closedCount: 1, realizedPnl: '90.00' }, stock: NONE },
    { symbol: 'QRTL', closedCount: 1, realizedPnl: '-120.00', option: { closedCount: 1, realizedPnl: '-120.00' }, stock: NONE },
  ],
  winLoss: {
    includedCount: 4,
    excludedCount: 2,
    excluded: [{ reason: 'ASSIGNMENT', count: 2 }],
    winCount: 3,
    lossCount: 1,
    breakevenCount: 0,
    winRatePercent: '75.0',
    averageWin: '135.00',
    averageLoss: '-120.00',
    winLossRatio: '1.13',
    largestWin: '235.00',
    largestLoss: '-120.00',
    histogram: {
      binWidth: '50',
      bins: [
        { lower: '-150', upper: '-100', count: 1 },
        { lower: '-100', upper: '-50', count: 0 },
        { lower: '-50', upper: '0', count: 0 },
        { lower: '0', upper: '50', count: 0 },
        { lower: '50', upper: '100', count: 2 },
        { lower: '100', upper: '150', count: 0 },
        { lower: '150', upper: '200', count: 0 },
        { lower: '200', upper: '250', count: 1 },
      ],
    },
  },
  endings: {
    totalContracts: 6,
    totalCount: 5,
    byType: [
      { type: 'CLOSE', contracts: 3, count: 2, percent: '50.0' },
      { type: 'EXPIRE', contracts: 1, count: 1, percent: '16.7' },
      { type: 'ASSIGN', contracts: 2, count: 2, percent: '33.3' },
      { type: 'EXERCISE', contracts: 0, count: 0, percent: '0.0' },
    ],
  },
}

/** AC 7: 自定义 2026-10-01 ~ 2026-10-31. */
const SCENARIO_OCTOBER: StatisticsResponse = {
  ...SCENARIO_ALL,
  range: 'CUSTOM',
  startDate: '2026-10-01',
  endDate: '2026-10-31',
  monthlyRealized: {
    closedCount: 3,
    realizedPnlTotal: '-30.00',
    months: [{ month: '2026-10', closedCount: 3, realizedPnl: '-30.00', cumulativeRealizedPnl: '-30.00' }],
  },
  monthlyPremium: {
    tradeCount: 3,
    received: '345.00',
    paid: '0.00',
    net: '345.00',
    months: [{ month: '2026-10', tradeCount: 3, received: '345.00', paid: '0.00', net: '345.00' }],
  },
}

/** Q273 default range: 12 months, 2025-12 … 2026-08 empty. */
function last12Months(): StatisticsResponse {
  const empty = ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08']
  return {
    ...SCENARIO_ALL,
    range: 'LAST_12_MONTHS',
    startDate: '2025-12-01',
    monthlyRealized: {
      ...SCENARIO_ALL.monthlyRealized,
      months: [
        ...empty.map((month) => ({ month, closedCount: 0, realizedPnl: '0.00', cumulativeRealizedPnl: '0.00' })),
        ...SCENARIO_ALL.monthlyRealized.months,
      ],
    },
    monthlyPremium: {
      ...SCENARIO_ALL.monthlyPremium,
      months: [
        ...empty.map((month) => ({ month, tradeCount: 0, received: '0.00', paid: '0.00', net: '0.00' })),
        ...SCENARIO_ALL.monthlyPremium.months,
      ],
    },
  }
}

/** AC 10: a new account with a deposit only (default range). */
const EMPTY_ACCOUNT: StatisticsResponse = {
  range: 'LAST_12_MONTHS',
  startDate: '2025-12-01',
  endDate: '2026-11-24',
  asOfDate: '2026-11-24',
  monthlyRealized: {
    closedCount: 0,
    realizedPnlTotal: '0.00',
    months: [{ month: '2026-11', closedCount: 0, realizedPnl: '0.00', cumulativeRealizedPnl: '0.00' }],
  },
  monthlyPremium: {
    tradeCount: 0,
    received: '0.00',
    paid: '0.00',
    net: '0.00',
    months: [{ month: '2026-11', tradeCount: 0, received: '0.00', paid: '0.00', net: '0.00' }],
  },
  bySymbol: [],
  winLoss: {
    includedCount: 0,
    excludedCount: 0,
    excluded: [],
    winCount: 0,
    lossCount: 0,
    breakevenCount: 0,
    winRatePercent: null,
    averageWin: null,
    averageLoss: null,
    winLossRatio: null,
    largestWin: null,
    largestLoss: null,
    histogram: { binWidth: null, bins: [] },
  },
  endings: {
    totalContracts: 0,
    totalCount: 0,
    byType: [
      { type: 'CLOSE', contracts: 0, count: 0, percent: null },
      { type: 'EXPIRE', contracts: 0, count: 0, percent: null },
      { type: 'ASSIGN', contracts: 0, count: 0, percent: null },
      { type: 'EXERCISE', contracts: 0, count: 0, percent: null },
    ],
  },
}

const WEEKS: StatisticsExpirationWeeksResponse = {
  asOfDate: '2026-11-24',
  positionCount: 3,
  contracts: 4,
  frozenTotal: '9500.00',
  expiredUnprocessed: null,
  weeks: [
    { weekStart: '2026-12-14', weekEnd: '2026-12-20', positionCount: 2, contracts: 2, frozen: '4500.00' },
    { weekStart: '2027-01-11', weekEnd: '2027-01-17', positionCount: 1, contracts: 2, frozen: '5000.00' },
  ],
}

/** AC 9: after deleting T5's expiration. */
const WEEKS_WITH_EXPIRED: StatisticsExpirationWeeksResponse = {
  ...WEEKS,
  positionCount: 4,
  contracts: 5,
  frozenTotal: '12500.00',
  expiredUnprocessed: { positionCount: 1, contracts: 1, frozen: '3000.00' },
}

const NO_POSITIONS: StatisticsExpirationWeeksResponse = {
  asOfDate: '2026-11-24',
  positionCount: 0,
  contracts: 0,
  frozenTotal: '0.00',
  expiredUnprocessed: null,
  weeks: [],
}

function apiError(code: string, details: ApiErrorResponse['details'] = [], status = 400): ApiErrorResponse {
  return {
    code,
    message: code === 'INTERNAL_ERROR' ? '服务器错误' : 'Request validation failed',
    status,
    path: '/api/statistics',
    timestamp: '2026-11-24T15:00:00Z',
    details,
  }
}

interface ServerOptions {
  statistics?: (query: URLSearchParams) => Response
  weeks?: () => Response
  accounts?: Account[]
}

interface Recorded {
  path: string
  query: string
  account: string | undefined
}

function startServer({
  statistics = (query) =>
    jsonResponse(
      query.get('range') === 'ALL'
        ? SCENARIO_ALL
        : query.get('range') === 'CUSTOM'
          ? SCENARIO_OCTOBER
          : last12Months(),
    ),
  weeks = () => jsonResponse(WEEKS),
  accounts,
}: ServerOptions = {}) {
  const requests: Recorded[] = []
  mockFetch({ accounts: accounts === undefined }).mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const headers = (init?.headers ?? {}) as Record<string, string>
    const parsed = new URL(url, 'http://localhost')
    requests.push({ path: parsed.pathname, query: parsed.search, account: headers['X-Account-Id'] })
    switch (parsed.pathname) {
      case '/api/accounts':
        return Promise.resolve(jsonResponse(accounts ?? []))
      case '/api/statistics':
        return Promise.resolve(statistics(parsed.searchParams))
      case '/api/statistics/expiration-weeks':
        return Promise.resolve(weeks())
      default:
        return Promise.resolve(jsonResponse(apiError('NOT_FOUND', [], 404), 404))
    }
  })
  return {
    requests,
    statisticsRequests: () => requests.filter((request) => request.path === '/api/statistics'),
    weeksRequests: () => requests.filter((request) => request.path === '/api/statistics/expiration-weeks'),
  }
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>
}

function renderPage(route = '/statistics') {
  return renderWithProviders(
    <>
      <StatisticsPage />
      <LocationProbe />
    </>,
    { route },
  )
}

const byTestId = (id: string) => screen.getByTestId(id)
const row = (id: string) => within(byTestId(id))

describe('StatisticsPage (FEAT-031)', () => {
  it('shows charts A–F of scenario S for 全部 (AC 1–6)', async () => {
    const server = startServer()
    renderPage('/statistics?range=ALL')

    expect(await screen.findByTestId('stats-monthly-realized-total-pnl')).toHaveTextContent('+285.00')
    expect(server.statisticsRequests().map((request) => request.query)).toEqual(['?range=ALL'])
    expect(server.statisticsRequests()[0]?.account).toBe('1')

    // Header.
    expect(byTestId('stats-as-of')).toHaveTextContent('2026-11-24')
    expect(byTestId('stats-account-name')).toHaveTextContent('默认账户')
    expect(byTestId('stats-effective-start')).toHaveTextContent('2026-09-01')
    expect(byTestId('stats-effective-end')).toHaveTextContent('2026-11-24')

    // A.
    expect(byTestId('stats-monthly-realized-total-count')).toHaveTextContent('6')
    expect(row('stats-monthly-realized-row-2026-10').getByTestId('stats-monthly-realized-pnl')).toHaveTextContent('−30.00')
    expect(row('stats-monthly-realized-row-2026-10').getByTestId('stats-monthly-realized-count')).toHaveTextContent('3')
    expect(row('stats-monthly-realized-row-2026-10').getByTestId('stats-monthly-realized-cumulative')).toHaveTextContent('+50.00')
    expect(row('stats-monthly-realized-row-2026-11').getByTestId('stats-monthly-realized-cumulative')).toHaveTextContent('+285.00')
    expect(byTestId('stats-monthly-realized-total-pnl')).toHaveStyle({ color: '#389e0d' })

    // B.
    const september = row('stats-monthly-premium-row-2026-09')
    expect(september.getByTestId('stats-monthly-premium-received')).toHaveTextContent('120.00')
    expect(september.getByTestId('stats-monthly-premium-paid')).toHaveTextContent('340.00')
    expect(september.getByTestId('stats-monthly-premium-net')).toHaveTextContent('−220.00')
    expect(september.getByTestId('stats-monthly-premium-net')).toHaveStyle({ color: '#cf1322' })
    expect(byTestId('stats-monthly-premium-total-net')).toHaveTextContent('+485.00')

    // C: backend order, option / stock split.
    const symbols = within(byTestId('stats-by-symbol-table')).getAllByTestId('stats-by-symbol-symbol')
    expect(symbols.map((cell) => cell.textContent)).toEqual(['IXQZ', 'ZVNX', 'QRTL'])
    expect(row('stats-by-symbol-row-IXQZ').getByTestId('stats-by-symbol-pnl')).toHaveTextContent('+315.00')
    expect(row('stats-by-symbol-row-IXQZ').getByTestId('stats-by-symbol-option')).toHaveTextContent('+80.00')
    expect(row('stats-by-symbol-row-IXQZ').getByTestId('stats-by-symbol-stock')).toHaveTextContent('+235.00')
    expect(row('stats-by-symbol-row-ZVNX').getByTestId('stats-by-symbol-stock')).toHaveTextContent('—')

    // D.
    expect(byTestId('stats-win-loss-included')).toHaveTextContent('4')
    // FEAT-061 (Q330): no 未计入 sentence any more (excludedCount is always 0, kept in the API).
    expect(screen.queryByTestId('stats-win-loss-excluded')).not.toBeInTheDocument()
    expect(byTestId('stats-win-loss-win-rate')).toHaveTextContent('75.0%')
    expect(byTestId('stats-win-loss-average-win')).toHaveTextContent('+135.00')
    expect(byTestId('stats-win-loss-average-loss')).toHaveTextContent('−120.00')
    expect(byTestId('stats-win-loss-ratio')).toHaveTextContent('1.13')
    expect(byTestId('stats-win-loss-largest-win')).toHaveTextContent('+235.00')
    expect(byTestId('stats-win-loss-largest-loss')).toHaveTextContent('−120.00')
    expect(byTestId('stats-histogram-bin-width')).toHaveTextContent('50')
    expect(row('stats-histogram-row--150').getByTestId('stats-histogram-range')).toHaveTextContent('[−150, −100)')
    expect(row('stats-histogram-row--150').getByTestId('stats-histogram-count')).toHaveTextContent('1')
    expect(row('stats-histogram-row-50').getByTestId('stats-histogram-count')).toHaveTextContent('2')
    expect(within(byTestId('stats-histogram-table')).getAllByTestId('stats-histogram-count')).toHaveLength(8)

    // E.
    expect(row('stats-endings-row-CLOSE').getByTestId('stats-endings-contracts')).toHaveTextContent('3')
    expect(row('stats-endings-row-CLOSE').getByTestId('stats-endings-count')).toHaveTextContent('2')
    expect(row('stats-endings-row-EXPIRE').getByTestId('stats-endings-percent')).toHaveTextContent('16.7%')
    expect(row('stats-endings-row-EXERCISE').getByTestId('stats-endings-percent')).toHaveTextContent('0.0%')
    expect(byTestId('stats-endings-total-contracts')).toHaveTextContent('6')

    // F.
    expect(await screen.findByTestId('stats-expiration-weeks-total-frozen')).toHaveTextContent('9,500.00')
    expect(row('stats-week-row-2026-12-14').getByTestId('stats-week-label')).toHaveTextContent('12-14 ~ 12-20')
    expect(row('stats-week-row-2026-12-14').getByTestId('stats-week-positions')).toHaveTextContent('2')
    expect(row('stats-week-row-2026-12-14').getByTestId('stats-week-frozen')).toHaveTextContent('4,500.00')
    expect(row('stats-week-row-2027-01-11').getByTestId('stats-week-contracts')).toHaveTextContent('2')
    expect(screen.queryByTestId('stats-week-row-expired')).not.toBeInTheDocument()

    for (const name of ['DualAxes', 'Bar', 'Column', 'Pie']) {
      expect(screen.getAllByTestId(`plot-${name}`).length).toBeGreaterThan(0)
    }
  })

  it('defaults to 近 12 个月 and refetches only chart A–E data when the range changes (AC 6, 7)', async () => {
    const server = startServer()
    renderPage()

    expect(await screen.findByTestId('stats-monthly-realized-row-2025-12')).toBeInTheDocument()
    expect(server.statisticsRequests().map((request) => request.query)).toEqual(['?range=LAST_12_MONTHS'])
    expect(within(byTestId('stats-monthly-realized-table')).getAllByTestId('stats-monthly-realized-month')).toHaveLength(12)
    expect(byTestId('stats-effective-start')).toHaveTextContent('2025-12-01')
    expect(screen.getByTestId('stats-range-LAST_12_MONTHS').closest('label')).toHaveClass('ant-radio-button-wrapper-checked')

    await userEvent.click(byTestId('stats-range-ALL'))
    await waitFor(() => {
      expect(byTestId('location')).toHaveTextContent('/statistics?range=ALL')
    })
    expect(await screen.findByTestId('stats-monthly-realized-row-2026-09')).toBeInTheDocument()
    expect(screen.queryByTestId('stats-monthly-realized-row-2025-12')).not.toBeInTheDocument()
    expect(server.statisticsRequests().map((request) => request.query)).toEqual([
      '?range=LAST_12_MONTHS',
      '?range=ALL',
    ])
    // Chart F is not requested again and keeps its figures.
    expect(server.weeksRequests()).toHaveLength(1)
    expect(byTestId('stats-expiration-weeks-total-frozen')).toHaveTextContent('9,500.00')
  })

  it('applies a custom range from the date fields (AC 7)', async () => {
    const server = startServer()
    renderPage('/statistics?range=ALL')
    await screen.findByTestId('stats-monthly-realized-total-pnl')

    await userEvent.click(byTestId('stats-range-CUSTOM'))
    // Prefilled with the effective range; the URL changes only on 查询.
    expect(byTestId('stats-start-date')).toHaveValue('2026-09-01')
    expect(byTestId('location')).toHaveTextContent('/statistics?range=ALL')

    await userEvent.clear(byTestId('stats-start-date'))
    await userEvent.type(byTestId('stats-start-date'), '2026-10-01')
    await userEvent.clear(byTestId('stats-end-date'))
    await userEvent.type(byTestId('stats-end-date'), '2026-10-31')
    await userEvent.click(byTestId('stats-custom-submit'))

    await waitFor(() => {
      expect(byTestId('location')).toHaveTextContent(
        '/statistics?range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31',
      )
    })
    expect(await screen.findByTestId('stats-monthly-realized-row-2026-10')).toBeInTheDocument()
    expect(byTestId('stats-monthly-realized-total-pnl')).toHaveTextContent('−30.00')
    expect(byTestId('stats-monthly-premium-total-net')).toHaveTextContent('+345.00')
    expect(server.statisticsRequests().at(-1)?.query).toBe(
      '?range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31',
    )
  })

  it('reports a reversed custom range under the end date without requesting (AC 7)', async () => {
    const server = startServer()
    renderPage('/statistics?range=CUSTOM&startDate=2026-11-07&endDate=2026-11-06')

    expect(await screen.findByTestId('stats-end-date-error')).toHaveTextContent('开始日期不能晚于结束日期')
    expect(byTestId('stats-invalid')).toBeInTheDocument()
    // Chart F still shows.
    expect(await screen.findByTestId('stats-expiration-weeks-total-frozen')).toHaveTextContent('9,500.00')
    expect(server.statisticsRequests()).toHaveLength(0)
  })

  it('reports an unknown range in the URL without requesting', async () => {
    const server = startServer()
    renderPage('/statistics?range=WEEK')
    expect(await screen.findByTestId('stats-range-error')).toHaveTextContent(
      '范围只能是 THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM',
    )
    await screen.findByTestId('stats-expiration-weeks-total-frozen')
    expect(server.statisticsRequests()).toHaveLength(0)
  })

  it('shows backend field errors under the date fields', async () => {
    startServer({
      statistics: () =>
        jsonResponse(apiError('BAD_REQUEST', [{ field: 'startDate', message: '日期格式不正确（YYYY-MM-DD）' }]), 400),
    })
    renderPage('/statistics?range=CUSTOM&startDate=2026-02-30&endDate=2026-03-31')
    expect(await screen.findByTestId('stats-start-date-error')).toHaveTextContent('日期格式不正确（YYYY-MM-DD）')
    expect(byTestId('stats-invalid')).toBeInTheDocument()
  })

  it('shows the empty states of a new account (AC 10)', async () => {
    startServer({ statistics: () => jsonResponse(EMPTY_ACCOUNT), weeks: () => jsonResponse(NO_POSITIONS) })
    renderPage()

    expect(await screen.findByTestId('stats-monthly-realized-empty')).toHaveTextContent('所选范围内没有记录')
    expect(byTestId('stats-monthly-premium-empty')).toHaveTextContent('所选范围内没有记录')
    expect(byTestId('stats-by-symbol-empty')).toHaveTextContent('所选范围内没有记录')
    expect(byTestId('stats-endings-empty')).toHaveTextContent('所选范围内没有记录')
    expect(byTestId('stats-win-loss-empty')).toHaveTextContent('所选范围内没有记录')
    expect(byTestId('stats-win-loss-included')).toHaveTextContent('0')
    expect(byTestId('stats-win-loss-win-rate')).toHaveTextContent('—')
    expect(byTestId('stats-win-loss-average-win')).toHaveTextContent('—')
    expect(byTestId('stats-win-loss-average-loss')).toHaveTextContent('—')
    expect(byTestId('stats-win-loss-ratio')).toHaveTextContent('—')
    expect(screen.queryByTestId('stats-win-loss-excluded')).not.toBeInTheDocument()
    expect(await screen.findByTestId('stats-expiration-weeks-empty')).toHaveTextContent('当前没有期权持仓')
    expect(screen.queryByTestId('plot-DualAxes')).not.toBeInTheDocument()
  })

  it('shows one error + 重试 on charts A–E while chart F still shows', async () => {
    let fail = true
    const server = startServer({
      statistics: () => (fail ? jsonResponse(apiError('INTERNAL_ERROR', [], 500), 500) : jsonResponse(SCENARIO_ALL)),
    })
    renderPage('/statistics?range=ALL')

    for (const id of ['stats-monthly-realized', 'stats-monthly-premium', 'stats-by-symbol', 'stats-endings', 'stats-win-loss']) {
      expect(await screen.findByTestId(`${id}-error`)).toHaveTextContent('服务器错误')
    }
    expect(await screen.findByTestId('stats-expiration-weeks-total-frozen')).toHaveTextContent('9,500.00')

    fail = false
    await userEvent.click(byTestId('stats-win-loss-retry'))
    expect(await screen.findByTestId('stats-monthly-realized-total-pnl')).toHaveTextContent('+285.00')
    expect(byTestId('stats-win-loss-win-rate')).toHaveTextContent('75.0%')
    expect(server.statisticsRequests()).toHaveLength(2)
  })

  it('shows chart F errors on chart F only', async () => {
    startServer({ weeks: () => jsonResponse(apiError('INTERNAL_ERROR', [], 500), 500) })
    renderPage('/statistics?range=ALL')
    expect(await screen.findByTestId('stats-expiration-weeks-error')).toHaveTextContent('服务器错误')
    expect(await screen.findByTestId('stats-monthly-realized-total-pnl')).toHaveTextContent('+285.00')
    expect(screen.queryByTestId('stats-monthly-realized-error')).not.toBeInTheDocument()
  })

  it('keeps the other charts when one chart fails to render', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    plotState.throwFor = 'Pie'
    try {
      startServer()
      renderPage('/statistics?range=ALL')
      expect(await screen.findByTestId('stats-endings-render-error')).toHaveTextContent('Pie failed')
      // Its table and the other charts are still there.
      expect(byTestId('stats-endings-total-contracts')).toHaveTextContent('6')
      expect(screen.getAllByTestId('plot-DualAxes')).toHaveLength(2)
      expect(screen.getByTestId('plot-Bar')).toBeInTheDocument()

      plotState.throwFor = null
      await userEvent.click(byTestId('stats-endings-render-retry'))
      expect(await screen.findByTestId('plot-Pie')).toBeInTheDocument()
    } finally {
      plotState.throwFor = null
    }
  })

  it('refreshes both charts after any write without reload (AC 9)', async () => {
    let afterDelete = false
    const server = startServer({
      statistics: () =>
        jsonResponse(
          afterDelete
            ? {
                ...SCENARIO_ALL,
                winLoss: { ...SCENARIO_ALL.winLoss, includedCount: 3, winRatePercent: '66.7', averageWin: '157.50' },
              }
            : SCENARIO_ALL,
        ),
      weeks: () => jsonResponse(afterDelete ? WEEKS_WITH_EXPIRED : WEEKS),
    })
    const { queryClient } = renderPage('/statistics?range=ALL')
    expect(await screen.findByTestId('stats-win-loss-win-rate')).toHaveTextContent('75.0%')
    await screen.findByTestId('stats-expiration-weeks-total-frozen')

    afterDelete = true
    await refreshAfterChange(queryClient)

    await waitFor(() => {
      expect(byTestId('stats-win-loss-win-rate')).toHaveTextContent('66.7%')
    })
    expect(byTestId('stats-win-loss-average-win')).toHaveTextContent('+157.50')
    await waitFor(() => {
      expect(byTestId('stats-expiration-weeks-total-frozen')).toHaveTextContent('12,500.00')
    })
    // 已过期未处理 first.
    const labels = within(byTestId('stats-expiration-weeks-table')).getAllByTestId('stats-week-label')
    expect(labels.map((cell) => cell.textContent)).toEqual(['已过期未处理', '12-14 ~ 12-20', '01-11 ~ 01-17'])
    expect(row('stats-week-row-expired').getByTestId('stats-week-frozen')).toHaveTextContent('3,000.00')
    expect(server.weeksRequests()).toHaveLength(2)
  })
})

describe('统计 navigation and 全部账户 (FEAT-031, Q272)', () => {
  const JIA: Account = { id: 1, name: '甲账户', brokerNote: null, createdAt: '2026-11-01T14:00:00Z' }
  const YI: Account = { id: 2, name: '乙账户', brokerNote: null, createdAt: '2026-11-02T14:00:00Z' }

  it('has a 统计 entry after 盈亏汇总 that opens the page', async () => {
    startServer({ accounts: [JIA, YI] })
    renderWithProviders(<App />, { route: '/' })

    const pnl = await screen.findByTestId('nav-pnl-summary')
    const statistics = screen.getByTestId('nav-statistics')
    expect(statistics).toHaveTextContent('统计')
    expect(pnl.compareDocumentPosition(statistics) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await userEvent.click(statistics)
    expect(await screen.findByTestId('stats-monthly-realized-total-pnl', {}, { timeout: 10_000 })).toBeInTheDocument()
    expect(byTestId('stats-account-name')).toHaveTextContent('甲账户')
  })

  it('asks for one account in 全部账户 mode without requesting, then shows that account', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    const server = startServer({ accounts: [JIA, YI] })
    renderWithProviders(<App />, { route: '/statistics' })

    expect(
      await screen.findByTestId('all-accounts-placeholder-message', {}, { timeout: 10_000 }),
    ).toHaveTextContent('统计需要选择一个账户')
    expect(byTestId('all-accounts-placeholder-account-1')).toHaveTextContent('甲账户')
    expect(byTestId('all-accounts-placeholder-account-2')).toHaveTextContent('乙账户')
    expect(server.statisticsRequests()).toHaveLength(0)
    expect(server.weeksRequests()).toHaveLength(0)

    await userEvent.click(byTestId('all-accounts-placeholder-account-2'))
    expect(await screen.findByTestId('stats-monthly-realized-total-pnl')).toBeInTheDocument()
    expect(byTestId('stats-account-name')).toHaveTextContent('乙账户')
    expect(server.statisticsRequests().every((request) => request.account === '2')).toBe(true)
  })
})
