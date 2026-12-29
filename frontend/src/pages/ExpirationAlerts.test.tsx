import { act, screen, waitFor, within } from '@testing-library/react'
import { focusManager } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import { App } from '../App'
import { expirationAlertQueryKeys } from '../api/expirationAlerts'
import type { ExpirationAlertsResponse } from '../api/types'
import { ALERTS_EMPTY, ALERTS_NOTE } from '../components/alerts/ExpirationAlertsCard'
import { ALERTS_POLL_MS } from '../components/alerts/useExpirationAlerts'
import { alertRow, alertsResponse, N1, N6, N7, SCENE_D } from '../test/alertFixtures'
import { homeResponse } from '../test/homeFixtures'
import { DEFAULT_ACCOUNTS, jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import userEvent from '../test/userEvent'

/** `current.alerts = null` makes the alerts request fail. */
function serve(alerts: ExpirationAlertsResponse | null, options?: { accounts: boolean }) {
  const current = { alerts }
  const requests: (string | null)[] = []
  mockFetch({ ...options, expirationAlerts: false }).mockImplementation((input, init) => {
    const url = input as string
    if (url === '/api/accounts') {
      return Promise.resolve(
        jsonResponse([...DEFAULT_ACCOUNTS, { ...DEFAULT_ACCOUNTS[0], id: 2, name: '乙' }]),
      )
    }
    if (url !== '/api/expiration-alerts') return homeResponse(url)
    requests.push(new Headers(init?.headers).get('X-Account-Id'))
    return Promise.resolve(
      current.alerts === null
        ? jsonResponse(
            {
              code: 'INTERNAL_ERROR',
              message: 'Internal server error',
              status: 500,
              path: url,
              timestamp: '2026-12-28T16:05:00Z',
              details: [],
            },
            500,
          )
        : jsonResponse(current.alerts),
    )
  })
  return { current, requests }
}

function Location() {
  const { pathname, search } = useLocation()
  return <div data-testid="location">{pathname + search}</div>
}

function open(route = '/') {
  return renderWithProviders(
    <>
      <App />
      <Location />
    </>,
    { route },
  )
}

const contracts = (testId: string) =>
  within(screen.getByTestId(testId))
    .getAllByTestId('expiration-alert-row')
    .map((row) => row.dataset.contract)

function rowOf(contract: string): HTMLElement {
  const row = screen
    .getAllByTestId('expiration-alert-row')
    .find((candidate) => candidate.dataset.contract === contract)
  if (row === undefined) throw new Error(`no row ${contract}`)
  return row
}

const cell = (contract: string, testId: string) =>
  within(rowOf(contract)).getByTestId(testId).textContent

const tags = (contract: string) =>
  within(rowOf(contract))
    .queryAllByTestId('expiration-alert-tag')
    .map((tag) => tag.textContent)

afterEach(() => {
  vi.useRealTimers()
  focusManager.setFocused(undefined)
})

describe('到期与指派提醒 card (FEAT-065)', () => {
  it('shows both groups in backend order with the backend texts (acceptance 1, 2)', async () => {
    const { requests } = serve(SCENE_D)
    open()
    expect(await screen.findByTestId('expiration-alerts-attention-title')).toHaveTextContent('需关注（4）')
    expect(screen.getByTestId('expiration-alerts-upcoming-title')).toHaveTextContent('7 天内到期（2）')
    expect(contracts('expiration-alerts-attention')).toEqual([
      'IXQZ 2026-12-24 20 P',
      'ZEXA 2026-12-31 48.5 C',
      'ZEXA 2026-12-31 50 P',
      'QRTV 2027-01-15 35 P',
    ])
    expect(contracts('expiration-alerts-upcoming')).toEqual([
      'QRTV 2026-12-31 32 C',
      'QRTV 2027-01-04 30 P',
    ])
    expect(screen.queryByTestId('expiration-alerts-unjudged')).toBeNull()
    expect(screen.queryByTestId('expiration-alerts-empty')).toBeNull()
    expect(screen.queryByTestId('expiration-alert-account')).toBeNull()
    expect(screen.getByTestId('expiration-alerts-note').textContent).toBe(ALERTS_NOTE)
    expect(within(screen.getByTestId('expiration-alerts')).queryByRole('button')).toBeNull()

    const n2 = 'ZEXA 2026-12-31 48.5 C'
    expect(cell(n2, 'expiration-alert-status')).toBe('3 天后到期（3 个交易日）')
    expect(cell(n2, 'expiration-alert-moneyness')).toBe('价外 0.50（1.03%）')
    expect(cell(n2, 'expiration-alert-quote')).toBe('ZEXA 48.00（12-28 10:45）')
    expect(cell(n2, 'expiration-alert-settlement')).toBe('若被指派：交出 100 股')
    expect(tags(n2)).toEqual(['接近行权价', '已覆盖 100 股'])
    expect(cell('QRTV 2027-01-04 30 P', 'expiration-alert-contracts')).toBe('2 张')
    const n4 = 'QRTV 2026-12-31 32 C'
    expect(cell(n4, 'expiration-alert-direction')).toBe('多头')
    expect(cell(n4, 'expiration-alert-settlement-note')).toBe('到期时价内通常会被自动行权')

    const n6 = within(rowOf('IXQZ 2026-12-24 20 P'))
    expect(n6.getByTestId('expiration-alert-status')).toHaveTextContent('已过期 4 天，待处理')
    for (const id of ['moneyness', 'quote', 'settlement']) {
      expect(n6.queryByTestId(`expiration-alert-${id}`)).toBeNull()
    }

    // The badge and the card share one request.
    expect(screen.getByTestId('nav-alerts-badge').textContent).toBe('4')
    expect(requests).toEqual(['1'])
  })

  it.each([
    ['IXQZ 2026-12-24 20 P', '/positions?expiry=expired'],
    ['ZEXA 2026-12-28 45 P', '/positions?expiry=today'],
    ['ZEXA 2026-12-31 50 P', '/positions?expiry=7'],
    ['QRTV 2027-01-15 35 P', '/positions'],
  ])('a click on %s opens %s', async (contract, url) => {
    serve(alertsResponse([...SCENE_D.attention, N7], []))
    open()
    await screen.findByTestId('expiration-alerts-attention')
    expect(within(rowOf(contract)).getByTestId('expiration-alert-contract')).toHaveAttribute('href', url)
    await userEvent.click(within(rowOf(contract)).getByTestId('expiration-alert-status'))
    expect(screen.getByTestId('location').textContent).toBe(url)
  })

  it('shows adjusted contracts, all tags and an empty group', async () => {
    const label = 'ZEXA1 2026-12-31 5 C'
    serve(
      alertsResponse(
        [
          alertRow({
            contractLabel: label,
            statusLabel: '3 天后到期（3 个交易日）',
            adjusted: true,
            adjustmentLabel: '调整后（每张 12 股 + 现金）',
            uncoveredContracts: 1,
            coveredShares: 0,
            tags: [
              { code: 'DELIVERABLE', label: '按交割物' },
              { code: 'DELIVERABLE_CASH_PENDING', label: '交割现金未定' },
            ],
          }),
        ],
        [],
      ),
    )
    open()
    await screen.findByTestId('expiration-alerts-attention')
    expect(cell(label, 'expiration-alert-adjustment')).toBe('调整后（每张 12 股 + 现金）')
    expect(tags(label)).toEqual(['按交割物', '交割现金未定', '未覆盖'])
    expect(screen.getByTestId('expiration-alerts-upcoming')).toHaveTextContent('7 天内到期（0） 无')
  })

  it('shows the empty text and still the unjudged line, without a badge', async () => {
    const label = '另有 1 个较远到期的空头未判断价内 / 价外：没有报价 1 个'
    serve(alertsResponse([], [], label))
    open()
    expect(await screen.findByTestId('expiration-alerts-empty')).toHaveTextContent(ALERTS_EMPTY)
    expect(screen.getByTestId('expiration-alerts-unjudged').textContent).toBe(label)
    expect(screen.queryByTestId('expiration-alerts-attention')).toBeNull()
    expect(screen.queryByTestId('nav-alerts-badge')).toBeNull()
  })

  it('a failed reload replaces old rows with the failure and `!`; 重试 recovers', async () => {
    const { current } = serve(SCENE_D)
    const { queryClient } = open()
    await screen.findByTestId('expiration-alerts-attention')
    current.alerts = null
    await act(() => queryClient.invalidateQueries({ queryKey: expirationAlertQueryKeys.all }))
    expect(await screen.findByTestId('expiration-alerts-failed')).toHaveTextContent('提醒加载失败')
    expect(screen.queryByTestId('expiration-alert-row')).toBeNull()
    expect(screen.queryByTestId('expiration-alerts-empty')).toBeNull()
    const badge = screen.getByTestId('nav-alerts-badge')
    expect(badge.textContent).toBe('!')
    expect(badge).toHaveAttribute('title', '提醒加载失败')
    expect(badge).toHaveAttribute('data-state', 'error')

    current.alerts = alertsResponse([N6], [])
    await userEvent.click(screen.getByTestId('expiration-alerts-retry'))
    await waitFor(() => {
      expect(screen.getByTestId('nav-alerts-badge').textContent).toBe('1')
    })
    expect(contracts('expiration-alerts-attention')).toEqual(['IXQZ 2026-12-24 20 P'])
  })

  it('全部账户 adds 账户 and requests ALL', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    const { requests } = serve(alertsResponse([N6, N7, N1], []), { accounts: false })
    open()
    await screen.findByTestId('expiration-alerts-attention')
    expect(screen.getAllByTestId('expiration-alert-account').map((el) => el.textContent)).toEqual([
      '甲',
      '乙',
      '甲',
    ])
    expect(screen.getByTestId('nav-alerts-badge').textContent).toBe('3')
    expect(requests).toEqual(['ALL'])
  })
})

describe('nav-alerts-badge', () => {
  it('shows on other pages and links home', async () => {
    serve(SCENE_D)
    open('/no-such-page')
    const badge = await screen.findByTestId('nav-alerts-badge')
    expect(screen.getByTestId('nav-home').textContent).toBe('Option Manager')
    await userEvent.click(badge)
    expect(screen.getByTestId('location').textContent).toBe('/')
    expect(await screen.findByTestId('expiration-alerts')).toBeInTheDocument()
  })

  it('polls every 5 minutes with one request for card and badge, and reloads on focus', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { requests, current } = serve(SCENE_D)
    open()
    await screen.findByTestId('expiration-alerts-attention')
    expect(requests).toHaveLength(1)
    current.alerts = alertsResponse([N6], [])
    await act(() => vi.advanceTimersByTimeAsync(ALERTS_POLL_MS + 5_000))
    expect(requests).toHaveLength(2)
    expect(screen.getByTestId('nav-alerts-badge').textContent).toBe('1')

    act(() => {
      focusManager.setFocused(false)
    })
    await act(() => vi.advanceTimersByTimeAsync(ALERTS_POLL_MS + 5_000))
    expect(requests).toHaveLength(2)
    act(() => {
      focusManager.setFocused(true)
    })
    await waitFor(() => {
      expect(requests).toHaveLength(3)
    })
  })
})
