import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { vi } from 'vitest'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type {
  ApiErrorResponse,
  AuditRecord,
  ClosedStockRecord,
  OptionPosition,
  OptionTrade,
  StockLotChoice,
  StockLotChoicesResponse,
  StockSoldLot,
} from '../api/types'
import { AuditTable } from '../components/audit/AuditTable'
import { ClosedTradeTable } from '../components/closed/ClosedTradeTable'
import { AssignPositionModal } from '../components/position/AssignPositionModal'
import { ExercisePositionModal } from '../components/position/ExercisePositionModal'
import { EditStockTradeModal } from '../components/stock/EditStockTradeModal'
import { StockTradeForm } from '../components/stock/StockTradeForm'
import { StockTradeTable } from '../components/stock/StockTradeTable'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import { stockTrade } from '../test/stockFixtures'
import userEvent from '../test/userEvent'

// FEAT-054 股票按批次选择. Scene Q of the requirement with the fictional ticker QRTV:
// T1 = 转入 300 股 4,314.00 (2026-11-05, stock record #1), A1 = 指派买入 300 股 1,764.00
// (2026-11-20 16:00, #2). Every value below is what the backend would return.

const noop = () => undefined

const T1: StockLotChoice = {
  tradeId: 1,
  type: 'TRANSFER_IN',
  tradedAt: '2026-11-05T05:00:00Z',
  tradedAtLocal: '2026-11-05T00:00:00',
  tradeDate: '2026-11-05',
  remainingShares: 300,
  remainingCost: '4314.00',
  costPerShare: '14.3800',
  fifoDefault: true,
  selectedShares: null,
}
const A1: StockLotChoice = {
  tradeId: 2,
  type: 'ASSIGN_BUY',
  tradedAt: '2026-11-20T21:00:00Z',
  tradedAtLocal: '2026-11-20T16:00:00',
  tradeDate: null,
  remainingShares: 300,
  remainingCost: '1764.00',
  costPerShare: '5.8800',
  fifoDefault: false,
  selectedShares: null,
}

function choices(
  lots: StockLotChoice[],
  tradedAtLocal: string,
  extra: Partial<StockLotChoicesResponse> = {},
): StockLotChoicesResponse {
  return {
    symbol: 'QRTV',
    sellTradeId: null,
    lotMode: null,
    tradedAt: '2026-11-24T15:00:00Z',
    tradedAtLocal,
    lots,
    ...extra,
  }
}

const A1_SOLD_100: StockSoldLot = {
  tradeId: 2,
  type: 'ASSIGN_BUY',
  tradedAt: '2026-11-20T21:00:00Z',
  tradedAtLocal: '2026-11-20T16:00:00',
  tradeDate: null,
  shares: 100,
  cost: '588.00',
}

/** AC 2: 卖出 100 股, 指定 A1 100, 实收 700.00. */
const SALE_SPECIFIED = stockTrade({
  id: 3,
  type: 'SELL',
  symbol: 'QRTV',
  shares: 100,
  amount: '700.00',
  cashChange: '700.00',
  pricePerShare: '7.0000',
  tradedAt: '2026-11-24T15:00:00Z',
  tradedAtLocal: '2026-11-24T10:00:00',
  soldCost: '588.00',
  realizedPnl: '112.00',
  lotMode: 'SPECIFIED',
  soldLots: [A1_SOLD_100],
  accountId: 2,
  accountName: '甲',
})

/** AC 3: the same sale with FIFO (T1 100 股 1,438.00). */
const SALE_FIFO = stockTrade({
  ...SALE_SPECIFIED,
  soldCost: '1438.00',
  realizedPnl: '-738.00',
  lotMode: 'FIFO',
  soldLots: [
    {
      tradeId: 1,
      type: 'TRANSFER_IN',
      tradedAt: '2026-11-05T05:00:00Z',
      tradedAtLocal: '2026-11-05T00:00:00',
      tradeDate: '2026-11-05',
      shares: 100,
      cost: '1438.00',
    },
  ],
})

interface Recorded {
  method: string
  url: string
  body: unknown
}

type Handler = (request: Recorded) => Response | undefined

function startFakeServer(...handlers: Handler[]): Recorded[] {
  const requests: Recorded[] = []
  mockFetch().mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const method = init?.method ?? 'GET'
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    const request = { method, url, body }
    requests.push(request)
    for (const handler of handlers) {
      const response = handler(request)
      if (response) return Promise.resolve(response)
    }
    // Refreshes after a save are not part of these tests.
    if (method === 'GET') return Promise.resolve(jsonResponse({}, 200))
    return Promise.reject(new Error(`Unexpected request ${method} ${url}`))
  })
  return requests
}

/** `GET /api/stock-trades/lot-choices` → `respond(symbol, tradedAtLocal)`. */
function lotChoicesHandler(
  respond: (symbol: string, tradedAtLocal: string) => StockLotChoicesResponse,
): Handler {
  return ({ method, url }) => {
    if (method !== 'GET' || !url.startsWith('/api/stock-trades/lot-choices?')) return undefined
    const params = new URL(url, 'http://localhost').searchParams
    return jsonResponse(respond(params.get('symbol') ?? '', params.get('tradedAtLocal') ?? ''))
  }
}

function lotChoiceRequests(requests: Recorded[]): URLSearchParams[] {
  return requests
    .filter((r) => r.method === 'GET' && r.url.startsWith('/api/stock-trades/lot-choices?'))
    .map((r) => new URL(r.url, 'http://localhost').searchParams)
}

function errorBody(code: string, message: string, path: string): ApiErrorResponse {
  return { code, message, status: 422, path, timestamp: '2026-11-25T22:30:00Z', details: [] }
}

const byTestId = (id: string) => screen.getByTestId(id)

function lotRows(prefix: string): HTMLElement[] {
  return screen.getAllByTestId(`${prefix}-lot-row`)
}

function rowText(row: HTMLElement, prefix: string, cell: string): string | null {
  return within(row).getByTestId(`${prefix}-lot-${cell}`).textContent
}

function typeLotShares(prefix: string, index: number, value: string) {
  const row = lotRows(prefix)[index] as HTMLElement
  fireEvent.change(within(row).getByTestId(`${prefix}-lot-input`), { target: { value } })
}

afterEach(() => {
  window.localStorage.removeItem(ACCOUNT_STORAGE_KEY)
})

// ---------------------------------------------------------------------------

describe('FEAT-054 stock sell form 扣除批次', () => {
  async function openSellForm(...handlers: Handler[]): Promise<Recorded[]> {
    const requests = startFakeServer(
      lotChoicesHandler((_symbol, time) =>
        time === '2026-11-20T10:00' ? choices([T1], time) : choices([T1, A1], time),
      ),
      ...handlers,
    )
    renderWithProviders(<StockTradeForm initialType="SELL" initialSymbol="QRTV" />)
    fireEvent.change(byTestId('stock-entry-time'), { target: { value: '2026-11-24T10:00' } })
    await waitFor(() => {
      expect(lotRows('stock-entry')).toHaveLength(2)
    })
    return requests
  }

  it('lists the lots with FIFO selected by default (AC 1)', async () => {
    const requests = await openSellForm()
    const last = lotChoiceRequests(requests).at(-1)
    expect(last?.get('symbol')).toBe('QRTV')
    expect(last?.get('tradedAtLocal')).toBe('2026-11-24T10:00')

    expect(byTestId('stock-entry-lots')).toHaveAttribute('data-lot-mode', 'FIFO')
    expect(byTestId('stock-entry-lot-mode')).toHaveTextContent('按 FIFO（默认）')
    expect(byTestId('stock-entry-lot-mode')).toHaveTextContent('指定批次')
    const [t1, a1] = lotRows('stock-entry') as [HTMLElement, HTMLElement]
    expect(rowText(t1, 'stock-entry', 'source')).toBe('转入')
    expect(rowText(t1, 'stock-entry', 'fifo-default')).toBe('FIFO 默认')
    expect(rowText(t1, 'stock-entry', 'time')).toBe('2026-11-05')
    expect(rowText(t1, 'stock-entry', 'shares')).toBe('300 股')
    expect(rowText(t1, 'stock-entry', 'cost')).toBe('4,314.00')
    expect(rowText(t1, 'stock-entry', 'cost-per-share')).toBe('14.3800')
    expect(rowText(a1, 'stock-entry', 'source')).toBe('指派买入')
    expect(rowText(a1, 'stock-entry', 'time')).toBe('2026-11-20 16:00')
    expect(rowText(a1, 'stock-entry', 'cost')).toBe('1,764.00')
    expect(rowText(a1, 'stock-entry', 'cost-per-share')).toBe('5.8800')
    expect(within(a1).queryByTestId('stock-entry-lot-fifo-default')).not.toBeInTheDocument()
    // FIFO: read-only list, shares typed as usual.
    expect(screen.queryByTestId('stock-entry-lot-input')).not.toBeInTheDocument()
    expect(byTestId('stock-entry-shares')).toBeInTheDocument()
  })

  it('shows no lot section for 买入 or before a symbol is filled', async () => {
    startFakeServer(lotChoicesHandler((_s, time) => choices([T1, A1], time)))
    renderWithProviders(<StockTradeForm initialType="SELL" />)
    fireEvent.change(byTestId('stock-entry-time'), { target: { value: '2026-11-24T10:00' } })
    expect(screen.queryByTestId('stock-entry-lots')).not.toBeInTheDocument()
    fireEvent.change(byTestId('stock-entry-symbol'), { target: { value: 'QRTV' } })
    await screen.findByTestId('stock-entry-lots')
    await userEvent.click(byTestId('stock-entry-type-buy'))
    expect(screen.queryByTestId('stock-entry-lots')).not.toBeInTheDocument()
  })

  it('sells a specified lot: shares become the read-only total and lots are sent (AC 2)', async () => {
    const requests = await openSellForm(({ method, url }) =>
      method === 'POST' && url === '/api/stock-trades'
        ? jsonResponse(SALE_SPECIFIED, 201)
        : undefined,
    )
    await userEvent.click(byTestId('stock-entry-lot-mode-specified'))
    expect(byTestId('stock-entry-lots')).toHaveAttribute('data-lot-mode', 'SPECIFIED')
    expect(screen.queryByTestId('stock-entry-shares')).not.toBeInTheDocument()
    expect(byTestId('stock-entry-shares-total')).toHaveTextContent('合计 0 股')
    expect(byTestId('stock-entry-lots-none-selected')).toBeInTheDocument()
    // AC 6: nothing filled in → submit disabled.
    expect(byTestId('stock-entry-submit')).toBeDisabled()

    typeLotShares('stock-entry', 1, '100')
    expect(byTestId('stock-entry-shares-total')).toHaveTextContent('合计 100 股')
    expect(byTestId('stock-entry-submit')).toBeEnabled()
    fireEvent.change(byTestId('stock-entry-amount'), { target: { value: '700.00' } })
    await userEvent.click(byTestId('stock-entry-submit'))

    const confirmation = await screen.findByTestId('stock-entry-confirmation')
    const post = requests.find((r) => r.method === 'POST')
    expect(post?.body).toEqual({
      type: 'SELL',
      symbol: 'QRTV',
      selectedLots: [{ tradeId: 2, shares: 100 }],
      amount: '700.00',
      tradedAtLocal: '2026-11-24T10:00',
      note: null,
    })
    expect(post?.body).not.toHaveProperty('shares')
    expect(
      within(confirmation).getByTestId('stock-entry-confirmation-lot-mode'),
    ).toHaveTextContent('指定')
    expect(within(confirmation).getByTestId('stock-entry-confirmation-sold-lots')).toHaveTextContent(
      '被卖出批次（指定）',
    )
    const soldRow = within(confirmation).getByTestId('sold-lot-row')
    expect(within(soldRow).getByTestId('sold-lot-source')).toHaveTextContent('指派买入 #2')
    expect(within(soldRow).getByTestId('sold-lot-time')).toHaveTextContent('2026-11-20 16:00')
    expect(within(soldRow).getByTestId('sold-lot-shares')).toHaveTextContent('100 股')
    expect(within(soldRow).getByTestId('sold-lot-cost')).toHaveTextContent('588.00')
    expect(
      within(confirmation).getByTestId('stock-entry-confirmation-realized-pnl'),
    ).toHaveTextContent('+112.00')
    // Form (and its lot choice) reset after success.
    expect(byTestId('stock-entry-symbol')).toHaveValue('')
    expect(screen.queryByTestId('stock-entry-lots')).not.toBeInTheDocument()
  })

  it('keeps FIFO requests unchanged: shares sent, no selectedLots (AC 3)', async () => {
    const requests = await openSellForm(({ method, url }) =>
      method === 'POST' && url === '/api/stock-trades' ? jsonResponse(SALE_FIFO, 201) : undefined,
    )
    fireEvent.change(byTestId('stock-entry-shares'), { target: { value: '100' } })
    fireEvent.change(byTestId('stock-entry-amount'), { target: { value: '700.00' } })
    await userEvent.click(byTestId('stock-entry-submit'))
    const confirmation = await screen.findByTestId('stock-entry-confirmation')
    const body = requests.find((r) => r.method === 'POST')?.body
    expect(body).toEqual({
      type: 'SELL',
      symbol: 'QRTV',
      shares: 100,
      amount: '700.00',
      tradedAtLocal: '2026-11-24T10:00',
      note: null,
    })
    expect(body).not.toHaveProperty('selectedLots')
    expect(
      within(confirmation).getByTestId('stock-entry-confirmation-lot-mode'),
    ).toHaveTextContent('FIFO')
    expect(
      within(confirmation).getByTestId('stock-entry-confirmation-realized-pnl'),
    ).toHaveTextContent('−738.00')
  })

  it('shows a STOCK_LOTS_INVALID rejection verbatim above the button and keeps the input (AC 6)', async () => {
    const message = '所选批次（指派买入 2026-11-20 16:00）只剩 300 股，不能扣 301 股'
    await openSellForm(({ method, url }) =>
      method === 'POST' && url === '/api/stock-trades'
        ? jsonResponse(errorBody('STOCK_LOTS_INVALID', message, url), 422)
        : undefined,
    )
    await userEvent.click(byTestId('stock-entry-lot-mode-specified'))
    typeLotShares('stock-entry', 1, '301')
    fireEvent.change(byTestId('stock-entry-amount'), { target: { value: '700.00' } })
    await userEvent.click(byTestId('stock-entry-submit'))
    const error = await screen.findByTestId('stock-entry-error')
    expect(error).toHaveTextContent(message)
    expect(error).toHaveAttribute('data-error-code', 'STOCK_LOTS_INVALID')
    const a1 = lotRows('stock-entry')[1] as HTMLElement
    expect(within(a1).getByTestId('stock-entry-lot-input')).toHaveValue('301')
    expect(byTestId('stock-entry-lots')).toHaveAttribute('data-lot-mode', 'SPECIFIED')
  })

  it('flags a non-integer share count and blocks submit', async () => {
    await openSellForm()
    await userEvent.click(byTestId('stock-entry-lot-mode-specified'))
    typeLotShares('stock-entry', 0, '1.5')
    expect(byTestId('stock-entry-lot-input-error')).toHaveTextContent('扣除股数必须是正整数')
    expect(byTestId('stock-entry-submit')).toBeDisabled()
  })

  it('refetches the lots when the trade time changes and drops lots no longer listed', async () => {
    const requests = await openSellForm()
    await userEvent.click(byTestId('stock-entry-lot-mode-specified'))
    typeLotShares('stock-entry', 1, '100')
    expect(byTestId('stock-entry-shares-total')).toHaveTextContent('合计 100 股')

    fireEvent.change(byTestId('stock-entry-time'), { target: { value: '2026-11-20T10:00' } })
    await waitFor(() => {
      expect(lotRows('stock-entry')).toHaveLength(1)
    })
    expect(lotChoiceRequests(requests).at(-1)?.get('tradedAtLocal')).toBe('2026-11-20T10:00')
    // A1 is not available at 10:00 on 11-20, so its 100 shares no longer count.
    expect(byTestId('stock-entry-shares-total')).toHaveTextContent('合计 0 股')
    expect(byTestId('stock-entry-submit')).toBeDisabled()
  })
})

// ---------------------------------------------------------------------------

describe('FEAT-054 修改股票卖出 (Q301)', () => {
  const EDIT_URL = '/api/stock-trades/3/lot-choices'

  function openEdit(
    trade: typeof SALE_FIFO,
    response: StockLotChoicesResponse,
    onDone: () => void = noop,
    ...handlers: Handler[]
  ): Recorded[] {
    const requests = startFakeServer(({ method, url }) => {
      if (method !== 'GET' || !url.startsWith(EDIT_URL)) return undefined
      const time = new URL(url, 'http://localhost').searchParams.get('tradedAtLocal')
      return jsonResponse(time === null ? response : { ...response, tradedAtLocal: time })
    }, ...handlers)
    renderWithProviders(<EditStockTradeModal trade={trade} onDone={onDone} />)
    return requests
  }

  const FIFO_CHOICES = choices([{ ...T1, selectedShares: 100 }, A1], '2026-11-24T10:00:00', {
    sellTradeId: 3,
    lotMode: 'FIFO',
  })

  it('defaults to the saved FIFO and changes to 指定 A1 100 (AC 8)', async () => {
    const onDone = vi.fn()
    const requests = openEdit(SALE_FIFO, FIFO_CHOICES, onDone, ({ method, url }) =>
      method === 'PUT' && url === '/api/stock-trades/3'
        ? jsonResponse({ ...SALE_SPECIFIED, hasAuditLog: true })
        : undefined,
    )
    await waitFor(() => {
      expect(lotRows('stock-edit')).toHaveLength(2)
    })
    expect(requests.some((r) => r.url === EDIT_URL)).toBe(true)
    expect(byTestId('stock-edit-lots')).toHaveAttribute('data-lot-mode', 'FIFO')
    expect(byTestId('stock-edit-shares')).toHaveValue('100')

    await userEvent.click(byTestId('stock-edit-lot-mode-specified'))
    // Prefilled with the sale's current lots (T1 100).
    const [t1, a1] = lotRows('stock-edit') as [HTMLElement, HTMLElement]
    expect(within(t1).getByTestId('stock-edit-lot-input')).toHaveValue('100')
    expect(within(a1).getByTestId('stock-edit-lot-input')).toHaveValue('')
    expect(byTestId('stock-edit-shares-total')).toHaveTextContent('合计 100 股')
    typeLotShares('stock-edit', 0, '')
    typeLotShares('stock-edit', 1, '100')
    await userEvent.click(byTestId('stock-edit-submit'))

    await waitFor(() => {
      expect(onDone).toHaveBeenCalled()
    })
    const put = requests.find((r) => r.method === 'PUT')
    expect(put?.body).toEqual({
      lotMode: 'SPECIFIED',
      selectedLots: [{ tradeId: 2, shares: 100 }],
      amount: '700.00',
      tradedAtLocal: '2026-11-24T10:00',
      note: null,
    })
    expect(put?.body).not.toHaveProperty('shares')
  })

  it('sends lotMode FIFO with shares and refetches for a changed time', async () => {
    const requests = openEdit(SALE_FIFO, FIFO_CHOICES, noop, ({ method }) =>
      method === 'PUT' ? jsonResponse(SALE_FIFO) : undefined,
    )
    await waitFor(() => {
      expect(lotRows('stock-edit')).toHaveLength(2)
    })
    fireEvent.change(byTestId('stock-edit-time'), { target: { value: '2026-11-24T11:00' } })
    await waitFor(() => {
      expect(requests.some((r) => r.url === `${EDIT_URL}?tradedAtLocal=2026-11-24T11%3A00`)).toBe(
        true,
      )
    })
    await userEvent.click(byTestId('stock-edit-submit'))
    await waitFor(() => {
      expect(requests.some((r) => r.method === 'PUT')).toBe(true)
    })
    expect(requests.find((r) => r.method === 'PUT')?.body).toEqual({
      lotMode: 'FIFO',
      shares: 100,
      amount: '700.00',
      tradedAtLocal: '2026-11-24T11:00',
      note: null,
    })
  })

  it('opens a specified sale in 指定批次 with its saved shares', async () => {
    openEdit(
      SALE_SPECIFIED,
      choices([T1, { ...A1, selectedShares: 100 }], '2026-11-24T10:00:00', {
        sellTradeId: 3,
        lotMode: 'SPECIFIED',
      }),
    )
    await waitFor(() => {
      expect(lotRows('stock-edit')).toHaveLength(2)
    })
    expect(byTestId('stock-edit-lots')).toHaveAttribute('data-lot-mode', 'SPECIFIED')
    const a1 = lotRows('stock-edit')[1] as HTMLElement
    expect(within(a1).getByTestId('stock-edit-lot-input')).toHaveValue('100')
    expect(byTestId('stock-edit-shares-total')).toHaveTextContent('合计 100 股')
    expect(screen.queryByTestId('stock-edit-shares')).not.toBeInTheDocument()
  })

  it('has no lot section when editing a 买入', () => {
    const requests = startFakeServer()
    renderWithProviders(
      <EditStockTradeModal
        trade={stockTrade({ id: 9, symbol: 'QRTV', shares: 10, amount: '70.00' })}
        onDone={noop}
      />,
    )
    expect(screen.queryByTestId('stock-edit-lots')).not.toBeInTheDocument()
    expect(requests.some((r) => r.url.includes('lot-choices'))).toBe(false)
  })
})

// ---------------------------------------------------------------------------

const QRTV_7_C: OptionPosition = {
  symbol: 'QRTV',
  expirationDate: '2026-12-18',
  strike: '7',
  optionType: 'CALL',
  contractLabel: 'QRTV 2026-12-18 7 C',
  direction: 'SHORT',
  contracts: 3,
  multiplier: 100,
  openingNetTotal: '45.00',
  averageNetPerContract: '15.00',
  frozenCash: '0.00',
  dte: 23,
  expirationStatus: 'OPEN',
  daysPastExpiration: 0,
  lotCount: 1,
  lots: [],
  closeAction: 'BTC',
  allowedCloseContracts: [3],
  closable: true,
  expiryPending: false,
  expirable: false,
  expiryContracts: 3,
  expiryAt: '2026-12-18T21:00:00Z',
  expiryAtLocal: '2026-12-18T16:00:00',
  assignable: true,
  assignChoices: [{ contracts: 3, shares: 300 }],
  assignmentDateMax: '2026-11-25',
  assignmentDateDefault: '2026-11-25',
  underlyingShares: 600,
}

const QRTV_6_P_SHORT: OptionPosition = {
  ...QRTV_7_C,
  strike: '6',
  optionType: 'PUT',
  contractLabel: 'QRTV 2026-12-18 6 P',
  frozenCash: '1800.00',
  underlyingShares: null,
}

const QRTV_8_P_LONG: OptionPosition = {
  ...QRTV_7_C,
  strike: '8',
  optionType: 'PUT',
  contractLabel: 'QRTV 2026-12-18 8 P',
  direction: 'LONG',
  contracts: 1,
  openingNetTotal: '-60.00',
  averageNetPerContract: '-60.00',
  closeAction: 'STC',
  allowedCloseContracts: [1],
  assignable: false,
  assignChoices: [],
  assignmentDateMax: null,
  assignmentDateDefault: null,
  exercisable: true,
  exerciseChoices: [{ contracts: 1, shares: 100 }],
  exerciseDateMax: '2026-11-25',
  exerciseDateDefault: '2026-11-25',
  availableCash: null,
  underlyingShares: 600,
  availableShares: 300,
}

const QRTV_8_C_LONG: OptionPosition = {
  ...QRTV_8_P_LONG,
  optionType: 'CALL',
  contractLabel: 'QRTV 2026-12-18 8 C',
  availableCash: '9000.00',
  underlyingShares: null,
  availableShares: null,
}

function optionResult(partial: Partial<OptionTrade>): OptionTrade {
  return {
    id: 4,
    symbol: 'QRTV',
    expirationDate: '2026-12-18',
    strike: '7',
    optionType: 'CALL',
    action: 'ASG',
    contracts: 3,
    multiplier: 100,
    netAmount: '0.00',
    tradedAt: '2026-11-25T21:00:00Z',
    tradedAtLocal: '2026-11-25T16:00:00',
    cashChange: '2100.00',
    frozenChange: '0.00',
    contractLabel: 'QRTV 2026-12-18 7 C',
    note: null,
    ledgerEntryId: 5,
    createdAt: '2026-11-25T22:30:00Z',
    coveredLots: null,
    realizedPnl: '0.00',
    hasAuditLog: false,
    expiredDirection: null,
    assignment: null,
    exercise: null,
    ...partial,
  }
}

/** Contract example (AC 4): 7 C assigned 3 contracts, 指定 A1 300. */
const CALL_ASG = optionResult({
  assignment: {
    assignmentDate: '2026-11-25',
    assignmentFee: '0.00',
    premium: '45.00',
    shares: 300,
    purchaseAmount: null,
    stockCost: null,
    stockCostPerShare: null,
    saleAmount: '2100.00',
    proceeds: '2145.00',
    soldCost: '1764.00',
    stockRealizedPnl: '381.00',
    lotMode: 'SPECIFIED',
    soldLots: [{ ...A1_SOLD_100, shares: 300, cost: '1764.00' }],
    stockTradeId: 3,
  },
})

/** AC 5: 8 P exercised 1 contract, 指定 A1 100. */
const PUT_EXR = optionResult({
  id: 5,
  strike: '8',
  optionType: 'PUT',
  action: 'EXR',
  contracts: 1,
  contractLabel: 'QRTV 2026-12-18 8 P',
  cashChange: '800.00',
  exercise: {
    exerciseDate: '2026-11-25',
    exerciseFee: '0.00',
    premium: '60.00',
    shares: 100,
    purchaseAmount: null,
    stockCost: null,
    stockCostPerShare: null,
    saleAmount: '800.00',
    proceeds: '740.00',
    soldCost: '588.00',
    stockRealizedPnl: '152.00',
    lotMode: 'SPECIFIED',
    soldLots: [A1_SOLD_100],
    stockTradeId: 4,
  },
})

describe('FEAT-054 被指派 (short call) and 行权 (long put) dialogs', () => {
  it('asks for the lots at the assignment date 16:00 and sends the specified lot (AC 4)', async () => {
    const requests = startFakeServer(
      lotChoicesHandler((_s, time) => choices([T1, A1], time)),
      ({ method, url }) =>
        method === 'POST' && url === '/api/option-trades/assignments'
          ? jsonResponse(CALL_ASG, 201)
          : undefined,
    )
    renderWithProviders(<AssignPositionModal position={QRTV_7_C} onDone={noop} />)
    await waitFor(() => {
      expect(lotRows('assign')).toHaveLength(2)
    })
    expect(lotChoiceRequests(requests).at(-1)?.get('tradedAtLocal')).toBe('2026-11-25T16:00')
    expect(lotChoiceRequests(requests).at(-1)?.get('symbol')).toBe('QRTV')
    expect(byTestId('assign-lots-required')).toHaveTextContent('需要 300 股')
    expect(byTestId('assign-lots')).toHaveAttribute('data-lot-mode', 'FIFO')

    await userEvent.click(byTestId('assign-lot-mode-specified'))
    expect(byTestId('assign-lots-total')).toHaveTextContent('合计 0 股')
    expect(byTestId('assign-submit')).toBeDisabled()
    typeLotShares('assign', 1, '300')
    expect(byTestId('assign-lots-total')).toHaveTextContent('合计 300 股')
    await userEvent.click(byTestId('assign-submit'))
    await screen.findByTestId('assign-result')

    expect(requests.find((r) => r.method === 'POST')?.body).toEqual({
      symbol: 'QRTV',
      expirationDate: '2026-12-18',
      strike: '7',
      optionType: 'CALL',
      contracts: 3,
      assignmentDate: '2026-11-25',
      assignmentFee: '0.00',
      selectedLots: [{ tradeId: 2, shares: 300 }],
      note: null,
    })
    expect(byTestId('assign-result-sold-lot-mode')).toHaveTextContent('指定')
    expect(byTestId('assign-result-sold-lots')).toHaveTextContent('交出的股票批次（指定）')
    expect(byTestId('assign-result-proceeds')).toHaveTextContent('2,145.00')
    expect(byTestId('assign-result-sold-cost')).toHaveTextContent('1,764.00')
    expect(byTestId('assign-result-stock-pnl')).toHaveTextContent('+381.00')
  })

  it('leaves selectedLots out in FIFO mode and refetches for a new date', async () => {
    const requests = startFakeServer(
      lotChoicesHandler((_s, time) => choices([T1, A1], time)),
      ({ method }) => (method === 'POST' ? jsonResponse(CALL_ASG, 201) : undefined),
    )
    renderWithProviders(<AssignPositionModal position={QRTV_7_C} onDone={noop} />)
    await waitFor(() => {
      expect(lotRows('assign')).toHaveLength(2)
    })
    fireEvent.change(byTestId('assign-date'), { target: { value: '2026-11-24' } })
    await waitFor(() => {
      expect(lotChoiceRequests(requests).at(-1)?.get('tradedAtLocal')).toBe('2026-11-24T16:00')
    })
    fireEvent.change(byTestId('assign-date'), { target: { value: '' } })
    expect(await screen.findByTestId('assign-lots-waiting')).toHaveTextContent(
      '填写指派日期后显示可扣批次',
    )
    fireEvent.change(byTestId('assign-date'), { target: { value: '2026-11-25' } })
    await waitFor(() => {
      expect(lotRows('assign')).toHaveLength(2)
    })
    await userEvent.click(byTestId('assign-submit'))
    await screen.findByTestId('assign-result')
    expect(requests.find((r) => r.method === 'POST')?.body).not.toHaveProperty('selectedLots')
  })

  it('shows a STOCK_LOTS_INVALID assignment rejection verbatim (AC 6)', async () => {
    const message = '所选批次合计 200 股，需要 300 股'
    startFakeServer(
      lotChoicesHandler((_s, time) => choices([T1, A1], time)),
      ({ method, url }) =>
        method === 'POST'
          ? jsonResponse(errorBody('STOCK_LOTS_INVALID', message, url), 422)
          : undefined,
    )
    renderWithProviders(<AssignPositionModal position={QRTV_7_C} onDone={noop} />)
    await waitFor(() => {
      expect(lotRows('assign')).toHaveLength(2)
    })
    await userEvent.click(byTestId('assign-lot-mode-specified'))
    typeLotShares('assign', 1, '200')
    await userEvent.click(byTestId('assign-submit'))
    expect(await screen.findByTestId('assign-error')).toHaveTextContent(message)
    expect(within(lotRows('assign')[1] as HTMLElement).getByTestId('assign-lot-input')).toHaveValue(
      '200',
    )
  })

  it('has no lot section for a short put assignment (buys shares)', () => {
    const requests = startFakeServer()
    renderWithProviders(<AssignPositionModal position={QRTV_6_P_SHORT} onDone={noop} />)
    expect(screen.queryByTestId('assign-lots')).not.toBeInTheDocument()
    expect(lotChoiceRequests(requests)).toHaveLength(0)
  })

  it('exercises a long put delivering a specified lot (AC 5)', async () => {
    const requests = startFakeServer(
      lotChoicesHandler((_s, time) => choices([T1, A1], time)),
      ({ method, url }) =>
        method === 'POST' && url === '/api/option-trades/exercises'
          ? jsonResponse(PUT_EXR, 201)
          : undefined,
    )
    renderWithProviders(<ExercisePositionModal position={QRTV_8_P_LONG} onDone={noop} />)
    await waitFor(() => {
      expect(lotRows('exercise')).toHaveLength(2)
    })
    expect(lotChoiceRequests(requests).at(-1)?.get('tradedAtLocal')).toBe('2026-11-25T16:00')
    expect(byTestId('exercise-lots-required')).toHaveTextContent('需要 100 股')
    await userEvent.click(byTestId('exercise-lot-mode-specified'))
    typeLotShares('exercise', 1, '100')
    await userEvent.click(byTestId('exercise-submit'))
    await screen.findByTestId('exercise-result')

    expect(requests.find((r) => r.method === 'POST')?.body).toEqual({
      symbol: 'QRTV',
      expirationDate: '2026-12-18',
      strike: '8',
      optionType: 'PUT',
      contracts: 1,
      exerciseDate: '2026-11-25',
      exerciseFee: '0.00',
      selectedLots: [{ tradeId: 2, shares: 100 }],
      note: null,
    })
    expect(byTestId('exercise-result-sold-lot-mode')).toHaveTextContent('指定')
    expect(byTestId('exercise-result-sold-lots')).toHaveTextContent('交出的股票批次（指定）')
  })

  it('has no lot section for a long call exercise (buys shares)', () => {
    const requests = startFakeServer()
    renderWithProviders(<ExercisePositionModal position={QRTV_8_C_LONG} onDone={noop} />)
    expect(screen.queryByTestId('exercise-lots')).not.toBeInTheDocument()
    expect(lotChoiceRequests(requests)).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------

const CLOSED_SALE: ClosedStockRecord = {
  type: 'STOCK',
  id: 3,
  accountId: 2,
  accountName: '甲',
  tradedAt: '2026-11-24T15:00:00Z',
  tradedAtLocal: '2026-11-24T10:00:00',
  symbol: 'QRTV',
  expirationDate: null,
  strike: null,
  optionType: null,
  contractLabel: null,
  action: 'SELL',
  closedDirection: null,
  contracts: null,
  multiplier: null,
  shares: 100,
  openingNetTotal: '-588.00',
  openingNetPerContract: null,
  costPerShare: '5.8800',
  closeNetAmount: '700.00',
  closeNetPerContract: null,
  pricePerShare: '7.0000',
  realizedPnl: '112.00',
  note: null,
  coveredLots: null,
  soldLots: [
    {
      tradeId: 2,
      type: 'ASSIGN_BUY',
      tradedAt: '2026-11-20T21:00:00Z',
      tradedAtLocal: '2026-11-20T16:00:00',
      tradeDate: null,
      shares: 100,
      netAmount: '-588.00',
    },
  ],
  lotMode: 'SPECIFIED',
  assignment: null,
  hasAuditLog: false,
}

describe('FEAT-054 saved lot mode in lists (AC 10)', () => {
  it('stock trade list: the sale expands to 指派买入 2026-11-20 16:00 100 股 588.00 marked 指定', async () => {
    renderWithProviders(
      <StockTradeTable
        trades={[SALE_SPECIFIED]}
        loading={false}
        empty={null}
        onSymbolClick={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    )
    await userEvent.click(within(byTestId('stock-row')).getByTestId('stock-expand'))
    const detail = await screen.findByTestId('stock-sold-detail')
    expect(within(detail).getByTestId('stock-sold-lot-mode')).toHaveTextContent('指定')
    expect(detail).toHaveTextContent('被卖出批次（指定）')
    const row = within(detail).getByTestId('sold-lot-row')
    expect(row).toHaveTextContent('指派买入 #2')
    expect(row).toHaveTextContent('2026-11-20 16:00')
    expect(row).toHaveTextContent('100 股')
    expect(row).toHaveTextContent('588.00')
  })

  it('an older record without lotMode reads FIFO', async () => {
    renderWithProviders(
      <StockTradeTable
        trades={[{ ...SALE_FIFO, lotMode: undefined }]}
        loading={false}
        empty={null}
        onSymbolClick={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    )
    await userEvent.click(within(byTestId('stock-row')).getByTestId('stock-expand'))
    expect(await screen.findByTestId('stock-sold-lot-mode')).toHaveTextContent('FIFO')
  })

  it('closed records: the stock row expands with 指定', async () => {
    renderWithProviders(<ClosedTradeTable trades={[CLOSED_SALE]} loading={false} empty={null} />)
    await userEvent.click(within(byTestId('closed-row')).getByTestId('closed-expand'))
    expect(await screen.findByTestId('closed-sold-lot-mode')).toHaveTextContent('指定')
    const lot = screen.getByTestId('closed-sold-lot-row')
    expect(lot).toHaveTextContent('指派买入')
    expect(lot).toHaveTextContent('2026-11-20 16:00')
    expect(lot).toHaveTextContent('−588.00')
  })

  it('全部账户: no 修改 on the sale, but its lots and mode still show', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    mockFetch({ accounts: false }).mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === '/api/accounts') {
        return Promise.resolve(
          jsonResponse([
            { id: 2, name: '甲', brokerNote: null, createdAt: '2026-11-01T15:00:00Z' },
            { id: 3, name: '乙', brokerNote: null, createdAt: '2026-11-01T15:00:00Z' },
          ]),
        )
      }
      return Promise.reject(new Error(`Unexpected request ${url}`))
    })
    renderWithProviders(
      <>
        <StockTradeTable
          trades={[SALE_SPECIFIED]}
          loading={false}
          empty={null}
          onSymbolClick={noop}
          onEdit={noop}
          onDelete={noop}
        />
        <ClosedTradeTable trades={[CLOSED_SALE]} loading={false} empty={null} />
      </>,
    )
    const row = await screen.findByTestId('stock-row')
    await waitFor(() => {
      expect(within(row).getByTestId('stock-cell-account')).toHaveTextContent('甲')
    })
    expect(within(row).queryByTestId('stock-edit')).not.toBeInTheDocument()
    await userEvent.click(within(row).getByTestId('stock-expand'))
    expect(await screen.findByTestId('stock-sold-lot-mode')).toHaveTextContent('指定')
    await userEvent.click(within(byTestId('closed-row')).getByTestId('closed-expand'))
    expect(await screen.findByTestId('closed-sold-lot-mode')).toHaveTextContent('指定')
  })
})

// ---------------------------------------------------------------------------

describe('FEAT-054 audit snapshots', () => {
  const auditLot = (lot: StockSoldLot) => ({
    tradeId: lot.tradeId,
    type: lot.type,
    tradedAt: lot.tradedAt,
    tradedAtLocal: lot.tradedAtLocal,
    tradeDate: lot.tradeDate,
    shares: lot.shares,
  })
  const snapshot = {
    id: 3,
    type: 'SELL',
    symbol: 'QRTV',
    shares: 100,
    amount: '700.00',
    tradedAtLocal: '2026-11-24T10:00:00',
    tradeDate: null,
    note: null,
    cashChange: '700.00',
  }

  it('shows 被卖出批次 before / after of an edited sale (AC 8)', async () => {
    const edited: AuditRecord = {
      id: 12,
      operatedAt: '2026-11-25T22:40:00Z',
      operation: 'UPDATE',
      objectType: 'STOCK_TRADE',
      objectId: 3,
      summary: '修改 卖出 QRTV 100 股',
      before: {
        ...snapshot,
        lotMode: 'FIFO',
        selectedLots: [auditLot((SALE_FIFO.soldLots ?? [])[0] as StockSoldLot)],
      },
      after: { ...snapshot, lotMode: 'SPECIFIED', selectedLots: [auditLot(A1_SOLD_100)] },
      changes: [
        {
          field: 'selectedLots',
          label: '被卖出批次',
          before: '转入 2026-11-05 100 股（FIFO）',
          after: '指派买入 2026-11-20 16:00 100 股（指定）',
          text: '被卖出批次：转入 2026-11-05 100 股（FIFO） → 指派买入 2026-11-20 16:00 100 股（指定）',
        },
      ],
      sideEffects: [],
    }
    const legacy: AuditRecord = { ...edited, id: 11, before: snapshot, after: snapshot, changes: [] }
    renderWithProviders(<AuditTable records={[edited, legacy]} loading={false} empty={null} />)
    expect(screen.getAllByTestId('audit-cell-changes')[0]).toHaveTextContent(
      '被卖出批次：转入 2026-11-05 100 股（FIFO） → 指派买入 2026-11-20 16:00 100 股（指定）',
    )
    await userEvent.click(screen.getAllByTestId('audit-expand')[0] as HTMLElement)
    const detail = await screen.findByTestId('audit-detail')
    expect(within(detail).getByTestId('audit-before-selectedLots')).toHaveTextContent(
      '转入 2026-11-05 100 股（FIFO）',
    )
    expect(within(detail).getByTestId('audit-after-selectedLots')).toHaveTextContent(
      '指派买入 2026-11-20 16:00 100 股（指定）',
    )
  })

  it('shows the delivered stock lots of a deleted call 被指派', async () => {
    const deleted: AuditRecord = {
      id: 13,
      operatedAt: '2026-11-25T22:50:00Z',
      operation: 'DELETE',
      objectType: 'OPTION_TRADE',
      objectId: 4,
      summary: '被指派 QRTV 2026-12-18 7 C 3 张（卖出 300 股 QRTV）',
      before: {
        id: 4,
        symbol: 'QRTV',
        optionType: 'CALL',
        contractLabel: 'QRTV 2026-12-18 7 C',
        action: 'ASG',
        contracts: 3,
        multiplier: 100,
        netAmount: '0.00',
        tradedAtLocal: '2026-11-25T16:00:00',
        note: null,
        cashChange: '2100.00',
        frozenChange: '0.00',
        assignmentDate: '2026-11-25',
        assignmentFee: '0.00',
        shares: 300,
        premium: '45.00',
        saleAmount: '2100.00',
        proceeds: '2145.00',
        soldCost: '1764.00',
        stockRealizedPnl: '381.00',
        stockTradeId: 3,
        lotMode: 'SPECIFIED',
        selectedLots: [auditLot({ ...A1_SOLD_100, shares: 300 })],
      },
      after: null,
      changes: [],
      sideEffects: [],
    }
    renderWithProviders(<AuditTable records={[deleted]} loading={false} empty={null} />)
    await userEvent.click(byTestId('audit-expand'))
    const detail = await screen.findByTestId('audit-detail')
    expect(within(detail).getByTestId('audit-before-selectedLots')).toHaveTextContent(
      '指派买入 2026-11-20 16:00 300 股（指定）',
    )
    expect(detail).toHaveTextContent('交出的股票批次')
  })
})
