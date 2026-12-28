import { screen, waitFor, within } from '@testing-library/react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type { RollChain, RollSuggestion } from '../api/types'
import { refreshQuotes } from '../components/quote/marketDataRefresh'
import { ROLLS_HINT } from '../components/rolls/rollLabels'
import { refreshAfterChange } from '../components/trade/tradeFormSupport'
import { DEFAULT_ACCOUNTS, jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import { B2, B3, C2, C3, C3B, QFZ_CHAIN, QRTV_CHAIN, ZEXA_CHAIN } from '../test/rollFixtures'
import userEvent from '../test/userEvent'
import { StrategiesPage } from './StrategiesPage'

const POSITIONS = { asOfDate: '2026-12-28', positionCount: 0, totalFrozenCash: '0.00', positions: [] }
const ROLLS = '/strategies?tab=rolls'

interface Backend {
  chains: RollChain[]
  suggestions: RollSuggestion[]
  /** Answer of the next write; success by default. */
  write?: () => Response
}

interface Call {
  method: string
  url: string
  body: unknown
  account: string | null
}

function serve(partial: Partial<Backend> = {}, options?: Parameters<typeof mockFetch>[0]) {
  const backend: Backend = { chains: [ZEXA_CHAIN], suggestions: [], ...partial }
  const calls: Call[] = []
  mockFetch(options).mockImplementation((input, init) => {
    const url = input as string
    const method = init?.method ?? 'GET'
    calls.push({
      method,
      url,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null,
      account: new Headers(init?.headers).get('X-Account-Id'),
    })
    const answer = () => {
      if (method !== 'GET') return backend.write?.() ?? new Response(null, { status: 204 })
      if (url === '/api/accounts') {
        return jsonResponse([
          { ...DEFAULT_ACCOUNTS[0], name: '甲' },
          { ...DEFAULT_ACCOUNTS[0], id: 2, name: '乙' },
        ])
      }
      if (url.startsWith('/api/option-rolls/chains')) {
        const status = new URLSearchParams(url.split('?')[1]).get('status')
        const chains = backend.chains.filter((chain) => status === null || chain.status === status)
        return jsonResponse({ asOfDate: '2026-12-28', chains })
      }
      if (url === '/api/option-rolls/suggestions') {
        return jsonResponse({ count: backend.suggestions.length, items: backend.suggestions })
      }
      if (url === '/api/option-rolls/closes') {
        return jsonResponse({ closes: [{ ...C2, links: [] }, { ...B2, links: [] }] })
      }
      if (url === '/api/option-rolls/closes/13/opens') {
        return jsonResponse({
          closeTradeId: 13,
          opens: [
            { ...C3, link: 'AUTO', dismissed: false },
            { ...C3B, link: null, dismissed: true },
          ],
        })
      }
      if (url === '/api/positions/underlying-summary') {
        return jsonResponse({ asOfDate: '2026-12-28', groups: [] })
      }
      return jsonResponse(POSITIONS)
    }
    return Promise.resolve(answer())
  })
  return { backend, calls }
}

function rejection(code: string, message: string) {
  return () =>
    jsonResponse(
      { code, message, status: 422, path: '/x', timestamp: '2026-12-28T15:00:00Z', details: [] },
      422,
    )
}

function Location() {
  const { pathname, search } = useLocation()
  return <div data-testid="location">{pathname + search}</div>
}

function Refreshers() {
  const queryClient = useQueryClient()
  return (
    <>
      <button onClick={() => void refreshAfterChange(queryClient)}>trade saved</button>
      <button onClick={() => void refreshQuotes(queryClient)}>quotes saved</button>
    </>
  )
}

function open(route = ROLLS) {
  return renderWithProviders(
    <>
      <StrategiesPage />
      <Location />
      <Refreshers />
    </>,
    { route },
  )
}

const text = (testId: string, root: HTMLElement = document.body) =>
  within(root)
    .getAllByTestId(testId)
    .map((element) => element.textContent)

const chainRow = (chainId: string) => {
  const found = screen
    .getAllByTestId('roll-chain-row')
    .find((row) => row.dataset.chainId === chainId)
  if (found === undefined) throw new Error(`no chain ${chainId}`)
  return found
}

const expand = (chainId: string) =>
  userEvent.click(within(chainRow(chainId)).getByTestId('roll-chain-expand'))

describe('StrategiesPage tabs (FEAT-024)', () => {
  it('shows 按标的 by default without roll requests, and keeps the tab in the URL', async () => {
    const { calls } = serve()
    open('/strategies')
    expect(await screen.findByTestId('underlying-empty')).toBeInTheDocument()
    expect(screen.getByTestId('underlying-title')).toHaveTextContent('按标的')
    expect(screen.queryByTestId('rolls-page')).toBeNull()
    expect(calls.some((call) => call.url.includes('option-rolls'))).toBe(false)

    await userEvent.click(screen.getByTestId('strategies-tab-rolls'))
    expect(screen.getByTestId('location')).toHaveTextContent('/strategies?tab=rolls')
    expect(await screen.findByTestId('roll-chain-row')).toBeInTheDocument()
    expect(screen.queryByTestId('underlying-page')).toBeNull()

    await userEvent.click(screen.getByTestId('strategies-tab-underlying'))
    expect(screen.getByTestId('location').textContent).toBe('/strategies')
  })
})

describe('展期链 list', () => {
  it('shows a chain and its records (acceptance 1)', async () => {
    serve()
    open()
    const row = await screen.findByTestId('roll-chain-row')
    expect(screen.getByTestId('rolls-hint').textContent).toBe(ROLLS_HINT)
    expect(row).toHaveAttribute('data-chain-id', 'R1')
    expect(text('roll-chain-symbol', row)).toEqual(['ZEXA'])
    expect(text('roll-chain-status', row)).toEqual(['进行中'])
    expect(text('roll-chain-roll-count', row)).toEqual(['展期 2 次'])
    expect(text('roll-chain-cumulative-net', row)).toEqual(['+244.75'])
    expect(text('roll-chain-pnl-kind', row)).toEqual(['当前'])
    expect(text('roll-chain-pnl', row)).toEqual(['+124.75'])
    expect(text('roll-chain-realized', row)).toEqual(['+54.40'])
    expect(text('roll-chain-open-contract', row)).toEqual(['ZEXA 2027-01-15 52 C 空头 1 张'])
    expect(text('roll-chain-dates', row)).toEqual(['2026-10-20 至今'])
    expect(within(row).queryByTestId('roll-chain-account')).toBeNull()
    expect(screen.queryByTestId('rolls-suggestions')).toBeNull()

    await expand('R1')
    const detail = screen.getByTestId('roll-chain-detail')
    expect(text('roll-row-type', detail)).toEqual(['开仓 STO', '平仓 BTC', '开仓 STO', '开仓 STO', '平仓 BTC'])
    expect(text('roll-row-time', detail)[0]).toBe('2026-10-20 10:00')
    expect(text('roll-row-cash', detail)).toEqual(['+85.35', '−120.65', '+150.35', '+190.35', '−60.65'])
    expect(text('roll-row-realized', detail)).toEqual(['—', '−35.30', '—', '—', '+89.70'])
    expect(text('roll-row-roll-number', detail)).toEqual(['第 1 次', '第 1 次', '第 2 次', '第 2 次'])
    // Once per roll, not once per record.
    expect(text('roll-row-roll-net', detail)).toEqual(['+29.70', '+129.70'])
    expect(text('roll-link', detail)).toEqual([
      '→ STO ZEXA 2026-12-18 52 C 1 张（自动）',
      '→ STO ZEXA 2027-01-15 52 C 1 张（自动）',
    ])
  })

  it('shows ended chains with 最终盈亏, and — with the reason when it cannot be computed', async () => {
    serve({ chains: [QFZ_CHAIN, QRTV_CHAIN] })
    open()
    await screen.findAllByTestId('roll-chain-row')
    const qfz = chainRow('R19')
    expect(text('roll-chain-pnl', qfz)).toEqual(['—'])
    expect(text('roll-chain-pnl-reason', qfz)).toEqual(['无报价'])
    const qrtv = chainRow('R7')
    expect(text('roll-chain-status', qrtv)).toEqual(['已结束 · 被指派'])
    expect(text('roll-chain-pnl-kind', qrtv)).toEqual(['最终'])
    expect(text('roll-chain-pnl', qrtv)).toEqual(['+80.05'])
    expect(within(qrtv).queryByTestId('roll-chain-open-contract')).toBeNull()
    expect(text('roll-chain-dates', qrtv)).toEqual(['2026-11-02 至 2026-12-18'])

    await expand('R19')
    expect(text('roll-row-type')).toEqual(['拆股调整'])
    expect(text('roll-row-contract')).toEqual(['QFZ 2027-01-15 5 C → QFZ1 2027-01-15 5 C（合股 8 : 1）'])
    expect(text('roll-row-cash')).toEqual(['0.00'])
  })

  it('filters by status through the URL', async () => {
    const { calls } = serve({ chains: [ZEXA_CHAIN] })
    open()
    await screen.findByTestId('roll-chain-row')
    await userEvent.click(screen.getByTestId('rolls-status-ENDED'))
    expect(await screen.findByTestId('rolls-empty')).toHaveTextContent('没有已结束的展期链')
    expect(screen.getByTestId('location')).toHaveTextContent('/strategies?tab=rolls&status=ENDED')
    expect(calls.some((call) => call.url === '/api/option-rolls/chains?status=ENDED')).toBe(true)
  })

  it('reports an unknown status without requesting chains', async () => {
    const { calls } = serve()
    open(`${ROLLS}&status=x`)
    expect(await screen.findByTestId('rolls-status-error')).toHaveTextContent(
      '状态只能是 ALL、IN_PROGRESS、ENDED',
    )
    await waitFor(() => {
      expect(calls.some((call) => call.url.endsWith('/suggestions'))).toBe(true)
    })
    expect(calls.some((call) => call.url.includes('/chains'))).toBe(false)
  })

  it('shows the empty text, and an error with retry', async () => {
    serve({ chains: [] })
    const { unmount } = open()
    expect(await screen.findByTestId('rolls-empty')).toHaveTextContent('还没有展期链')
    unmount()

    let fail = true
    mockFetch().mockImplementation((input) =>
      Promise.resolve(
        (input as string).endsWith('/suggestions')
          ? jsonResponse({ count: 0, items: [] })
          : fail
            ? new Response('oops', { status: 502 })
            : jsonResponse({ asOfDate: '2026-12-28', chains: [ZEXA_CHAIN] }),
      ),
    )
    open()
    expect(await screen.findByTestId('rolls-error')).toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByTestId('rolls-retry'))
    expect(await screen.findByTestId('roll-chain-row')).toBeInTheDocument()
  })

  it('reloads after any trade write and after a quote refresh', async () => {
    const { backend } = serve()
    open()
    await screen.findByTestId('roll-chain-row')
    backend.chains = [{ ...ZEXA_CHAIN, currentPnl: '1.00' }]
    await userEvent.click(screen.getByText('quotes saved'))
    await waitFor(() => {
      expect(text('roll-chain-pnl')).toEqual(['+1.00'])
    })
    backend.chains = []
    await userEvent.click(screen.getByText('trade saved'))
    expect(await screen.findByTestId('rolls-empty')).toBeInTheDocument()
  })
})

describe('可能的展期', () => {
  const suggestions: RollSuggestion[] = [
    { close: B2, candidates: [B3] },
    { close: C2, candidates: [C3, C3B] },
  ]

  it('links the chosen candidates and reloads', async () => {
    const { backend, calls } = serve({ suggestions })
    open()
    expect(await screen.findByTestId('rolls-suggestions-title')).toHaveTextContent('可能的展期（2）')
    const row = screen.getAllByTestId('rolls-suggestion-row')[1] as HTMLElement
    expect(text('rolls-suggestion-close', row)).toEqual([
      '2026-11-17 10:00 BTC IXQZ 2026-11-20 30 C 3 张 −240.00',
    ])
    expect(within(row).getByTestId('rolls-suggestion-link')).toBeDisabled()
    for (const check of within(row).getAllByTestId('rolls-suggestion-check')) {
      expect(check).not.toBeChecked()
      await userEvent.click(check)
    }
    backend.write = () => jsonResponse({ closeTradeId: 13, links: [] })
    backend.suggestions = suggestions.slice(0, 1)
    await userEvent.click(within(row).getByTestId('rolls-suggestion-link'))
    await waitFor(() => {
      expect(screen.getByTestId('rolls-suggestions-title')).toHaveTextContent('可能的展期（1）')
    })
    expect(calls.filter((call) => call.method !== 'GET')).toMatchObject([
      {
        method: 'POST',
        url: '/api/option-rolls/links',
        body: { closeTradeId: 13, openTradeIds: [14, 15] },
      },
    ])
  })

  it('不是展期 sends every shown candidate; the card goes when none are left', async () => {
    const { backend, calls } = serve({ suggestions: suggestions.slice(1) })
    open()
    const dismiss = await screen.findByTestId('rolls-suggestion-dismiss')
    backend.suggestions = []
    await userEvent.click(dismiss)
    await waitFor(() => {
      expect(screen.queryByTestId('rolls-suggestions')).toBeNull()
    })
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({
      url: '/api/option-rolls/dismissals',
      body: { closeTradeId: 13, openTradeIds: [14, 15] },
    })
  })

  it('keeps the message of a stale suggestion while the list reloads', async () => {
    const { backend } = serve({ suggestions: suggestions.slice(1) })
    open()
    const dismiss = await screen.findByTestId('rolls-suggestion-dismiss')
    backend.write = rejection('ROLL_SUGGESTION_CHANGED', '可能的展期已变化，请刷新后重试')
    backend.suggestions = []
    await userEvent.click(dismiss)
    expect(await screen.findByTestId('rolls-action-error')).toHaveTextContent(
      '可能的展期已变化，请刷新后重试',
    )
    await waitFor(() => {
      expect(screen.queryByTestId('rolls-suggestions')).toBeNull()
    })
    expect(screen.getByTestId('rolls-action-error')).toHaveAttribute(
      'data-error-code',
      'ROLL_SUGGESTION_CHANGED',
    )
  })
})

describe('手动关联 and 取消关联', () => {
  it('chooses a close, then opens; shows the backend rejection and stays open', async () => {
    const { backend, calls } = serve()
    open()
    await userEvent.click(await screen.findByTestId('rolls-manual-open'))
    const rows = await screen.findAllByTestId('roll-manual-close-row')
    expect(rows.map((row) => row.dataset.tradeId)).toEqual(['13', '8'])
    expect(screen.getByTestId('roll-manual-submit')).toBeDisabled()
    await userEvent.click(rows[0] as HTMLElement)

    const checks = await screen.findAllByTestId('roll-manual-check')
    expect(checks[0]).toBeChecked()
    expect(checks[0]).toBeDisabled()
    expect(text('roll-manual-open-note')).toEqual(['已关联（自动）', '以前取消过'])
    await userEvent.click(checks[1] as HTMLElement)

    backend.write = rejection('ROLL_LINK_INVALID', '须同一标的：平仓是 IXQZ，开仓是 ZEXA')
    await userEvent.click(screen.getByTestId('roll-manual-submit'))
    expect(await screen.findByTestId('roll-manual-error')).toHaveTextContent('须同一标的')

    backend.write = () => jsonResponse({ closeTradeId: 13, links: [] })
    await waitFor(() => {
      expect(screen.getByTestId('roll-manual-submit')).toBeEnabled()
    })
    await userEvent.click(screen.getByTestId('roll-manual-submit'))
    await waitFor(() => {
      expect(screen.queryByTestId('roll-manual-modal')).toBeNull()
    })
    // Already linked opens are not sent again.
    expect(calls.findLast((call) => call.method === 'POST')?.body).toEqual({
      closeTradeId: 13,
      openTradeIds: [15],
    })
  })

  it('cancels a link only after confirmation', async () => {
    const { backend, calls } = serve()
    open()
    await screen.findByTestId('roll-chain-row')
    await expand('R1')
    await userEvent.click(screen.getAllByTestId('roll-unlink')[0] as HTMLElement)
    expect(await screen.findByTestId('roll-unlink-summary')).toHaveTextContent(
      'BTC ZEXA 2026-11-20 50 C 1 张 → STO ZEXA 2026-12-18 52 C 1 张（自动）',
    )
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false)

    backend.write = rejection('ROLL_LINK_NOT_FOUND', '该关联已不存在，请刷新后重试')
    await userEvent.click(screen.getByTestId('roll-unlink-confirm'))
    expect(await screen.findByTestId('roll-unlink-error')).toHaveTextContent('该关联已不存在')

    backend.write = undefined
    backend.chains = []
    await userEvent.click(screen.getByTestId('roll-unlink-confirm'))
    await waitFor(() => {
      expect(screen.queryByTestId('roll-unlink-modal')).toBeNull()
    })
    expect(calls.findLast((call) => call.method === 'DELETE')?.url).toBe(
      '/api/option-rolls/links/3/4',
    )
    expect(screen.getByTestId('rolls-empty')).toBeInTheDocument()
  })
})

describe('全部账户', () => {
  it('lists every account with 账户, without suggestions or actions', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    const { calls } = serve({ chains: [ZEXA_CHAIN, QFZ_CHAIN] }, { accounts: false })
    open()
    await screen.findAllByTestId('roll-chain-row')
    expect(text('roll-chain-account')).toEqual(['甲', '乙'])
    await expand('R1')
    expect(screen.getAllByTestId('roll-link')).toHaveLength(2)
    expect(screen.queryByTestId('roll-unlink')).toBeNull()
    expect(screen.queryByTestId('rolls-manual-open')).toBeNull()
    expect(calls.filter((call) => call.url.includes('option-rolls'))).toMatchObject([
      { url: '/api/option-rolls/chains', account: 'ALL' },
    ])
  })
})
