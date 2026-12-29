import { act, screen, waitFor, within } from '@testing-library/react'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type { Account, StatisticsExpirationWeeksResponse } from '../api/types'
import { refreshAfterChange } from '../components/trade/tradeFormSupport'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import userEvent from '../test/userEvent'
import { PositionsPage } from './PositionsPage'

// The chart library draws on canvas, which jsdom lacks.
vi.mock('@ant-design/plots', () => import('../test/plotsMock'))

// FEAT-031 scenario S (fictional), chart F; on the positions page since FEAT-069.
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
const WITH_EXPIRED: StatisticsExpirationWeeksResponse = {
  ...WEEKS,
  positionCount: 4,
  contracts: 5,
  frozenTotal: '12500.00',
  expiredUnprocessed: { positionCount: 1, contracts: 1, frozen: '3000.00' },
}
const ACCOUNTS: Account[] = [
  { id: 1, name: '测试甲', brokerNote: null, createdAt: '2026-11-01T14:00:00Z' },
  { id: 2, name: '测试乙', brokerNote: null, createdAt: '2026-11-01T14:00:00Z' },
]

function startServer(weeks: () => Response = () => jsonResponse(WEEKS)) {
  const state = { weeksRequests: 0 }
  mockFetch({ accounts: false }).mockImplementation((input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url === '/api/accounts') return Promise.resolve(jsonResponse(ACCOUNTS))
    if (url === '/api/option-positions') {
      return Promise.resolve(jsonResponse({ asOfDate: '2026-11-24', positionCount: 0, frozenTotal: '0.00', positions: [] }))
    }
    if (url === '/api/statistics/expiration-weeks') {
      state.weeksRequests += 1
      return Promise.resolve(weeks())
    }
    return Promise.resolve(jsonResponse({}, 404))
  })
  return state
}

const byTestId = (id: string) => screen.getByTestId(id)

async function open(route = '/positions') {
  const result = renderWithProviders(<PositionsPage />, { route })
  await screen.findByTestId('positions-summary')
  return result
}

describe('持仓页的到期周图 (FEAT-069)', () => {
  it('is collapsed below the option positions and requested when opened (AC 9)', async () => {
    const state = startServer()
    await open()
    const section = byTestId('stats-expiration-weeks')
    expect(byTestId('positions-page').compareDocumentPosition(section)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(state.weeksRequests).toBe(0)

    await userEvent.click(byTestId('stats-expiration-weeks-toggle'))
    expect(await screen.findByTestId('stats-expiration-weeks-total-frozen')).toHaveTextContent('9,500.00')
    expect(byTestId('stats-expiration-weeks-total-positions')).toHaveTextContent('3')
    expect(byTestId('stats-expiration-weeks-total-contracts')).toHaveTextContent('4')
    const row = within(byTestId('stats-week-row-2026-12-14'))
    expect(row.getByTestId('stats-week-label')).toHaveTextContent('12-14 ~ 12-20')
    expect(row.getByTestId('stats-week-positions')).toHaveTextContent('2')
    expect(row.getByTestId('stats-week-frozen')).toHaveTextContent('4,500.00')
    expect(byTestId('plot-Column')).toBeInTheDocument()

    await userEvent.click(byTestId('positions-expiry-filter-7'))
    expect(byTestId('stats-expiration-weeks-total-frozen')).toHaveTextContent('9,500.00')
    expect(state.weeksRequests).toBe(1)
  })

  it('follows a write, 已过期未处理 first', async () => {
    let after = false
    startServer(() => jsonResponse(after ? WITH_EXPIRED : WEEKS))
    const { queryClient } = await open()
    await userEvent.click(byTestId('stats-expiration-weeks-toggle'))
    await screen.findByTestId('stats-expiration-weeks-total-frozen')
    after = true
    await act(() => refreshAfterChange(queryClient))
    await waitFor(() => {
      expect(byTestId('stats-expiration-weeks-total-frozen')).toHaveTextContent('12,500.00')
    })
    expect(screen.getAllByTestId('stats-week-label').map((cell) => cell.textContent)).toEqual([
      '已过期未处理', '12-14 ~ 12-20', '01-11 ~ 01-17',
    ])
    expect(within(byTestId('stats-week-row-expired')).getByTestId('stats-week-frozen')).toHaveTextContent('3,000.00')
  })

  it('shows its own error, then the empty text', async () => {
    let fail = true
    startServer(() =>
      fail
        ? jsonResponse({ code: 'INTERNAL_ERROR', message: '服务器错误', status: 500, path: '', timestamp: '', details: [] }, 500)
        : jsonResponse({ ...WEEKS, positionCount: 0, contracts: 0, frozenTotal: '0.00', weeks: [] }),
    )
    await open()
    await userEvent.click(byTestId('stats-expiration-weeks-toggle'))
    expect(await screen.findByTestId('stats-expiration-weeks-error')).toHaveTextContent('服务器错误')
    expect(byTestId('positions-summary')).toBeInTheDocument()
    fail = false
    await userEvent.click(byTestId('stats-expiration-weeks-retry'))
    expect(await screen.findByTestId('stats-expiration-weeks-empty')).toHaveTextContent('当前没有期权持仓')
  })

  it('asks for an account in 全部账户 mode without requesting (Q366)', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    const state = startServer()
    await open()
    await userEvent.click(byTestId('stats-expiration-weeks-toggle'))
    expect(await screen.findByTestId('stats-expiration-weeks-needs-account')).toHaveTextContent('选择一个账户后查看')
    expect(state.weeksRequests).toBe(0)
  })
})
