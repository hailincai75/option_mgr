import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type {
  AccountValueHistoryResponse,
  AuditRecord,
  CashLedgerEntry,
  CashTransferType,
  Dashboard,
  PnlSummary,
  UnderlyingSummaryGroup,
} from '../api/types'
import { App } from '../App'
import { DIVIDEND_TYPE_HINT, INTEREST_TYPE_HINT } from '../components/cash/transferTypes'
import { UnderlyingPnlSummary } from '../components/underlying/UnderlyingPnlSummary'
import { EMPTY_DASHBOARD } from '../test/homeFixtures'
import { HISTORY_DEC_10_28, PERIOD_DEC_10_28, SUMMARY_ALL, SUMMARY_DIVIDENDS } from '../test/pnlFixtures'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import userEvent from '../test/userEvent'

vi.mock('@ant-design/plots', () => import('../test/plotsMock'))

// FEAT-068 scenario H and FEAT-070 scenario J (fictional tickers and accounts), contract examples.
const GREEN = { color: '#389e0d' }

function entry(sourceType: CashTransferType, partial: Partial<CashLedgerEntry> = {}): CashLedgerEntry {
  return {
    accountId: 1,
    accountName: '测试甲',
    id: 4,
    occurredAt: '2026-12-21T16:00:00Z',
    sourceType,
    sourceId: 2,
    symbol: null,
    amount: '45.00',
    balanceAfter: '5194.35',
    frozenChange: '0.00',
    description: null,
    remark: '分红',
    hasAuditLog: true,
    ...partial,
  }
}

const DIVIDEND = entry('DIVIDEND', { symbol: 'ZEXA' })

const AUDIT: AuditRecord = {
  id: 1,
  operatedAt: '2026-12-29T15:05:00Z',
  operation: 'UPDATE',
  objectType: 'CASH_TRANSFER',
  objectId: 2,
  summary: '入金 45.00',
  before: { id: 2, type: 'DEPOSIT', symbol: null, amount: '45.00', occurredAtLocal: '2026-12-21T11:00:00', remark: '分红' },
  after: { id: 2, type: 'DIVIDEND', symbol: 'ZEXA', amount: '45.00', occurredAtLocal: '2026-12-21T11:00:00', remark: '分红' },
  changes: [
    { field: 'type', label: '类型', before: '入金', after: '股息', text: '类型：入金 → 股息' },
    { field: 'symbol', label: '标的', before: '—', after: 'ZEXA', text: '标的：— → ZEXA' },
  ],
  sideEffects: [],
}

interface Server {
  ledger?: CashLedgerEntry[]
  audit?: AuditRecord[]
  dashboard?: Dashboard
  summary?: PnlSummary
  history?: AccountValueHistoryResponse
  allAccounts?: boolean
  onWrite?: (server: Server) => Response
}

function startServer(server: Server) {
  const writes: { method: string; path: string; body: unknown }[] = []
  mockFetch({ accounts: server.allAccounts !== true }).mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, 'http://localhost').pathname
    const method = init?.method ?? 'GET'
    const page = (items: unknown[]) => ({ items, page: 1, size: 20, totalItems: items.length, totalPages: 1 })
    if (method !== 'GET' && server.onWrite) {
      writes.push({ method, path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
      return Promise.resolve(server.onWrite(server))
    }
    const answers: Record<string, unknown> = {
      '/api/accounts': ['测试甲', '测试乙'].map((name, index) => ({
        id: index + 1, name, brokerNote: null, createdAt: '2026-12-14T14:00:00Z',
      })),
      '/api/cash/summary': { totalCash: '5091.90', frozenCash: '0.00', availableCash: '5091.90' },
      '/api/cash/ledger': page(server.ledger ?? []),
      '/api/audit-log': page(server.audit ?? []),
      '/api/pnl-summary': server.summary,
      '/api/account-value-history': server.history ?? HISTORY_DEC_10_28,
      '/api/dashboard': server.dashboard,
    }
    const body = answers[path]
    return Promise.resolve(body === undefined ? jsonResponse({}, 404) : jsonResponse(body))
  })
  return writes
}

const byTestId = (id: string) => screen.getByTestId(id)
const open = (route: string) => renderWithProviders(<App />, { route })
const cells = (testId: string) =>
  screen.getAllByTestId(testId).map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent))

const SAVED = {
  id: 2, type: 'DIVIDEND', symbol: 'ZEXA', amount: '45.00', occurredAt: '2026-12-21T16:00:00Z',
  occurredAtLocal: '2026-12-21T11:00:00', remark: '分红', ledgerEntryId: 4, createdAt: '2026-12-21T16:05:00Z',
}

describe('资金页的股息和利息（FEAT-068）', () => {
  it('records a dividend; 标的 and the hint belong to the selected type (AC 2)', async () => {
    const writes = startServer({
      onWrite: (server) => {
        server.ledger = [DIVIDEND]
        return jsonResponse(SAVED, 201)
      },
    })
    open('/cash')
    expect(await screen.findByTestId('cash-transfer-card')).toHaveTextContent('入金 / 出金 / 股息 / 利息 / 费用')
    expect(byTestId('cash-ledger-fee-hint')).toHaveTextContent(
      '以前按出金记录的费用、按入金记录的股息和利息，点"修改"改成对应类型即可。',
    )
    await userEvent.click(byTestId('cash-transfer-type-interest'))
    expect(await screen.findByTestId('cash-transfer-interest-hint')).toHaveTextContent(INTEREST_TYPE_HINT)
    expect(screen.queryByTestId('cash-transfer-symbol')).not.toBeInTheDocument()

    await userEvent.click(byTestId('cash-transfer-type-dividend'))
    expect(await screen.findByTestId('cash-transfer-dividend-hint')).toHaveTextContent(DIVIDEND_TYPE_HINT)
    expect(screen.queryByTestId('cash-transfer-interest-hint')).not.toBeInTheDocument()
    fireEvent.change(byTestId('cash-transfer-amount'), { target: { value: '45.00' } })
    fireEvent.change(byTestId('cash-transfer-time'), { target: { value: '2026-11-02T11:00' } })
    fireEvent.change(byTestId('cash-transfer-symbol'), { target: { value: 'ZE-XA' } })
    await userEvent.click(byTestId('cash-transfer-submit'))
    expect(await screen.findByText('标的只能包含字母、数字和点')).toBeInTheDocument()
    expect(writes).toHaveLength(0)

    fireEvent.change(byTestId('cash-transfer-symbol'), { target: { value: ' zexa ' } })
    await userEvent.click(byTestId('cash-transfer-submit'))
    expect(await screen.findByText('股息已保存')).toBeInTheDocument()
    expect(writes.map(({ body }) => body)).toEqual([
      { type: 'DIVIDEND', symbol: 'zexa', amount: '45.00', occurredAtLocal: '2026-11-02T11:00', remark: null },
    ])
    await waitFor(() => {
      expect(byTestId('cash-ledger-type').textContent).toBe('股息 ZEXA')
    })
    expect(byTestId('cash-ledger-amount')).toHaveTextContent(/^\+45\.00$/)
    // The next dividend starts without the last one's symbol.
    await userEvent.click(byTestId('cash-transfer-type-dividend'))
    expect(await screen.findByTestId('cash-transfer-symbol')).toHaveValue('')
  })

  it('sends no 标的 for interest, even after typing one for a dividend', async () => {
    const writes = startServer({ onWrite: () => jsonResponse({ ...SAVED, type: 'INTEREST', symbol: null }, 201) })
    open('/cash')
    await userEvent.click(await screen.findByTestId('cash-transfer-type-dividend'))
    fireEvent.change(await screen.findByTestId('cash-transfer-symbol'), { target: { value: 'ZEXA' } })
    await userEvent.click(byTestId('cash-transfer-type-interest'))
    fireEvent.change(byTestId('cash-transfer-amount'), { target: { value: '3.20' } })
    fireEvent.change(byTestId('cash-transfer-time'), { target: { value: '2026-11-02T11:00' } })
    await userEvent.click(byTestId('cash-transfer-submit'))
    expect(await screen.findByText('利息已保存')).toBeInTheDocument()
    expect(writes[0]?.body).toEqual({ type: 'INTEREST', amount: '3.20', occurredAtLocal: '2026-11-02T11:00', remark: null })
  })

  it("shows the backend's error under 标的", async () => {
    startServer({
      onWrite: () =>
        jsonResponse(
          {
            code: 'VALIDATION_ERROR', message: 'Request validation failed', status: 400, path: '', timestamp: '',
            details: [{ field: 'symbol', message: '标的不正确' }],
          },
          400,
        ),
    })
    open('/cash')
    await userEvent.click(await screen.findByTestId('cash-transfer-type-dividend'))
    fireEvent.change(byTestId('cash-transfer-amount'), { target: { value: '45.00' } })
    await userEvent.click(byTestId('cash-transfer-submit'))
    expect(await screen.findByText('标的不正确')).toBeInTheDocument()
    expect(screen.queryByTestId('cash-transfer-error')).not.toBeInTheDocument()
  })

  it('turns a deposit into a dividend with a symbol (AC 1)', async () => {
    const writes = startServer({ ledger: [entry('DEPOSIT')], onWrite: () => jsonResponse(SAVED) })
    open('/cash')
    await userEvent.click(await screen.findByTestId('cash-ledger-edit'))
    await screen.findByTestId('transfer-edit-amount')
    expect(screen.queryByTestId('transfer-edit-symbol')).not.toBeInTheDocument()
    await userEvent.click(byTestId('transfer-edit-type-dividend'))
    expect(await screen.findByTestId('transfer-edit-dividend-hint')).toHaveTextContent(DIVIDEND_TYPE_HINT)
    fireEvent.change(byTestId('transfer-edit-symbol'), { target: { value: 'ZEXA' } })
    await userEvent.click(byTestId('transfer-edit-submit'))
    await waitFor(() => {
      expect(writes).toEqual([
        {
          method: 'PUT',
          path: '/api/cash/transfers/2',
          body: { type: 'DIVIDEND', symbol: 'ZEXA', amount: '45.00', occurredAtLocal: '2026-12-21T11:00', remark: '分红' },
        },
      ])
    })
  })

  it.each<[string, () => void | Promise<void>, object]>([
    ['the amount keeps the symbol', () => {
      fireEvent.change(byTestId('transfer-edit-amount'), { target: { value: '40.00' } })
    }, { type: 'DIVIDEND', symbol: 'ZEXA', amount: '40.00' }],
    ['an emptied symbol is sent as null', () => {
      fireEvent.change(byTestId('transfer-edit-symbol'), { target: { value: '' } })
    }, { type: 'DIVIDEND', symbol: null, amount: '45.00' }],
    ['another type sends no symbol', () => userEvent.click(byTestId('transfer-edit-type-deposit')), {
      type: 'DEPOSIT', amount: '45.00',
    }],
  ])('edits a dividend: %s (AC 8)', async (_name, change, expected) => {
    const writes = startServer({ ledger: [DIVIDEND], onWrite: () => jsonResponse(SAVED) })
    open('/cash')
    await userEvent.click(await screen.findByTestId('cash-ledger-edit'))
    expect(await screen.findByText('修改股息 #2')).toBeInTheDocument()
    expect(await screen.findByTestId('transfer-edit-symbol')).toHaveValue('ZEXA')
    await change()
    await userEvent.click(byTestId('transfer-edit-submit'))
    await waitFor(() => {
      expect(writes).toHaveLength(1)
    })
    expect(writes[0]?.body).toEqual({ ...expected, occurredAtLocal: '2026-12-21T11:00', remark: '分红' })
  })

  it('names the symbol before deleting', async () => {
    startServer({ ledger: [DIVIDEND] })
    open('/cash')
    await userEvent.click(await screen.findByTestId('cash-ledger-delete'))
    expect(await screen.findByText('删除股息 #2')).toBeInTheDocument()
    expect(byTestId('transfer-delete-summary')).toHaveTextContent('股息 ZEXA +45.00，2026-12-21 11:00')
  })

  it('全部账户: read-only', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    startServer({ allAccounts: true, ledger: [DIVIDEND, entry('INTEREST', { id: 5, sourceId: 3 })] })
    open('/cash')
    const types = await screen.findAllByTestId('cash-ledger-type')
    expect(types.map((type) => type.textContent)).toEqual(['股息 ZEXA', '利息'])
    expect(screen.getAllByTestId('cash-ledger-history')).toHaveLength(2)
    expect(screen.queryByTestId('cash-ledger-edit')).not.toBeInTheDocument()
    expect(screen.queryByTestId('cash-ledger-fee-hint')).not.toBeInTheDocument()
  })
})

it('审计页: names the dividend with its symbol, also next to old records without the field', async () => {
  const oldSnapshot = Object.fromEntries(Object.entries(AUDIT.before ?? {}).filter(([key]) => key !== 'symbol'))
  startServer({
    audit: [
      { ...AUDIT, id: 2, operation: 'DELETE', summary: '股息 ZEXA 45.00', before: AUDIT.after, after: null, changes: [] },
      { ...AUDIT, before: oldSnapshot },
    ],
  })
  open('/audit')
  const rows = await screen.findAllByTestId('audit-row')
  expect(rows.map((row) => within(row).getByTestId('audit-cell-object').textContent)).toEqual(['股息 ZEXA #2', '入金 #2'])
  await userEvent.click(within(rows[1] as HTMLElement).getByTestId('audit-expand'))
  const detail = within(await screen.findByTestId('audit-detail'))
  expect(detail.getByTestId('audit-before-symbol')).toHaveTextContent('—')
  expect(detail.getByTestId('audit-after-type')).toHaveTextContent('股息')
  expect(detail.getByTestId('audit-after-symbol')).toHaveTextContent('ZEXA')
})

describe('总览的股息和利息（FEAT-068）', () => {
  it('has a row each in the composition, before 扣除费用前 (AC 3)', async () => {
    startServer({ summary: SUMMARY_DIVIDENDS })
    open('/pnl-analysis')
    await screen.findByTestId('pnl-composition-row-dividends')
    const table = byTestId('pnl-composition-table')
    expect([...table.querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent))).toEqual([
      ['期权', '+68.70', '0.00', '+68.70'],
      ['股票', '+30.00', '+100.00', '+130.00'],
      ['股息', '—', '—', '+70.00'],
      ['利息', '—', '—', '+3.20'],
      ['扣除费用前', '+98.70', '+100.00', '+271.90'],
      ['费用', '—', '—', '−25.00'],
      ['合计', '+98.70', '+100.00', '+246.90'],
    ])
    expect(byTestId('perf-cumulative-pnl')).toHaveTextContent('+246.90')
    expect(screen.queryByTestId('pnl-dividends-line')).not.toBeInTheDocument()
    expect(await screen.findByTestId('perf-note')).toHaveTextContent('股息、利息计入盈利；账户费用计入亏损。')
  })

  it('shows the amounts of the range and the rows of the breakdown (AC 4, 5)', async () => {
    const { breakdown } = HISTORY_DEC_10_28.summary
    if (breakdown === null) throw new Error('fixture')
    startServer({
      summary: { ...SUMMARY_DIVIDENDS, period: PERIOD_DEC_10_28, dividends: '45.00' },
      history: {
        ...HISTORY_DEC_10_28,
        summary: { ...HISTORY_DEC_10_28.summary, breakdown: { ...breakdown, dividends: '45.00', interest: '3.20' } },
      },
    })
    open('/pnl-analysis?range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28&breakdown=1')
    expect(await screen.findByTestId('pnl-dividends-line')).toHaveTextContent(/^所选范围内的股息 \+45\.00$/)
    expect(byTestId('pnl-interest-line')).toHaveTextContent(/^所选范围内的利息 \+3\.20$/)
    expect(byTestId('pnl-account-fees-line')).toHaveTextContent(/^所选范围内的账户费用 −25\.00$/)
    const table = await screen.findByTestId('perf-breakdown-source-table')
    expect([...table.querySelectorAll('tbody tr')].map((row) => row.getAttribute('data-testid'))).toEqual(
      ['stock', 'option', 'dividends', 'interest', 'account-fees', 'total'].map((key) => `perf-breakdown-source-row-${key}`),
    )
    const row = within(byTestId('perf-breakdown-source-row-dividends'))
    expect(row.getByTestId('perf-breakdown-realized')).toHaveTextContent('—')
    expect(row.getByTestId('perf-breakdown-pnl')).toHaveTextContent(/^\+45\.00$/)
    expect(row.getByTestId('perf-breakdown-pnl')).toHaveStyle(GREEN)
    await userEvent.hover(byTestId('perf-range-pnl-help'))
    expect(await screen.findByTestId('perf-range-pnl-help-text')).toHaveTextContent('股息、利息不增加净投入，算作盈利。')
  })

  it.each([
    ['null', { dividends: null, interest: null }],
    ['missing (older backend)', {}],
  ])('adds nothing when the fields are %s (AC 10)', async (_name, fields) => {
    startServer({
      summary: { ...SUMMARY_ALL, ...fields, period: PERIOD_DEC_10_28, allTime: { ...SUMMARY_ALL.allTime, ...fields } },
    })
    open('/pnl-analysis?breakdown=1')
    await screen.findByTestId('pnl-composition-table')
    await screen.findByTestId('perf-breakdown-source-table')
    for (const id of [
      'pnl-composition-row-dividends', 'pnl-composition-row-interest', 'pnl-dividends-line', 'pnl-interest-line',
      'perf-breakdown-source-row-dividends', 'perf-breakdown-source-row-interest',
    ]) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument()
    }
    expect(byTestId('pnl-account-fees-line')).toBeInTheDocument()
  })
})

describe('首页的股息和利息（FEAT-068）', () => {
  it('adds a small line each (AC 7)', async () => {
    startServer({
      dashboard: {
        ...EMPTY_DASHBOARD,
        dividends: { total: '45.00', currentMonth: '45.00' },
        interest: { total: '3.20', currentMonth: '0.00' },
      },
    })
    open('/')
    expect(await screen.findByTestId('dashboard-dividends')).toHaveTextContent(/^股息 总计 \+45\.00，本月 \+45\.00$/)
    expect(byTestId('dashboard-interest')).toHaveTextContent(/^利息 总计 \+3\.20，本月 0\.00$/)
    expect(byTestId('dashboard-dividends-total')).toHaveStyle(GREEN)
    expect(screen.queryByTestId('dashboard-account-fees')).not.toBeInTheDocument()
  })

  it.each([
    ['null', { ...EMPTY_DASHBOARD, dividends: null, interest: null }],
    ['missing (older backend)', EMPTY_DASHBOARD],
  ])('has no line when the fields are %s', async (_name, dashboard) => {
    startServer({ dashboard })
    open('/')
    await screen.findByTestId('dashboard-realized-total')
    expect(screen.queryByTestId('dashboard-dividends')).not.toBeInTheDocument()
    expect(screen.queryByTestId('dashboard-interest')).not.toBeInTheDocument()
  })
})

describe('按标的表的股息（FEAT-070）', () => {
  const headers = (id: string) =>
    [...byTestId(id).querySelectorAll('thead th')].map((cell) => cell.textContent)
  const noCloses: PnlSummary = {
    ...SUMMARY_DIVIDENDS,
    closedCount: 0,
    realizedPnlTotal: '0.00',
    option: { closedCount: 0, realizedPnl: '0.00' },
    stock: { closedCount: 0, realizedPnl: '0.00' },
    byMonth: [],
    symbolRanking: [],
    dividends: '8.00',
    symbolTable: SUMMARY_DIVIDENDS.symbolTable?.slice(2, 3) ?? [],
  }

  it('has a column of its own, rows as the backend sends them (AC 1)', async () => {
    startServer({ summary: SUMMARY_DIVIDENDS })
    open('/pnl-analysis?tab=realized')
    expect(await screen.findByTestId('pnl-total-line')).toHaveTextContent('共 2 笔，已实现盈亏合计 +98.70')
    expect(headers('pnl-by-symbol')).toEqual(['标的', '笔数', '期权', '股票', '已实现合计', '股息'])
    expect(headers('pnl-by-month')).toEqual(['月份（美东）', '笔数', '期权', '股票', '合计'])
    expect(cells('pnl-symbol-row')).toEqual([
      ['ZEXA', '1', '+68.70', '—', '+68.70', '+45.00'],
      ['QRTV', '1', '—', '+30.00', '+30.00', '+12.00'],
      ['MNOX', '0', '—', '—', '0.00', '+8.00'],
      ['未填标的', '0', '—', '—', '0.00', '+5.00'],
    ])
    expect(cells('pnl-symbol-total-row')).toEqual([['合计', '2', '+68.70', '+30.00', '+98.70', '+70.00']])
    expect(cells('pnl-month-total-row')).toEqual([['合计', '2', '+68.70', '+30.00', '+98.70']])
    expect(screen.getAllByTestId('pnl-symbol-link').map((link) => link.textContent)).toEqual(['ZEXA', 'QRTV'])
    expect(byTestId('pnl-symbol-unassigned').closest('a')).toBeNull()
    expect(byTestId('pnl-symbol-dividends-note')).toHaveTextContent('股息不计入已实现合计。')
    expect(byTestId('pnl-note')).toHaveTextContent('账户费用、股息和利息（见总览）')
    const chart = within(byTestId('stats-by-symbol')).getByTestId('plot-Bar')
    expect((JSON.parse(chart.dataset.rows ?? '[]') as { symbol: string }[]).map(({ symbol }) => symbol)).toEqual(['ZEXA', 'QRTV'])
  })

  it('shows — for a symbol without dividends (AC 2)', async () => {
    startServer({
      summary: {
        ...SUMMARY_DIVIDENDS,
        symbolTable: SUMMARY_DIVIDENDS.symbolTable?.map((row) => (row.symbol === 'ZEXA' ? { ...row, dividends: null } : row)) ?? [],
      },
    })
    open('/pnl-analysis?tab=realized')
    expect((await screen.findAllByTestId('pnl-symbol-dividends')).map((cell) => cell.textContent)).toEqual([
      '—', '+12.00', '+8.00', '+5.00',
    ])
  })

  it('without closes shows only the table (AC 3)', async () => {
    startServer({ summary: noCloses })
    open('/pnl-analysis?tab=realized')
    expect(await screen.findByTestId('pnl-empty')).toHaveTextContent('所选范围内没有平仓记录')
    expect(cells('pnl-symbol-row')).toEqual([['MNOX', '0', '—', '—', '0.00', '+8.00']])
    expect(cells('pnl-symbol-total-row')).toEqual([['合计', '0', '—', '—', '0.00', '+8.00']])
    for (const id of ['stats-by-symbol', 'pnl-by-month', 'stats-monthly-realized']) {
      expect(screen.queryByTestId(id)).not.toBeInTheDocument()
    }
  })

  it.each<[string, PnlSummary]>([
    ['no dividends in the range', {
      ...SUMMARY_ALL,
      dividends: null,
      symbolTable: SUMMARY_ALL.symbolRanking.map((row) => ({ ...row, dividends: null })),
    }],
    ['an older backend without symbolTable', SUMMARY_ALL],
  ])('has no 股息 column with %s', async (_name, summary) => {
    startServer({ summary })
    open('/pnl-analysis?tab=realized')
    expect(await screen.findAllByTestId('pnl-symbol-row')).toHaveLength(2)
    expect(headers('pnl-by-symbol')).toEqual(['标的', '笔数', '期权', '股票', '已实现合计'])
    expect(screen.getAllByTestId('pnl-symbol-link').map((link) => link.textContent)).toEqual(['ZEXA', 'QRTV'])
    expect(screen.queryByTestId('pnl-symbol-dividends-note')).not.toBeInTheDocument()
  })
})

describe('策略卡片的股息（FEAT-070）', () => {
  const GROUP: UnderlyingSummaryGroup = {
    accountId: 1, accountName: '测试甲', symbol: 'ZEXA',
    realized: {
      closedCount: 1, realizedPnl: '68.70',
      option: { closedCount: 1, realizedPnl: '68.70' }, stock: { closedCount: 0, realizedPnl: '0.00' },
    },
    dividends: '45.00',
    marketValue: '5100.00', unrealizedPnl: '100.00', totalPnl: '213.70', netPremium: null,
    optionPositionCount: 0, hasStockPosition: true,
    includedCount: 1, noQuoteCount: 0, expiredPendingCount: 0, excludedLabel: null,
  }
  const show = async (group: UnderlyingSummaryGroup) => {
    startServer({})
    renderWithProviders(<UnderlyingPnlSummary symbol="ZEXA" state={{ kind: 'ready', group }} />)
    return (await screen.findByTestId('underlying-pnl')).textContent
  }

  it('comes after 已实现 (AC 4)', async () => {
    expect(await show(GROUP)).toBe('已实现 +68.70 期权 +68.70 · 股票 —股息 +45.00未实现 +100.00合计 +213.70市值 +5,100.00净权利金 —')
    expect(byTestId('underlying-pnl-dividends')).toHaveStyle(GREEN)
  })

  it.each([null, undefined])('is left out when it is %s', async (dividends) => {
    expect(await show({ ...GROUP, dividends })).not.toContain('股息')
  })
})
