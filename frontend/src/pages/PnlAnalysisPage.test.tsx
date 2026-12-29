import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type { Account, PnlSummary } from '../api/types'
import { App } from '../App'
import { refreshQuotes } from '../components/quote/marketDataRefresh'
import { refreshAfterChange } from '../components/trade/tradeFormSupport'
import {
  HISTORY_ALL,
  HISTORY_DEC_10_28,
  monthRow,
  STATISTICS_ALL,
  SUMMARY_ALL,
  SUMMARY_DEC_10_28,
  SUMMARY_EMPTY,
  symbolRow,
} from '../test/pnlFixtures'
import { plotState } from '../test/plotState'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import userEvent from '../test/userEvent'

// The chart library draws on canvas, which jsdom lacks: each chart shows the data it was given.
vi.mock('@ant-design/plots', () => import('../test/plotsMock'))

const JIA: Account = { id: 1, name: '测试甲', brokerNote: null, createdAt: '2026-10-05T14:00:00Z' }
const YI: Account = { id: 2, name: '测试乙', brokerNote: null, createdAt: '2026-12-01T14:00:00Z' }

function failure(status = 500, details: { field: string; message: string }[] = []) {
  return jsonResponse(
    {
      code: status === 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST', message: '服务器错误', status,
      path: '/api', timestamp: '2026-12-29T15:05:00Z', details,
    },
    status,
  )
}

type Respond = (query: URLSearchParams) => Response

const isDecember = (query: URLSearchParams) => query.get('range') === 'CUSTOM'

function startServer({
  summary = (query) => jsonResponse(isDecember(query) ? SUMMARY_DEC_10_28 : SUMMARY_ALL),
  history = (query) => jsonResponse(isDecember(query) ? HISTORY_DEC_10_28 : HISTORY_ALL),
  statistics = () => jsonResponse(STATISTICS_ALL),
}: { summary?: Respond; history?: Respond; statistics?: Respond } = {}) {
  /** Requests of the three endpoints: "<endpoint> <account> <query>". */
  const requests: string[] = []
  mockFetch({ accounts: false }).mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const parsed = new URL(url, 'http://localhost')
    if (parsed.pathname === '/api/accounts') return Promise.resolve(jsonResponse([JIA, YI]))
    const respond = {
      '/api/pnl-summary': summary,
      '/api/account-value-history': history,
      '/api/statistics': statistics,
    }[parsed.pathname]
    if (respond === undefined) return Promise.resolve(failure(404))
    const headers = (init?.headers ?? {}) as Record<string, string>
    requests.push(`${parsed.pathname.slice(5)} ${headers['X-Account-Id'] ?? ''} ${parsed.search}`)
    return Promise.resolve(respond(parsed.searchParams))
  })
  return requests
}

function Probe() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <span data-testid="location">{location.pathname + location.search}</span>
      <button type="button" onClick={() => void navigate(-1)}>
        browser-back
      </button>
    </>
  )
}

function open(route = '/pnl-analysis') {
  return renderWithProviders(
    <>
      <App />
      <Probe />
    </>,
    { route },
  )
}

const byTestId = (id: string) => screen.getByTestId(id)
const click = (id: string) => userEvent.click(byTestId(id))
const text = (id: string) => byTestId(id).textContent
const at = (url: string) =>
  waitFor(() => {
    expect(text('location')).toBe(`/pnl-analysis${url}`)
  })
const cells = (testId: string) =>
  screen.getAllByTestId(testId).map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent))
const plotted = (id: string, chart: string) =>
  JSON.parse(within(byTestId(id)).getByTestId(`plot-${chart}`).dataset.rows ?? '[]') as Record<string, unknown>[]

const CUSTOM = 'range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28'

describe('盈亏分析 page (FEAT-069)', () => {
  it('replaces the three menu entries and opens 总览 with 全部 (AC 1)', async () => {
    const requests = startServer()
    open('/no-such-page')
    await userEvent.click(await screen.findByTestId('nav-pnl-analysis'))
    expect(await screen.findByTestId('perf-total-value')).toHaveTextContent('20,042.75')
    for (const id of ['nav-pnl-summary', 'nav-statistics', 'nav-performance']) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument()
    }
    expect(document.querySelector('.ant-menu-item-selected')).toHaveTextContent('盈亏分析')
    expect(text('perf-header')).toBe('账户 测试甲 · 截至 2026-12-29（美东） · 范围 全部时间')
    expect(byTestId('perf-range-ALL').closest('label')).toHaveClass('ant-radio-button-wrapper-checked')
    expect(byTestId('performance-page')).toBeInTheDocument()

    expect(text('perf-total-value-note')).toBe('2026-12-28 收盘')
    expect(text('perf-net-invested')).toBe('20,000.00')
    expect(text('perf-cumulative-pnl')).toBe('+82.75')
    expect(byTestId('perf-cumulative-pnl')).toHaveStyle({ color: '#389e0d' })
    expect(text('perf-cumulative-pnl-note')).toBe('从第一条记录起，按行情 2026-12-29 10:05')
    expect(text('perf-range-pnl')).toBe('+42.75')
    expect(text('perf-cards-note')).toBe('总值、净投入和区间盈亏按收盘价，累计盈亏按最新行情，盘中不能直接相减。')
    expect(cells('pnl-composition-row-option')).toEqual([['期权', '+18.40', '−10.65', '+7.75']])
    expect(cells('pnl-composition-row-stock')).toEqual([['股票', '0.00', '+100.00', '+100.00']])
    expect(cells('pnl-composition-row-before-fees')).toEqual([['扣除费用前', '+18.40', '+89.35', '+107.75']])
    expect(cells('pnl-composition-row-account-fees')).toEqual([['费用', '—', '—', '−25.00']])
    expect(cells('pnl-composition-row-total')).toEqual([['合计', '+18.40', '+89.35', '+82.75']])
    expect(byTestId('pnl-unrealized-title-link')).toHaveAttribute('href', '/positions')
    expect(text('pnl-unrealized-quote-time')).toBe('2026-12-29 10:05')
    expect(byTestId('pnl-unrealized-note')).toHaveTextContent('体现在未实现（权利金 − 当前买回成本）')
    // The fees are already in the table.
    expect(screen.queryByTestId('pnl-account-fees-line')).not.toBeInTheDocument()
    expect(screen.queryByTestId('pnl-unrealized-excluded')).not.toBeInTheDocument()
    expect(requests.toSorted()).toEqual(['account-value-history 1 ?range=ALL', 'pnl-summary 1 ?range=ALL'])
  })

  it('shows 已实现 without another request (AC 2)', async () => {
    const requests = startServer()
    open()
    await screen.findByTestId('perf-total-value')
    await screen.findByTestId('perf-cumulative-pnl')
    await click('pnl-tab-realized')
    await at('?tab=realized')

    expect(text('pnl-total-line')).toBe('共 2 笔，已实现盈亏合计 +18.40')
    expect(text('pnl-total-breakdown')).toBe('期权 2 笔 +18.40 · 股票 0 笔 0.00')
    expect(plotted('stats-monthly-realized', 'Column').map(({ month, pnl, text: tip }) => [month, pnl, tip])).toEqual([
      ['2026-10', 98.7, '+98.70（1 笔）'],
      ['2026-11', 0, '0.00（0 笔）'],
      ['2026-12', -80.3, '−80.30（1 笔）'],
    ])
    expect(cells('pnl-month-row')).toEqual([
      ['2026-12', '1', '−80.30', '—', '−80.30'],
      ['2026-10', '1', '+98.70', '—', '+98.70'],
    ])
    expect(plotted('stats-by-symbol', 'Bar').map(({ symbol }) => symbol)).toEqual(['ZEXA', 'QRTV'])
    expect(cells('pnl-symbol-row')).toEqual([
      ['ZEXA', '1', '+98.70', '—', '+98.70'],
      ['QRTV', '1', '−80.30', '—', '−80.30'],
    ])
    expect(cells('pnl-month-total-row')).toEqual([['合计', '2', '+18.40', '—', '+18.40']])
    expect(cells('pnl-symbol-total-row')).toEqual([['合计', '2', '+18.40', '—', '+18.40']])
    expect(screen.getAllByTestId('pnl-month-link').map((link) => link.getAttribute('href'))).toEqual([
      '/closed?startDate=2026-12-01&endDate=2026-12-31',
      '/closed?startDate=2026-10-01&endDate=2026-10-31',
    ])
    expect(byTestId('pnl-note')).toHaveTextContent('账户费用、股息和利息（见总览）')
    expect(screen.queryByTestId('performance-page')).not.toBeInTheDocument()
    expect(byTestId('pnl-page')).not.toHaveTextContent('未实现')
    expect(byTestId('pnl-page')).not.toHaveTextContent('25.00')
    expect(requests).toHaveLength(2)
  })

  it('shows 交易分析 from its own request only (AC 3)', async () => {
    const requests = startServer()
    open('/pnl-analysis?tab=trades')
    expect(await screen.findByTestId('stats-win-loss-win-rate')).toHaveTextContent('50.0%')
    expect(requests).toEqual(['statistics 1 ?range=ALL'])
    expect(text('perf-header')).toBe('账户 测试甲 · 截至 2026-12-29（美东） · 范围 全部时间')
    expect(text('stats-win-loss-included')).toBe('2')
    expect(text('stats-win-loss-average-win')).toBe('+98.70')
    expect(text('stats-win-loss-average-loss')).toBe('−80.30')
    expect(text('stats-win-loss-ratio')).toBe('1.23')
    expect(byTestId('stats-win-loss-note')).toHaveTextContent('指派 / 行权的期权行按盈亏正负计入')
    expect(text('stats-monthly-premium-total-line')).toBe('共 5 笔，收到 419.05，付出 251.30，净额 +167.75')
    expect(cells('stats-monthly-premium-row-2026-12')).toEqual([['2026-12', '3', '269.70', '200.65', '+69.05']])
    expect(cells('stats-endings-row-CLOSE')).toEqual([['平仓', '2', '2', '100.0%']])
    expect(text('stats-histogram-bin-width')).toBe('100')
    expect(cells('stats-histogram-row--100')).toEqual([['[−100, 0)', '1']])
    for (const id of ['stats-by-symbol', 'stats-monthly-realized', 'stats-expiration-weeks']) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument()
    }
  })

  it('shares the range, keeps it in the URL and goes back step by step (AC 4)', async () => {
    const requests = startServer()
    open()
    await screen.findByTestId('perf-total-value')
    await click('perf-range-CUSTOM')
    // Filled with the current dates; nothing changes before 查询.
    expect(byTestId('perf-start-date')).toHaveValue('2026-10-05')
    expect(byTestId('perf-end-date')).toHaveValue('2026-12-29')
    await at('')
    fireEvent.change(byTestId('perf-start-date'), { target: { value: '2026-12-10' } })
    fireEvent.change(byTestId('perf-end-date'), { target: { value: '2026-12-28' } })
    await click('perf-custom-submit')
    await at(`?${CUSTOM}`)
    await waitFor(() => {
      expect(text('perf-range-pnl')).toBe('+24.35')
    })
    expect(text('stats-effective-range')).toBe('2026-12-10 ~ 2026-12-28')
    expect(text('perf-cumulative-pnl')).toBe('+82.75')
    expect(text('pnl-account-fees-line')).toBe('所选范围内的账户费用 −25.00')
    await click('perf-breakdown-toggle')
    await at(`?${CUSTOM}&breakdown=1`)
    expect(byTestId('perf-breakdown-realized-tab-note')).toHaveTextContent('"已实现" tab 含开始日当天')

    await click('pnl-tab-realized')
    await at(`?${CUSTOM}&breakdown=1&tab=realized`)
    expect(text('pnl-total-line')).toBe('共 1 笔，已实现盈亏合计 −80.30')
    expect(byTestId('pnl-symbol-link')).toHaveAttribute('href', '/closed?symbol=QRTV&startDate=2026-12-10&endDate=2026-12-28')
    expect(byTestId('perf-start-date')).toHaveValue('2026-12-10')
    expect(requests.filter((request) => request.startsWith('pnl-summary'))).toEqual([
      'pnl-summary 1 ?range=ALL',
      `pnl-summary 1 ?${CUSTOM}`,
    ])

    await userEvent.click(screen.getByText('browser-back'))
    // The breakdown did not add a step of its own.
    await at(`?${CUSTOM}&breakdown=1`)
    expect(byTestId('perf-breakdown')).toBeInTheDocument()
    await userEvent.click(screen.getByText('browser-back'))
    await at('')
    expect(screen.queryByTestId('perf-custom-form')).not.toBeInTheDocument()
  })

  // BUG-012: both clicks come before the first one is rendered.
  it.each<[string, string[], string]>([
    ['range, tab', ['perf-range-ALL', 'pnl-tab-realized'], '?range=ALL&breakdown=1&tab=realized'],
    ['tab, range', ['pnl-tab-realized', 'perf-range-ALL'], '?range=ALL&breakdown=1&tab=realized'],
    ['range, breakdown', ['perf-range-ALL', 'perf-breakdown-toggle'], '?range=ALL'],
    ['breakdown, range', ['perf-breakdown-toggle', 'perf-range-ALL'], '?range=ALL'],
    ['menu, tab', ['nav-pnl-analysis', 'pnl-tab-realized'], '?tab=realized'],
    ['tab and back', ['pnl-tab-realized', 'pnl-tab-overview'], `?${CUSTOM}&breakdown=1&tab=overview`],
    ['range and another', ['perf-range-ALL', 'perf-range-THIS_YEAR'], '?range=THIS_YEAR&breakdown=1'],
  ])('keeps both of two fast clicks: %s', async (_name, ids, expected) => {
    startServer()
    open(`/pnl-analysis?${CUSTOM}&breakdown=1`)
    await screen.findByTestId('perf-breakdown-toggle')
    act(() => {
      for (const id of ids) byTestId(id).click()
    })
    await at(expected)
  })

  it('a range and back before rendering; each click is one step in the history', async () => {
    startServer()
    open('/pnl-analysis?range=THIS_YEAR')
    await screen.findByTestId('perf-breakdown-toggle')
    act(() => {
      for (const id of ['perf-range-ALL', 'perf-range-THIS_YEAR', 'perf-range-THIS_YEAR', 'perf-breakdown-toggle']) {
        byTestId(id).click()
      }
    })
    await at('?range=THIS_YEAR&breakdown=1')
    await userEvent.click(screen.getByText('browser-back'))
    await at('?range=ALL')
    await userEvent.click(screen.getByText('browser-back'))
    await at('?range=THIS_YEAR')
    // A click right after going back starts from the page gone back to.
    await click('perf-range-ALL')
    await at('?range=ALL')
    act(() => {
      screen.getByText('browser-back').click()
      byTestId('pnl-tab-realized').click()
    })
    await at('?range=THIS_YEAR&tab=realized')
  })

  it('requests one end of a custom range (AC 6) and closes an unused 自定义 again', async () => {
    const requests = startServer()
    open('/pnl-analysis?tab=realized')
    await screen.findByTestId('pnl-total-line')
    await click('perf-range-CUSTOM')
    fireEvent.change(byTestId('perf-start-date'), { target: { value: '2026-12-01' } })
    fireEvent.change(byTestId('perf-end-date'), { target: { value: '' } })
    await click('perf-custom-submit')
    await at('?tab=realized&range=CUSTOM&startDate=2026-12-01')
    expect(requests.at(-1)).toBe('pnl-summary 1 ?range=CUSTOM&startDate=2026-12-01')

    await click('perf-range-THIS_YEAR')
    await at('?tab=realized&range=THIS_YEAR')
    await click('perf-range-CUSTOM')
    await click('perf-range-THIS_YEAR')
    expect(screen.queryByTestId('perf-custom-form')).not.toBeInTheDocument()
    await at('?tab=realized&range=THIS_YEAR')
  })

  it.each([
    ['tab=overview&range=CUSTOM&startDate=2026-12-28&endDate=2026-12-10', 'perf-end-date-error', '开始日期不能晚于结束日期'],
    ['tab=realized&range=CUSTOM', 'perf-start-date-error', '自定义范围至少要填开始日期或结束日期'],
    ['tab=trades&range=WEEK', 'perf-range-error', '范围只能是'],
  ])('reports %s without requesting (AC 6)', async (search, testId, message) => {
    const requests = startServer()
    open(`/pnl-analysis?${search}`)
    expect(await screen.findByTestId(testId)).toHaveTextContent(message)
    expect(byTestId('perf-invalid')).toBeInTheDocument()
    expect(requests).toHaveLength(0)
  })

  it("shows the backend's field errors", async () => {
    startServer({ summary: () => failure(400, [{ field: 'startDate', message: '日期格式不正确（YYYY-MM-DD）' }]) })
    open('/pnl-analysis?tab=realized&range=CUSTOM&startDate=2026-02-30')
    expect(await screen.findByTestId('perf-start-date-error')).toHaveTextContent('日期格式不正确')
    expect(byTestId('perf-invalid')).toBeInTheDocument()
  })

  it.each([
    ['/pnl-summary?startDate=2026-12-01', '?tab=realized&range=CUSTOM&startDate=2026-12-01', 'pnl-total-line'],
    ['/statistics', '?tab=trades&range=ALL', 'stats-win-loss-win-rate'],
    [`/performance?${CUSTOM}&breakdown=1`, `?tab=overview&${CUSTOM}&breakdown=1`, 'perf-breakdown-source-table'],
  ])('redirects %s (AC 7)', async (old, expected, testId) => {
    startServer()
    open(old)
    expect(await screen.findByTestId(testId)).toBeInTheDocument()
    await at(expected)
  })

  it('全部账户: 交易分析 asks for an account without requesting, then keeps tab and range (AC 8)', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    const requests = startServer()
    open('/pnl-analysis?tab=trades&range=LAST_12_MONTHS')
    expect(await screen.findByTestId('all-accounts-placeholder-message')).toHaveTextContent('交易分析需要选择一个账户')
    expect(text('perf-header')).toBe('账户 全部账户 · 范围 近 12 个月')
    expect(requests).toHaveLength(0)

    await click('all-accounts-placeholder-account-1')
    expect(await screen.findByTestId('stats-win-loss-win-rate')).toHaveTextContent('50.0%')
    expect(text('perf-account-name')).toBe('测试甲')
    await at('?tab=trades&range=LAST_12_MONTHS')
    expect(requests).toEqual(['statistics 1 ?range=LAST_12_MONTHS'])
  })

  it('全部账户: 总览 and 已实现 use the merged figures', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    const requests = startServer()
    open()
    expect(await screen.findByTestId('perf-total-value')).toBeInTheDocument()
    await click('pnl-tab-realized')
    expect(byTestId('pnl-by-month')).toBeInTheDocument()
    expect(requests.toSorted()).toEqual(['account-value-history ALL ?range=ALL', 'pnl-summary ALL ?range=ALL'])
  })

  it('updates after a quote refresh and after a write (AC 10)', async () => {
    let pnl = '82.75'
    const requests = startServer({
      summary: () =>
        jsonResponse({
          ...SUMMARY_ALL,
          allTime: { ...SUMMARY_ALL.allTime, total: { ...SUMMARY_ALL.allTime.total, pnl } },
        } satisfies PnlSummary),
    })
    const { queryClient } = open()
    await screen.findByTestId('perf-cumulative-pnl')
    pnl = '92.75'
    await act(() => refreshQuotes(queryClient))
    await waitFor(() => {
      expect(text('perf-cumulative-pnl')).toBe('+92.75')
    })
    expect(text('pnl-combined-total')).toBe('+92.75')
    expect(requests).toHaveLength(4)
    await click('pnl-tab-trades')
    await screen.findByTestId('stats-win-loss-win-rate')
    await act(() => refreshAfterChange(queryClient))
    // Only the shown tab reloads.
    expect(requests.slice(4)).toEqual(['statistics 1 ?range=ALL', 'statistics 1 ?range=ALL'])
  })
})

describe('总览: each part fails on its own', () => {
  it('without the closes the cumulative P&L still shows, and the other way round', async () => {
    let failing: 'history' | 'summary' | null = 'history'
    startServer({
      history: () => (failing === 'history' ? failure() : jsonResponse(HISTORY_ALL)),
      summary: () => (failing === 'summary' ? failure() : jsonResponse(SUMMARY_ALL)),
    })
    const first = open()
    expect(await screen.findByTestId('perf-error')).toHaveTextContent('服务器错误')
    expect(await screen.findByTestId('perf-cumulative-pnl')).toHaveTextContent('+82.75')
    expect(text('perf-total-value')).toBe('—')
    expect(text('perf-range-pnl')).toBe('—')
    expect(screen.queryByTestId('perf-note')).not.toBeInTheDocument()
    failing = null
    await click('perf-retry')
    expect(await screen.findByTestId('perf-note')).toBeInTheDocument()
    expect(text('perf-total-value')).toBe('20,042.75')
    first.unmount()

    failing = 'summary'
    open()
    expect(await screen.findByTestId('pnl-error')).toHaveTextContent('服务器错误')
    expect(await screen.findByTestId('perf-total-value')).toHaveTextContent('20,042.75')
    expect(text('perf-cumulative-pnl')).toBe('—')
    failing = null
    await click('pnl-retry')
    expect(await screen.findByTestId('pnl-composition-table')).toBeInTheDocument()
  })

  it('shows the holdings without a quote on the card and under the table', async () => {
    startServer({
      summary: () =>
        jsonResponse({ ...SUMMARY_ALL, unrealized: { ...SUMMARY_ALL.unrealized, excludedLabel: '1 个持仓无报价，未计入' } }),
    })
    open()
    expect(await screen.findByTestId('perf-cumulative-pnl-excluded')).toHaveTextContent('1 个持仓无报价，未计入')
    expect(text('pnl-unrealized-excluded')).toBe('1 个持仓无报价，未计入')
  })

  it('a new account: zeros, no fee rows, — for the quote time and the closes', async () => {
    startServer({
      summary: () => jsonResponse(SUMMARY_EMPTY),
      history: () =>
        jsonResponse({
          ...HISTORY_ALL,
          firstValuedDate: null,
          summary: {
            valuedCount: 0, estimatedCount: 0, gapCount: 0, latest: null,
            rangePnl: null, rangePnlFromDate: null, rangePnlToDate: null, breakdown: null,
          },
          points: [],
        }),
    })
    open()
    expect(await screen.findByTestId('perf-empty')).toHaveTextContent('还没有收盘记录')
    expect(await screen.findByTestId('perf-cumulative-pnl')).toHaveTextContent(/^0\.00$/)
    expect(text('perf-total-value')).toBe('—')
    expect(text('perf-cumulative-pnl-note')).toBe('从第一条记录起，按行情 —')
    expect(text('pnl-unrealized-quote-time')).toBe('—')
    expect(screen.queryByTestId('pnl-composition-row-before-fees')).not.toBeInTheDocument()
    expect(screen.queryByTestId('pnl-composition-row-account-fees')).not.toBeInTheDocument()

    await click('pnl-tab-realized')
    expect(text('pnl-empty')).toBe('所选范围内没有平仓记录')
    expect(text('pnl-total-line')).toBe('共 0 笔，已实现盈亏合计 0.00')
    expect(screen.queryByTestId('pnl-by-month')).not.toBeInTheDocument()
  })
})

describe('已实现: details', () => {
  it('shows options and stocks in their own columns, in the order of the backend', async () => {
    const stockOnly = { closedCount: 1, realizedPnl: '-20.00' }
    const none = { closedCount: 0, realizedPnl: '0.00' }
    startServer({
      summary: () =>
        jsonResponse({
          ...SUMMARY_ALL,
          // Totals are the backend's, not the sum of the rows.
          closedCount: 99,
          realizedPnlTotal: '1.23',
          symbolRanking: [
            symbolRow('ZEXA', 1, '-20.00'),
            { symbol: 'IXQZ', ...stockOnly, option: none, stock: stockOnly },
          ],
          byMonth: [monthRow('2026-10', 1, '98.70')],
        }),
    })
    open('/pnl-analysis?tab=realized')
    await screen.findByTestId('pnl-total-line')
    expect(cells('pnl-symbol-row')).toEqual([
      ['ZEXA', '1', '−20.00', '—', '−20.00'],
      ['IXQZ', '1', '—', '−20.00', '−20.00'],
    ])
    expect(plotted('stats-by-symbol', 'Bar')[1]).toMatchObject({ optionText: '—', stockText: '−20.00（1 笔）' })
    expect(text('pnl-symbol-total-count')).toBe('99')
    expect(text('pnl-month-total-pnl')).toBe('+1.23')
  })

  it('retries after an error', async () => {
    let fail = true
    startServer({ summary: () => (fail ? failure() : jsonResponse(SUMMARY_ALL)) })
    open('/pnl-analysis?tab=realized')
    expect(await screen.findByTestId('pnl-error')).toHaveTextContent('服务器错误')
    fail = false
    await click('pnl-retry')
    expect(await screen.findByTestId('pnl-total-line')).toHaveTextContent('+18.40')
  })

  it('reports a backend that does not know the range instead of showing the wrong dates', async () => {
    const old: Partial<PnlSummary> = { ...SUMMARY_ALL }
    delete old.period
    delete old.allTime
    delete old.monthSeries
    delete old.symbolRanking
    startServer({ summary: () => jsonResponse(old) })
    open('/pnl-analysis?range=THIS_YEAR')
    expect(await screen.findByTestId('pnl-error')).toHaveTextContent('后端版本较旧，不支持所选范围，请重启后端')
    expect(await screen.findByTestId('perf-total-value')).toHaveTextContent('20,042.75')
    await click('pnl-tab-realized')
    expect(await screen.findByTestId('pnl-error')).toBeInTheDocument()
  })
})

describe('交易分析: details', () => {
  it('shows the empty states', async () => {
    startServer({
      statistics: () =>
        jsonResponse({
          ...STATISTICS_ALL,
          monthlyPremium: { tradeCount: 0, received: '0.00', paid: '0.00', net: '0.00', months: [] },
          winLoss: {
            ...STATISTICS_ALL.winLoss,
            includedCount: 0, winCount: 0, lossCount: 0, winRatePercent: null, averageWin: null,
            averageLoss: null, winLossRatio: null, largestWin: null, largestLoss: null,
            histogram: { binWidth: null, bins: [] },
          },
          endings: { ...STATISTICS_ALL.endings, totalContracts: 0, totalCount: 0 },
        }),
    })
    open('/pnl-analysis?tab=trades')
    for (const id of ['stats-win-loss', 'stats-monthly-premium', 'stats-endings']) {
      expect(await screen.findByTestId(`${id}-empty`)).toHaveTextContent('所选范围内没有记录')
    }
    for (const id of ['win-rate', 'average-win', 'average-loss', 'ratio', 'largest-win']) {
      expect(text(`stats-win-loss-${id}`)).toBe('—')
    }
  })

  it('fails and retries as one', async () => {
    let fail = true
    const requests = startServer({ statistics: () => (fail ? failure() : jsonResponse(STATISTICS_ALL)) })
    open('/pnl-analysis?tab=trades')
    for (const id of ['stats-win-loss', 'stats-monthly-premium', 'stats-endings']) {
      expect(await screen.findByTestId(`${id}-error`)).toHaveTextContent('服务器错误')
    }
    fail = false
    await click('stats-endings-retry')
    expect(await screen.findByTestId('stats-win-loss-win-rate')).toHaveTextContent('50.0%')
    expect(requests).toHaveLength(2)
  })

  it('keeps the other charts when one fails to render', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    plotState.throwFor = 'Pie'
    try {
      startServer()
      open('/pnl-analysis?tab=trades')
      expect(await screen.findByTestId('stats-endings-render-error')).toHaveTextContent('Pie failed')
      expect(text('stats-endings-total-contracts')).toBe('2')
      expect(byTestId('plot-DualAxes')).toBeInTheDocument()
      plotState.throwFor = null
      await click('stats-endings-render-retry')
      expect(await screen.findByTestId('plot-Pie')).toBeInTheDocument()
    } finally {
      plotState.throwFor = null
    }
  })
})
