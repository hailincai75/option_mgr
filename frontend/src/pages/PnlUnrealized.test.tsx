import { act, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { PnlSummary, PnlUnrealized } from '../api/types'
import { refreshQuotes } from '../components/quote/marketDataRefresh'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import { PnlSummaryPage } from './PnlSummaryPage'

// FEAT-063 scene U (fictional IXQZ, ZEXA, QRTV), account A; every number is the backend's.

const group = (marketValue: string, unrealizedPnl: string, included: number, noQuote: number) => ({
  marketValue,
  unrealizedPnl,
  includedCount: included,
  noQuoteCount: noQuote,
  expiredPendingCount: 0,
})

const UNREALIZED: PnlUnrealized = {
  asOfDate: '2026-12-11',
  option: group('-320.00', '90.00', 1, 1),
  stock: group('5200.00', '200.00', 1, 0),
  total: group('4880.00', '290.00', 2, 1),
  excludedLabel: '1 个持仓无报价，未计入',
  quotesLastSuccessAt: '2026-12-11T15:00:00Z',
  quotesLastSuccessAtLocal: '2026-12-11T10:00:00',
}

const ALL_TIME: PnlSummary = {
  startDate: null,
  endDate: null,
  closedCount: 2,
  realizedPnlTotal: '-30.00',
  option: { closedCount: 1, realizedPnl: '-180.00' },
  stock: { closedCount: 1, realizedPnl: '150.00' },
  bySymbol: [],
  byMonth: [],
  unrealized: UNREALIZED,
  realizedPlusUnrealized: { option: '-90.00', stock: '350.00', total: '260.00' },
}

const DECEMBER: PnlSummary = {
  ...ALL_TIME,
  startDate: '2026-12-01',
  endDate: '2026-12-11',
  closedCount: 1,
  realizedPnlTotal: '-180.00',
  stock: { closedCount: 0, realizedPnl: '0.00' },
  realizedPlusUnrealized: null,
}

const ZERO = group('0.00', '0.00', 0, 0)
const EMPTY: PnlSummary = {
  startDate: null,
  endDate: null,
  closedCount: 0,
  realizedPnlTotal: '0.00',
  option: { closedCount: 0, realizedPnl: '0.00' },
  stock: { closedCount: 0, realizedPnl: '0.00' },
  bySymbol: [],
  byMonth: [],
  unrealized: {
    asOfDate: '2026-12-11',
    option: ZERO,
    stock: ZERO,
    total: ZERO,
    excludedLabel: null,
    quotesLastSuccessAt: null,
    quotesLastSuccessAtLocal: null,
  },
  realizedPlusUnrealized: { option: '0.00', stock: '0.00', total: '0.00' },
}

function serve(answer: (search: URLSearchParams) => PnlSummary) {
  const fetchMock = mockFetch()
  fetchMock.mockImplementation((input) => {
    const url = new URL(typeof input === 'string' ? input : '', 'http://localhost')
    if (url.pathname === '/api/pnl-summary') {
      return Promise.resolve(jsonResponse(answer(url.searchParams)))
    }
    return Promise.reject(new Error(`Unexpected request ${url.pathname}`))
  })
  return fetchMock
}

describe('盈亏汇总页的当前未实现（FEAT-063）', () => {
  it('shows the unrealized line, quote time, 未计入, 已实现 + 当前未实现 and the note (AC 1, 2)', async () => {
    serve(() => ALL_TIME)
    renderWithProviders(<PnlSummaryPage />, { route: '/pnl' })
    const block = await screen.findByTestId('pnl-unrealized')
    expect(screen.getByTestId('pnl-total')).toHaveTextContent('−30.00')

    const title = within(block).getByTestId('pnl-unrealized-title-link')
    expect(title).toHaveTextContent('当前未实现（按当前行情）')
    expect(title).toHaveAttribute('href', '/positions')

    expect(within(block).getByTestId('pnl-unrealized-option')).toHaveTextContent('+90.00')
    expect(within(block).getByTestId('pnl-unrealized-stock')).toHaveTextContent('+200.00')
    expect(within(block).getByTestId('pnl-unrealized-total')).toHaveTextContent('+290.00')
    expect(within(block).getByTestId('pnl-unrealized-line')).toHaveTextContent(
      '期权 未实现 +90.00｜股票 未实现 +200.00｜合计 未实现 +290.00',
    )
    expect(within(block).getByTestId('pnl-unrealized-quote-time')).toHaveTextContent(
      '2026-12-11 10:00',
    )
    expect(within(block).getByTestId('pnl-unrealized-excluded')).toHaveTextContent(
      '1 个持仓无报价，未计入',
    )
    // No 市值 (Q342).
    expect(block).not.toHaveTextContent('市值')

    const option = within(block).getByTestId('pnl-combined-option')
    expect(option).toHaveTextContent('−90.00')
    expect(option.style.color).toBe('rgb(207, 19, 34)')
    expect(within(block).getByTestId('pnl-combined-stock')).toHaveTextContent('+350.00')
    const total = within(block).getByTestId('pnl-combined-total')
    expect(total).toHaveTextContent('+260.00')
    expect(total.style.color).toBe('rgb(56, 158, 13)')
    expect(within(block).getByTestId('pnl-combined')).toHaveTextContent('已实现 + 当前未实现：')
    expect(within(block).queryByTestId('pnl-combined-range-hint')).toBeNull()
    expect(within(block).getByTestId('pnl-unrealized-note')).toHaveTextContent(
      '卖出期权在平仓、作废、被指派 / 行权之前，收到的权利金不计入已实现，而是体现在未实现（权利金 − 当前买回成本）',
    )
  })

  it('with a date range keeps the unrealized line and shows the hint instead of the sums (AC 4)', async () => {
    const fetchMock = serve((search) => (search.has('startDate') ? DECEMBER : ALL_TIME))
    renderWithProviders(<PnlSummaryPage />, {
      route: '/pnl?startDate=2026-12-01&endDate=2026-12-11',
    })
    const block = await screen.findByTestId('pnl-unrealized')
    expect(within(block).getByTestId('pnl-unrealized-total')).toHaveTextContent('+290.00')
    expect(within(block).getByTestId('pnl-combined-range-hint')).toHaveTextContent(
      '合计只在不选日期范围时显示',
    )
    expect(within(block).queryByTestId('pnl-combined')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('an empty account shows 0.00 everywhere, no 未计入 and — for a never-fetched quote time (AC 10)', async () => {
    serve(() => EMPTY)
    renderWithProviders(<PnlSummaryPage />, { route: '/pnl' })
    const block = await screen.findByTestId('pnl-unrealized')
    for (const id of ['pnl-unrealized-option', 'pnl-unrealized-total', 'pnl-combined-total']) {
      expect(within(block).getByTestId(id)).toHaveTextContent(/^0\.00$/)
    }
    expect(within(block).getByTestId('pnl-unrealized-quote-time')).toHaveTextContent('—')
    expect(within(block).queryByTestId('pnl-unrealized-excluded')).toBeNull()
    expect(screen.getByTestId('pnl-empty')).toBeInTheDocument()
  })

  it('reloads after a quote refresh or manual mark change (rule 7)', async () => {
    let calls = 0
    serve(() => {
      calls += 1
      return calls === 1
        ? ALL_TIME
        : {
            ...ALL_TIME,
            unrealized: {
              ...UNREALIZED,
              option: group('-250.00', '160.00', 1, 1),
              total: group('4950.00', '360.00', 2, 1),
            },
            realizedPlusUnrealized: { option: '-20.00', stock: '350.00', total: '330.00' },
          }
    })
    const { queryClient } = renderWithProviders(<PnlSummaryPage />, { route: '/pnl' })
    await screen.findByTestId('pnl-unrealized')
    await act(async () => {
      await refreshQuotes(queryClient)
    })
    await waitFor(() => {
      expect(screen.getByTestId('pnl-unrealized-option')).toHaveTextContent('+160.00')
    })
    expect(screen.getByTestId('pnl-combined-total')).toHaveTextContent('+330.00')
    expect(screen.getByTestId('pnl-total')).toHaveTextContent('−30.00')
  })
})
