import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type {
  Account,
  AccountValueHistoryResponse,
  AuditRecord,
  CashLedgerEntry,
  CashTransferType,
  Dashboard,
  RangePnlBreakdown,
} from '../api/types'
import { App } from '../App'
import { FEE_TYPE_HINT, LEDGER_FEE_HINT } from '../components/cash/transferTypes'
import { EMPTY_DASHBOARD } from '../test/homeFixtures'
import { SUMMARY_ALL } from '../test/pnlFixtures'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import userEvent from '../test/userEvent'

// The chart library draws on canvas, which jsdom lacks.
vi.mock('@ant-design/plots', () => import('../test/plotsMock'))

// FEAT-067 scenario F (fictional ticker and accounts), contract examples.
const RED = { color: '#cf1322' }

function transferEntry(sourceType: CashTransferType, partial: Partial<CashLedgerEntry> = {}): CashLedgerEntry {
  return {
    accountId: 1,
    accountName: '测试甲',
    id: 5,
    occurredAt: '2026-12-15T16:00:00Z',
    sourceType,
    sourceId: 3,
    amount: sourceType === 'DEPOSIT' ? '25.00' : '-25.00',
    balanceAfter: '4124.35',
    frozenChange: '0.00',
    description: null,
    remark: '合股手续费',
    hasAuditLog: true,
    ...partial,
  }
}

const AUDIT: AuditRecord = {
  id: 1,
  operatedAt: '2026-12-16T22:00:00Z',
  operation: 'UPDATE',
  objectType: 'CASH_TRANSFER',
  objectId: 3,
  summary: '出金 25.00',
  before: { id: 3, type: 'WITHDRAWAL', amount: '25.00', occurredAtLocal: '2026-12-15T11:00:00', remark: '合股手续费' },
  after: { id: 3, type: 'FEE', amount: '25.00', occurredAtLocal: '2026-12-15T11:00:00', remark: '合股手续费' },
  changes: [{ field: 'type', label: '类型', before: '出金', after: '费用', text: '类型：出金 → 费用' }],
  sideEffects: [],
}

const BREAKDOWN_OLD: RangePnlBreakdown = {
  from: { date: '2026-12-14', status: 'OK', totalValue: '10049.35', netInvested: '10000.00', cumulativePnl: '49.35' },
  to: { date: '2026-12-16', status: 'OK', totalValue: '9143.70', netInvested: '9000.00', cumulativePnl: '143.70' },
  change: { totalValue: '-905.65', netInvested: '-1000.00', cumulativePnl: '94.35' },
  stock: { realizedPnl: '0.00', unrealizedPnlChange: '50.00', unrealizedPnlFrom: '50.00', unrealizedPnlTo: '100.00', pnl: '50.00' },
  option: { realizedPnl: '68.70', unrealizedPnlChange: '0.65', unrealizedPnlFrom: '-0.65', unrealizedPnlTo: '0.00', pnl: '69.35' },
  total: { realizedPnl: '68.70', unrealizedPnlChange: '50.65', unrealizedPnlFrom: '49.35', unrealizedPnlTo: '100.00', pnl: '94.35' },
  pendingFraction: null,
  unclassified: null,
}

function history(breakdown: RangePnlBreakdown): AccountValueHistoryResponse {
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

interface Server {
  ledger?: CashLedgerEntry[]
  audit?: AuditRecord[]
  dashboard?: Dashboard
  breakdown?: RangePnlBreakdown
  accounts?: Account[]
  /** Answers POST / PUT / DELETE of a transfer. */
  onWrite?: (server: Server) => Response
}

function startServer(server: Server) {
  const writes: { method: string; path: string; body: unknown }[] = []
  mockFetch({ accounts: server.accounts === undefined }).mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, 'http://localhost').pathname
    const method = init?.method ?? 'GET'
    const page = (items: unknown[]) => ({ items, page: 1, size: 20, totalItems: items.length, totalPages: 1 })
    const answer = (body: unknown) => Promise.resolve(jsonResponse(body))
    if (method !== 'GET' && server.onWrite) {
      writes.push({ method, path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
      return Promise.resolve(server.onWrite(server))
    }
    if (path === '/api/accounts') return answer(server.accounts)
    if (path === '/api/cash/summary') {
      return answer({ totalCash: '4043.70', frozenCash: '0.00', availableCash: '4043.70' })
    }
    if (path === '/api/cash/ledger') return answer(page(server.ledger ?? []))
    if (path === '/api/audit-log') return answer(page(server.audit ?? []))
    if (path === '/api/pnl-summary') return answer(SUMMARY_ALL)
    if (path === '/api/dashboard') return answer(server.dashboard)
    if (path === '/api/account-value-history') return answer(history(server.breakdown ?? BREAKDOWN_OLD))
    return Promise.resolve(jsonResponse({}, 404))
  })
  return writes
}

const byTestId = (id: string) => screen.getByTestId(id)
const open = (route: string) => renderWithProviders(<App />, { route })

const SAVED = {
  id: 3, type: 'FEE', amount: '25.00', occurredAt: '2026-12-15T16:00:00Z',
  remark: '合股手续费', ledgerEntryId: 5, createdAt: '2026-12-15T16:05:00Z',
}
const INSUFFICIENT = {
  code: 'CASH_INSUFFICIENT', message: '可用现金不足：需要 1,119.36，可用 1,119.35', status: 422,
  path: '/api/cash/transfers', timestamp: '2026-12-16T22:00:00Z', details: [],
}

describe('资金页的费用（FEAT-067）', () => {
  it('records a fee; the hint is shown only while 费用 is selected', async () => {
    const writes = startServer({
      onWrite: (server) => {
        server.ledger = [transferEntry('FEE')]
        return jsonResponse(SAVED, 201)
      },
    })
    open('/cash')
    expect(await screen.findByTestId('cash-transfer-card')).toHaveTextContent('入金 / 出金 / 股息 / 利息 / 费用')
    expect(byTestId('cash-ledger-fee-hint')).toHaveTextContent(LEDGER_FEE_HINT)

    await userEvent.click(byTestId('cash-transfer-type-withdrawal'))
    expect(screen.queryByTestId('cash-transfer-fee-hint')).not.toBeInTheDocument()
    await userEvent.click(byTestId('cash-transfer-type-fee'))
    expect(await screen.findByTestId('cash-transfer-fee-hint')).toHaveTextContent(FEE_TYPE_HINT)

    fireEvent.change(byTestId('cash-transfer-amount'), { target: { value: '25.00' } })
    fireEvent.change(byTestId('cash-transfer-time'), { target: { value: '2026-11-02T11:00' } })
    await userEvent.click(byTestId('cash-transfer-submit'))

    expect(await screen.findByText('费用已保存')).toBeInTheDocument()
    expect(writes).toEqual([
      {
        method: 'POST',
        path: '/api/cash/transfers',
        body: { type: 'FEE', amount: '25.00', occurredAtLocal: '2026-11-02T11:00', remark: null },
      },
    ])
    expect(await screen.findByTestId('cash-ledger-type')).toHaveTextContent(/^费用$/)
    expect(byTestId('cash-ledger-amount')).toHaveTextContent(/^−25\.00$/)
    expect(byTestId('cash-ledger-amount')).toHaveStyle(RED)
  })

  it('keeps the input when the cash check rejects the fee (AC 9)', async () => {
    startServer({ onWrite: () => jsonResponse(INSUFFICIENT, 422) })
    open('/cash')
    await userEvent.click(await screen.findByTestId('cash-transfer-type-fee'))
    fireEvent.change(byTestId('cash-transfer-amount'), { target: { value: '1119.36' } })
    fireEvent.change(byTestId('cash-transfer-time'), { target: { value: '2026-11-02T11:00' } })
    await userEvent.click(byTestId('cash-transfer-submit'))
    expect(await screen.findByTestId('cash-transfer-error')).toHaveTextContent(INSUFFICIENT.message)
    expect(byTestId('cash-transfer-type-fee')).toBeChecked()
    expect(byTestId('cash-transfer-amount')).toHaveValue('1119.36')
  })

  it.each([
    ['DEPOSIT', '入金'],
    ['WITHDRAWAL', '出金'],
    ['FEE', '费用'],
  ] as const)('edits a %s without changing its type', async (type, label) => {
    const writes = startServer({ ledger: [transferEntry(type)], onWrite: () => jsonResponse({ ...SAVED, type }) })
    open('/cash')
    await userEvent.click(await screen.findByTestId('cash-ledger-edit'))
    expect(await screen.findByText(`修改${label} #3`)).toBeInTheDocument()
    expect(byTestId(`transfer-edit-type-${type.toLowerCase()}`)).toBeChecked()
    expect(screen.queryAllByTestId('transfer-edit-fee-hint')).toHaveLength(type === 'FEE' ? 1 : 0)
    fireEvent.change(byTestId('transfer-edit-amount'), { target: { value: '30.00' } })
    await userEvent.click(byTestId('transfer-edit-submit'))
    await waitFor(() => {
      expect(writes).toHaveLength(1)
    })
    expect(writes[0]?.body).toMatchObject({ type, amount: '30.00' })
  })

  it('turns a withdrawal into a fee, keeping amount, time and remark (AC 1)', async () => {
    const writes = startServer({
      ledger: [transferEntry('WITHDRAWAL')],
      onWrite: (server) => {
        server.ledger = [transferEntry('FEE')]
        return jsonResponse(SAVED)
      },
    })
    open('/cash')
    await userEvent.click(await screen.findByTestId('cash-ledger-edit'))
    await userEvent.click(await screen.findByTestId('transfer-edit-type-fee'))
    expect(await screen.findByTestId('transfer-edit-fee-hint')).toHaveTextContent(FEE_TYPE_HINT)
    await userEvent.click(byTestId('transfer-edit-submit'))
    await waitFor(() => {
      expect(byTestId('cash-ledger-type')).toHaveTextContent('费用')
    })
    expect(writes).toEqual([
      {
        method: 'PUT',
        path: '/api/cash/transfers/3',
        body: { type: 'FEE', amount: '25.00', occurredAtLocal: '2026-12-15T11:00', remark: '合股手续费' },
      },
    ])
  })

  it('deletes a fee and links to its history', async () => {
    const writes = startServer({
      ledger: [transferEntry('FEE')],
      onWrite: (server) => {
        server.ledger = []
        return new Response(null, { status: 204 })
      },
    })
    open('/cash')
    expect(await screen.findByTestId('cash-ledger-history')).toHaveAttribute(
      'href',
      '/audit?objectType=CASH_TRANSFER&objectId=3',
    )
    await userEvent.click(byTestId('cash-ledger-delete'))
    expect(await screen.findByText('删除费用 #3')).toBeInTheDocument()
    expect(byTestId('transfer-delete-summary')).toHaveTextContent('费用 −25.00，2026-12-15 11:00')
    await userEvent.click(byTestId('transfer-delete-confirm'))
    expect(await screen.findByTestId('cash-ledger-empty')).toBeInTheDocument()
    expect(writes).toEqual([{ method: 'DELETE', path: '/api/cash/transfers/3', body: undefined }])
  })

  it('全部账户: names the fee, but has no edit hint because nothing can be edited there', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    startServer({
      ledger: [transferEntry('FEE')],
      accounts: [
        { id: 1, name: '测试甲', brokerNote: null, createdAt: '2026-12-14T14:00:00Z' },
        { id: 2, name: '测试乙', brokerNote: null, createdAt: '2026-12-14T14:00:00Z' },
      ],
    })
    open('/cash')
    expect(await screen.findByTestId('cash-ledger-type')).toHaveTextContent('费用')
    expect(byTestId('cash-ledger-history')).toBeInTheDocument()
    expect(screen.queryByTestId('cash-ledger-edit')).not.toBeInTheDocument()
    expect(screen.queryByTestId('cash-ledger-fee-hint')).not.toBeInTheDocument()
  })
})

describe('审计页的费用（FEAT-067）', () => {
  it('names the kind before the change and both types (AC 1)', async () => {
    startServer({ audit: [AUDIT, { ...AUDIT, id: 2, operation: 'DELETE', summary: '费用 25.00', before: AUDIT.after, after: null, changes: [] }] })
    open('/audit')
    const rows = await screen.findAllByTestId('audit-row')
    expect(rows.map((row) => within(row).getByTestId('audit-cell-object').textContent)).toEqual(['出金 #3', '费用 #3'])
    await userEvent.click(within(rows[0] as HTMLElement).getByTestId('audit-expand'))
    const detail = await screen.findByTestId('audit-detail')
    expect(within(detail).getByTestId('audit-before-type')).toHaveTextContent('出金')
    expect(within(detail).getByTestId('audit-after-type')).toHaveTextContent('费用')
  })
})

describe('区间盈亏拆分的费用（FEAT-067）', () => {
  const sourceRows = () =>
    [...byTestId('perf-breakdown-source-table').querySelectorAll('tbody tr')].map((row) => row.getAttribute('data-testid'))

  it('shows 费用 after 期权 and before 待入账零股, only in the last column (AC 2, 8)', async () => {
    startServer({ breakdown: { ...BREAKDOWN_OLD, accountFees: '-25.00', pendingFraction: '-40.00' } })
    open('/pnl-analysis?breakdown=1')
    const row = within(await screen.findByTestId('perf-breakdown-source-row-account-fees'))
    expect(row.getByText('费用')).toBeInTheDocument()
    expect(row.getByTestId('perf-breakdown-realized')).toHaveTextContent('—')
    expect(row.getByTestId('perf-breakdown-unrealized')).toHaveTextContent('—')
    expect(row.getByTestId('perf-breakdown-pnl')).toHaveTextContent(/^−25\.00$/)
    expect(row.getByTestId('perf-breakdown-pnl')).toHaveStyle(RED)
    expect(sourceRows()).toEqual(
      ['stock', 'option', 'account-fees', 'pending-fraction', 'total'].map((key) => `perf-breakdown-source-row-${key}`),
    )
    expect(byTestId('perf-note')).toHaveTextContent(
      '按每个交易日收盘报价计算，仅供参考。入金、出金和股票转入不算盈利；股息、利息计入盈利；账户费用计入亏损。补录或修改过去的记录后，历史数字会随之变化。',
    )
    await userEvent.hover(byTestId('perf-range-pnl-help'))
    expect(await screen.findByTestId('perf-range-pnl-help-text')).toHaveTextContent('账户费用不减少净投入，算作亏损。')
  })

  it.each([
    ['null', { ...BREAKDOWN_OLD, accountFees: null }],
    ['missing (older backend)', BREAKDOWN_OLD],
  ])('has no 费用 row when the field is %s', async (_name, breakdown) => {
    startServer({ breakdown })
    open('/pnl-analysis?breakdown=1')
    await screen.findByTestId('perf-breakdown-source-table')
    expect(sourceRows()).toEqual(['stock', 'option', 'total'].map((key) => `perf-breakdown-source-row-${key}`))
  })
})

describe('首页的费用（FEAT-067）', () => {
  it('adds one small line; a month without fees is 0.00', async () => {
    startServer({ dashboard: { ...EMPTY_DASHBOARD, accountFees: { total: '-25.00', currentMonth: '0.00' } } })
    open('/')
    expect(await screen.findByTestId('dashboard-account-fees')).toHaveTextContent(/^账户费用 总计 −25\.00，本月 0\.00$/)
    expect(byTestId('dashboard-account-fees-total')).toHaveStyle(RED)
    expect(byTestId('dashboard-account-fees-month').style.color).toBe('')
    expect(byTestId('dashboard-realized-total')).toHaveTextContent('0.00')
  })

  it.each([
    ['null', { ...EMPTY_DASHBOARD, accountFees: null }],
    ['missing (older backend)', EMPTY_DASHBOARD],
  ])('has no line when the field is %s', async (_name, dashboard) => {
    startServer({ dashboard })
    open('/')
    await screen.findByTestId('dashboard-realized-total')
    expect(screen.queryByTestId('dashboard-account-fees')).not.toBeInTheDocument()
  })
})
