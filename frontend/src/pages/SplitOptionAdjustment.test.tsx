import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AdjustedContract,
  ApiErrorResponse,
  AuditRecord,
  OptionPosition,
  OptionTrade,
  StockPosition,
  StockSplitDetail,
  StockSplitOption,
  StockSplitPreview,
  StockTrade,
} from '../api/types'
import { AuditTable } from '../components/audit/AuditTable'
import { PositionTable } from '../components/position/PositionTable'
import { StockPositionsCard } from '../components/stock/StockPositionsCard'
import { StockSplitDetail as StockSplitDetailView } from '../components/stock/StockSplitDetail'
import { TradeTable } from '../components/trade/TradeTable'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import { stockTrade } from '../test/stockFixtures'
import userEvent from '../test/userEvent'

// FEAT-062 scene P with the fictional ticker ZEXA: 100 股 ZEXA, STO ZEXA 2027-01-15 5C 1 张 (#1,
// 13.80); 合股 8 : 1 on 2026-12-07 (stock record #2) moves it to ZEXA1 2027-01-15 5C (SPLIT_REMOVE
// #2, SPLIT_OPEN #3, adjusted contract #1). Every value is the backend's.

const noop = () => undefined

afterEach(() => {
  vi.useRealTimers()
})

function freezeDate() {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-08T15:00:00Z'))
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
}

function bodyOf(init: RequestInit | undefined): unknown {
  return typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
}

function error(
  code: string,
  message: string,
  status = 422,
  details: ApiErrorResponse['details'] = [],
) {
  const body: ApiErrorResponse = {
    code,
    message,
    status,
    path: '/api/stock-splits',
    timestamp: '2026-12-08T15:00:00Z',
    details,
  }
  return jsonResponse(body, status)
}

const OPTION: StockSplitOption = {
  symbol: 'ZEXA',
  expirationDate: '2027-01-15',
  strike: '5',
  optionType: 'CALL',
  contractLabel: 'ZEXA 2027-01-15 5 C',
  direction: 'SHORT',
  contracts: 1,
  multiplier: 100,
  openingNetTotal: '13.80',
  averageNetPerContract: '13.80',
  frozenCash: '0.00',
  lots: [
    {
      tradeId: 1,
      action: 'STO',
      tradedAt: '2026-11-25T15:00:00Z',
      tradedAtLocal: '2026-11-25T10:00:00',
      contracts: 1,
      netAmount: '13.80',
      frozen: '0.00',
      adjustedTradeId: null,
    },
  ],
  newSymbol: 'ZEXA1',
  newSymbolDefault: 'ZEXA1',
  newSymbolProblem: null,
  newContractLabel: 'ZEXA1 2027-01-15 5 C',
  deliverableSymbol: 'ZEXA',
  deliverableSharesPerContract: 12,
  deliverableCashPerContract: null,
  coveredShares: 12,
  adjustedContractId: null,
  removeTradeId: null,
}

const DETAIL: StockSplitDetail = {
  kind: 'REVERSE_SPLIT',
  ratioOld: 8,
  ratioNew: 1,
  ratioLabel: '合股 8 : 1',
  effectiveDate: '2026-12-07',
  effectiveAt: '2026-12-07T14:30:00Z',
  effectiveAtLocal: '2026-12-07T09:30:00',
  sharesBefore: 100,
  sharesAfter: 12,
  costBefore: '1000.00',
  costAfter: '960.00',
  averageCostAfter: '80.0000',
  fraction: null,
  lots: [
    {
      tradeId: 1,
      type: 'TRANSFER_IN',
      tradedAt: '2026-10-01T04:00:00Z',
      tradedAtLocal: '2026-10-01T00:00:00',
      tradeDate: '2026-10-01',
      sharesBefore: 100,
      costBefore: '1000.00',
      sharesAfter: 12,
      costAfter: '960.00',
      costPerShareAfter: '80.0000',
      fractionSource: false,
    },
  ],
  options: [OPTION],
}

const PREVIEW: StockSplitPreview = { symbol: 'ZEXA', ...DETAIL }

const SPLIT: StockTrade = stockTrade({
  id: 2,
  type: 'SPLIT',
  symbol: 'ZEXA',
  shares: null,
  fractionalShares: null,
  amount: null,
  cashChange: '0.00',
  pricePerShare: null,
  tradedAt: '2026-12-07T14:30:00Z',
  tradedAtLocal: '2026-12-07T09:30:00',
  tradeDate: '2026-12-07',
  ledgerEntryId: null,
  splitTradeId: null,
  editable: false,
  deletable: true,
  split: DETAIL,
})

const ZEXA_ROW: StockPosition = {
  symbol: 'ZEXA',
  shares: 100,
  totalCost: '1000.00',
  averageCost: '10.0000',
  lotCount: 1,
  lots: [],
}

type Handler = (url: string, init: RequestInit | undefined) => Response | undefined

function mockStock(handler: Handler) {
  const fetchMock = mockFetch()
  fetchMock.mockImplementation((input, init) => {
    const url = urlOf(input)
    const answer = handler(url, init)
    if (answer !== undefined) return Promise.resolve(answer)
    if (url === '/api/stock-positions') {
      return Promise.resolve(jsonResponse({ positionCount: 1, positions: [ZEXA_ROW] }))
    }
    return Promise.resolve(jsonResponse({}))
  })
  return fetchMock
}

function calls(fetchMock: ReturnType<typeof mockFetch>, url: string, method: string) {
  return fetchMock.mock.calls.filter(
    ([input, init]) => urlOf(input) === url && (init?.method ?? 'GET') === method,
  )
}

async function openSplitDialog() {
  renderWithProviders(<StockPositionsCard />)
  await userEvent.click(await screen.findByTestId('stock-position-split'))
  const modal = await screen.findByTestId('split-modal')
  const date = within(modal).getByTestId('split-effective-date')
  await userEvent.clear(date)
  await userEvent.type(date, '2026-12-07')
  await userEvent.type(within(modal).getByTestId('split-ratio-old'), '8')
  await userEvent.type(within(modal).getByTestId('split-ratio-new'), '1')
  return modal
}

const SPLIT_BODY = {
  symbol: 'ZEXA',
  effectiveDate: '2026-12-07',
  ratioOld: 8,
  ratioNew: 1,
  note: null,
}

const ADJUSTMENT = { expirationDate: '2027-01-15', strike: '5', optionType: 'CALL' }

describe('拆股对话框的期权区（FEAT-062）', () => {
  it('试算 lists the affected option with the prefilled 新代码; 保存 sends optionAdjustments', async () => {
    freezeDate()
    const fetchMock = mockStock((url, init) => {
      if (url === '/api/stock-splits/preview' && init?.method === 'POST')
        return jsonResponse(PREVIEW)
      if (url === '/api/stock-splits' && init?.method === 'POST') return jsonResponse(SPLIT, 201)
      return undefined
    })
    const modal = await openSplitDialog()
    await userEvent.click(within(modal).getByTestId('split-preview-button'))

    const row = await within(modal).findByTestId('split-preview-option-row')
    expect(row).toHaveAttribute('data-contract', 'ZEXA 2027-01-15 5 C')
    expect(within(row).getByTestId('split-preview-option-old')).toHaveTextContent(
      'ZEXA 2027-01-15 5C 空头 1 张，开仓净额 13.80',
    )
    expect(within(row).getByTestId('split-option-new-symbol')).toHaveValue('ZEXA1')
    expect(row).toHaveTextContent('请按券商显示的新代码填写')
    expect(within(row).getByTestId('split-preview-option-carry')).toHaveTextContent(
      '结转开仓净额 13.80（每张 13.80）；每张交割 12 股 + 现金（未定）；覆盖 12 股',
    )
    const [preview] = calls(fetchMock, '/api/stock-splits/preview', 'POST')
    expect(bodyOf(preview?.[1])).toEqual({ ...SPLIT_BODY, optionAdjustments: [] })

    // Editing the 新代码 keeps the preview.
    const input = within(row).getByTestId('split-option-new-symbol')
    await userEvent.clear(input)
    await userEvent.type(input, 'zexa2')
    expect(within(modal).getByTestId('split-preview-summary')).toBeInTheDocument()

    await userEvent.click(within(modal).getByTestId('split-submit'))
    await waitFor(() => {
      expect(screen.queryByTestId('split-modal')).not.toBeInTheDocument()
    })
    const [save] = calls(fetchMock, '/api/stock-splits', 'POST')
    expect(bodyOf(save?.[1])).toEqual({
      ...SPLIT_BODY,
      optionAdjustments: [{ ...ADJUSTMENT, newSymbol: 'zexa2' }],
    })
  })

  it('checks the 新代码 before saving and shows the preview problem and backend rejections', async () => {
    freezeDate()
    let previews = 0
    const fetchMock = mockStock((url, init) => {
      if (url === '/api/stock-splits/preview' && init?.method === 'POST') {
        previews += 1
        if (previews === 1) return jsonResponse(PREVIEW)
        return jsonResponse({
          ...PREVIEW,
          options: [
            { ...OPTION, newSymbol: 'ZEXB', newSymbolProblem: 'ZEXB 2027-01-15 5C 已存在' },
          ],
        })
      }
      if (url === '/api/stock-splits' && init?.method === 'POST') {
        return error('STOCK_SPLIT_ADJUSTED_CONTRACT_EXISTS', 'ZEXB 2027-01-15 5C 已存在')
      }
      return undefined
    })
    const modal = await openSplitDialog()
    await userEvent.click(within(modal).getByTestId('split-preview-button'))
    const input = await within(modal).findByTestId('split-option-new-symbol')

    // Empty / same as the stock: caught before any save.
    await userEvent.clear(input)
    await userEvent.click(within(modal).getByTestId('split-submit'))
    expect(await within(modal).findByTestId('split-option-error')).toHaveTextContent(
      '请填写 ZEXA 2027-01-15 5C 调整后的代码',
    )
    await userEvent.type(input, 'zexa')
    expect(within(modal).queryByTestId('split-option-error')).not.toBeInTheDocument()
    await userEvent.click(within(modal).getByTestId('split-submit'))
    expect(await within(modal).findByTestId('split-option-error')).toHaveTextContent(
      '调整后代码不能与标的相同',
    )
    expect(calls(fetchMock, '/api/stock-splits', 'POST')).toHaveLength(0)

    // The preview reports the problem of the symbol it was sent.
    await userEvent.clear(input)
    await userEvent.type(input, 'ZEXB')
    await userEvent.click(within(modal).getByTestId('split-preview-button'))
    expect(await within(modal).findByTestId('split-option-problem')).toHaveTextContent(
      'ZEXB 2027-01-15 5C 已存在',
    )
    const [, second] = calls(fetchMock, '/api/stock-splits/preview', 'POST')
    expect(bodyOf(second?.[1])).toEqual({
      ...SPLIT_BODY,
      optionAdjustments: [{ ...ADJUSTMENT, newSymbol: 'ZEXB' }],
    })

    await userEvent.click(within(modal).getByTestId('split-submit'))
    const alert = await within(modal).findByTestId('split-error')
    expect(alert).toHaveAttribute('data-error-code', 'STOCK_SPLIT_ADJUSTED_CONTRACT_EXISTS')
    expect(alert).toHaveTextContent('ZEXB 2027-01-15 5C 已存在')
  })

  it('without a 试算 sends optionAdjustments [] and shows SYMBOL_REQUIRED; 400 details go to the row', async () => {
    freezeDate()
    let saves = 0
    const fetchMock = mockStock((url, init) => {
      if (url === '/api/stock-splits/preview' && init?.method === 'POST')
        return jsonResponse(PREVIEW)
      if (url === '/api/stock-splits' && init?.method === 'POST') {
        saves += 1
        return saves === 1
          ? error('STOCK_SPLIT_OPTION_SYMBOL_REQUIRED', '请填写 ZEXA 2027-01-15 5C 调整后的代码')
          : error('VALIDATION_ERROR', 'Request validation failed', 400, [
              { field: 'optionAdjustments[0].newSymbol', message: '调整后代码最多 10 个字符' },
            ])
      }
      return undefined
    })
    const modal = await openSplitDialog()
    await userEvent.click(within(modal).getByTestId('split-submit'))
    const alert = await within(modal).findByTestId('split-error')
    expect(alert).toHaveAttribute('data-error-code', 'STOCK_SPLIT_OPTION_SYMBOL_REQUIRED')
    expect(alert).toHaveTextContent('请填写 ZEXA 2027-01-15 5C 调整后的代码')
    const [first] = calls(fetchMock, '/api/stock-splits', 'POST')
    expect(bodyOf(first?.[1])).toEqual({ ...SPLIT_BODY, optionAdjustments: [] })

    await userEvent.click(within(modal).getByTestId('split-preview-button'))
    await within(modal).findByTestId('split-option-new-symbol')
    await userEvent.click(within(modal).getByTestId('split-submit'))
    expect(await within(modal).findByTestId('split-option-error')).toHaveTextContent(
      '调整后代码最多 10 个字符',
    )
    expect(within(modal).queryByTestId('split-error')).not.toBeInTheDocument()
  })

  it('a saved split shows its options with the adjusted contract', () => {
    renderWithProviders(
      <StockSplitDetailView
        detail={{
          ...DETAIL,
          options: [{ ...OPTION, adjustedContractId: 1, removeTradeId: 2 }],
        }}
        testIdPrefix="stock-split-detail"
      />,
    )
    expect(screen.getByTestId('stock-split-detail-option-old')).toHaveTextContent(
      'ZEXA 2027-01-15 5C 空头 1 张，开仓净额 13.80',
    )
    expect(screen.getByTestId('stock-split-detail-option-new')).toHaveTextContent(
      '→ ZEXA1 2027-01-15 5 C',
    )
    expect(screen.getByTestId('stock-split-detail-option-carry')).toHaveTextContent(
      '结转开仓净额 13.80（每张 13.80）',
    )
    expect(screen.queryByTestId('split-option-new-symbol')).not.toBeInTheDocument()
  })
})

function adjustedPosition(partial: Partial<OptionPosition> = {}): OptionPosition {
  return {
    symbol: 'ZEXA1',
    expirationDate: '2027-01-15',
    strike: '5',
    optionType: 'CALL',
    contractLabel: 'ZEXA1 2027-01-15 5 C',
    direction: 'SHORT',
    contracts: 1,
    multiplier: 100,
    openingNetTotal: '13.80',
    averageNetPerContract: '13.80',
    frozenCash: '0.00',
    dte: 38,
    remainingTradingDays: 26,
    expirationStatus: 'ACTIVE',
    daysPastExpiration: 0,
    lotCount: 1,
    lots: [
      {
        tradeId: 3,
        action: 'SPLIT_OPEN',
        tradedAt: '2026-11-25T15:00:00Z',
        tradedAtLocal: '2026-11-25T10:00:00',
        originalContracts: 1,
        remainingContracts: 1,
        originalNetAmount: '13.80',
        remainingNetAmount: '13.80',
        originalFrozen: '0.00',
        remainingFrozen: '0.00',
        note: null,
        marketValue: '0.00',
        unrealizedPnl: '13.80',
        unrealizedPnlPercent: '100.00',
        unrealizedStatus: 'OK',
        unrealizedLabel: null,
        closeDefault: true,
        carriedFrom: { tradeId: 1, action: 'STO' },
      },
    ],
    closeAction: 'BTC',
    allowedCloseContracts: [1],
    closable: true,
    expiryPending: false,
    expirable: false,
    expiryContracts: 1,
    expiryAt: '2027-01-15T21:00:00Z',
    expiryAtLocal: '2027-01-15T16:00:00',
    assignable: false,
    assignChoices: [],
    assignmentDateMax: null,
    assignmentDateDefault: null,
    exercisable: false,
    expirationAdjustable: false,
    marketValue: '0.00',
    unrealizedPnl: '13.80',
    unrealizedPnlPercent: '100.00',
    unrealizedStatus: 'OK',
    unrealizedLabel: null,
    greeks: {
      status: 'NOT_APPLICABLE',
      label: '—',
      source: null,
      ivPercent: null,
      deltaPerContract: null,
      deltaPosition: null,
      gammaPerContract: null,
      gammaPosition: null,
      thetaPerContract: null,
      thetaPosition: null,
      vegaPerContract: null,
      vegaPosition: null,
      quoteTime: null,
      quoteTimeLocal: null,
      manualMarkNote: null,
    },
    adjusted: true,
    adjustedContractId: 1,
    deliverableSymbol: 'ZEXA',
    deliverableSharesPerContract: 12,
    deliverableCashPerContract: null,
    deliverableCashPending: true,
    adjustmentLabel: '调整后（每张 12 股 + 现金）',
    splitTradeId: 2,
    splitRatioLabel: '合股 8 : 1',
    splitEffectiveDate: '2026-12-07',
    valuationSource: 'DELIVERABLE',
    valuationLabel: '按交割物估值、交割现金未定',
    deliverableValuePerContract: '0.00',
    ...partial,
  }
}

const ADJUSTED_CONTRACT: AdjustedContract = {
  id: 1,
  accountId: 2,
  accountName: '账户2',
  symbol: 'ZEXA1',
  expirationDate: '2027-01-15',
  strike: '5',
  optionType: 'CALL',
  contractLabel: 'ZEXA1 2027-01-15 5 C',
  multiplier: 100,
  originalContractLabel: 'ZEXA 2027-01-15 5 C',
  splitTradeId: 2,
  splitRatioLabel: '合股 8 : 1',
  splitEffectiveDate: '2026-12-07',
  deliverableSymbol: 'ZEXA',
  deliverableSharesPerContract: 12,
  deliverableCashPerContract: '22.50',
  deliverableCashPending: false,
  adjustmentLabel: '调整后（每张 12 股 + 现金 22.50）',
  hasAuditLog: true,
}

function renderPositions(positions: OptionPosition[], allAccounts = false) {
  renderWithProviders(
    <PositionTable
      positions={positions}
      loading={false}
      empty={null}
      onClosePosition={noop}
      onExpirePosition={noop}
      onAssignPosition={noop}
      onExercisePosition={noop}
      showGreeks
      allAccounts={allAccounts}
    />,
  )
}

describe('期权持仓的调整后合约（FEAT-062）', () => {
  it('shows the adjustment tag, valuation, Greeks "—", carried lot and 设置交割现金', async () => {
    mockFetch()
    renderPositions([adjustedPosition()])
    const row = await screen.findByTestId('position-row')
    expect(within(row).getByTestId('position-adjusted-tag')).toHaveTextContent(
      '调整后（每张 12 股 + 现金）',
    )
    expect(within(row).getByTestId('position-valuation-label')).toHaveTextContent(
      '按交割物估值、交割现金未定',
    )
    expect(within(row).getByTestId('position-valuation')).toHaveTextContent('每张 0.00')
    expect(within(row).getByTestId('position-valuation')).toHaveAttribute(
      'data-valuation-source',
      'DELIVERABLE',
    )
    expect(within(row).getAllByText('—').length).toBeGreaterThanOrEqual(5)
    expect(within(row).getByTestId('position-close')).toBeInTheDocument()
    expect(within(row).queryByTestId('position-assign')).not.toBeInTheDocument()
    expect(within(row).getByTestId('position-deliverable-cash-set')).toHaveTextContent(
      '设置交割现金',
    )

    await userEvent.click(within(row).getByTestId('position-expand'))
    const lot = await screen.findByTestId('lot-row')
    expect(within(lot).getByTestId('lot-cell-action')).toHaveTextContent('拆股调整开仓')
    expect(within(lot).getByTestId('lot-cell-carried-from')).toHaveTextContent('原 STO #1')
    expect(within(lot).getByTestId('lot-cell-time')).toHaveTextContent('2026-11-25 10:00')
  })

  it('a manual mark shows only its label; normal rows show no FEAT-062 marks', async () => {
    mockFetch()
    renderPositions([
      adjustedPosition({
        valuationSource: 'MANUAL_MARK',
        valuationLabel: '手动 mark',
        deliverableValuePerContract: null,
      }),
      adjustedPosition({
        symbol: 'ZEXA',
        contractLabel: 'ZEXA 2027-01-15 10 C',
        strike: '10',
        adjusted: false,
        adjustedContractId: null,
        adjustmentLabel: null,
        valuationSource: 'QUOTE',
        valuationLabel: null,
        deliverableValuePerContract: null,
        greeks: undefined,
      }),
    ])
    const [manual, normal] = await screen.findAllByTestId('position-row')
    expect(within(manual as HTMLElement).getByTestId('position-valuation')).toHaveTextContent(
      /^手动 mark$/,
    )
    expect(within(normal as HTMLElement).queryByTestId('position-adjusted-tag')).toBeNull()
    expect(within(normal as HTMLElement).queryByTestId('position-valuation')).toBeNull()
    expect(within(normal as HTMLElement).queryByTestId('position-deliverable-cash-set')).toBeNull()
  })

  it('设置交割现金: validates, PUTs the contract, clears to null and shows backend errors', async () => {
    let puts = 0
    const fetchMock = mockFetch()
    fetchMock.mockImplementation((input, init) => {
      const url = urlOf(input)
      if (url === '/api/adjusted-contracts/deliverable-cash' && init?.method === 'PUT') {
        puts += 1
        if (puts === 1) {
          return Promise.resolve(
            error('ADJUSTED_CONTRACT_NOT_FOUND', '该账户没有调整后合约 ZEXA1 2027-01-15 5C'),
          )
        }
        return Promise.resolve(jsonResponse(ADJUSTED_CONTRACT))
      }
      return Promise.resolve(jsonResponse({}))
    })
    renderPositions([adjustedPosition()])
    await userEvent.click(await screen.findByTestId('position-deliverable-cash-set'))
    const modal = await screen.findByTestId('deliverable-cash-modal')
    expect(within(modal).getByTestId('deliverable-cash-contract')).toHaveTextContent(
      'ZEXA1 2027-01-15 5 C',
    )
    const input = within(modal).getByTestId('deliverable-cash-input')
    expect(input).toHaveValue('')
    expect(within(modal).queryByTestId('deliverable-cash-clear')).not.toBeInTheDocument()

    await userEvent.type(input, '-1')
    await userEvent.click(within(modal).getByTestId('deliverable-cash-submit'))
    expect(await within(modal).findByText('每张交割现金不能为负数')).toBeInTheDocument()
    await userEvent.clear(input)
    await userEvent.type(input, '22.505')
    await userEvent.click(within(modal).getByTestId('deliverable-cash-submit'))
    expect(await within(modal).findByText('每张交割现金最多 2 位小数')).toBeInTheDocument()
    expect(calls(fetchMock, '/api/adjusted-contracts/deliverable-cash', 'PUT')).toHaveLength(0)

    await userEvent.clear(input)
    await userEvent.type(input, '22.50')
    await userEvent.click(within(modal).getByTestId('deliverable-cash-submit'))
    const alert = await within(modal).findByTestId('deliverable-cash-error')
    expect(alert).toHaveAttribute('data-error-code', 'ADJUSTED_CONTRACT_NOT_FOUND')
    expect(alert).toHaveTextContent('该账户没有调整后合约 ZEXA1 2027-01-15 5C')

    await userEvent.click(within(modal).getByTestId('deliverable-cash-submit'))
    await waitFor(() => {
      expect(screen.queryByTestId('deliverable-cash-modal')).not.toBeInTheDocument()
    })
    const sent = calls(fetchMock, '/api/adjusted-contracts/deliverable-cash', 'PUT')
    expect(bodyOf(sent[1]?.[1])).toEqual({
      symbol: 'ZEXA1',
      expirationDate: '2027-01-15',
      strike: '5',
      optionType: 'CALL',
      deliverableCashPerContract: '22.50',
    })
  })

  it('清空 sends null for a set value; 全部账户 has no 设置交割现金', async () => {
    const fetchMock = mockFetch()
    fetchMock.mockImplementation((input, init) => {
      if (urlOf(input) === '/api/adjusted-contracts/deliverable-cash' && init?.method === 'PUT') {
        return Promise.resolve(jsonResponse({ ...ADJUSTED_CONTRACT, deliverableCashPerContract: null }))
      }
      return Promise.resolve(jsonResponse({}))
    })
    renderPositions([
      adjustedPosition({
        deliverableCashPerContract: '22.50',
        deliverableCashPending: false,
        adjustmentLabel: '调整后（每张 12 股 + 现金 22.50）',
      }),
    ])
    await userEvent.click(await screen.findByTestId('position-deliverable-cash-set'))
    const modal = await screen.findByTestId('deliverable-cash-modal')
    expect(within(modal).getByTestId('deliverable-cash-input')).toHaveValue('22.50')
    await userEvent.click(within(modal).getByTestId('deliverable-cash-clear'))
    await waitFor(() => {
      expect(screen.queryByTestId('deliverable-cash-modal')).not.toBeInTheDocument()
    })
    const [put] = calls(fetchMock, '/api/adjusted-contracts/deliverable-cash', 'PUT')
    expect(bodyOf(put?.[1])).toMatchObject({ deliverableCashPerContract: null })
  })

  it('全部账户 mode hides the button', async () => {
    mockFetch()
    renderPositions([adjustedPosition({ accountId: 2, accountName: '账户2' })], true)
    const row = await screen.findByTestId('position-row')
    expect(within(row).getByTestId('position-adjusted-tag')).toBeInTheDocument()
    expect(within(row).queryByTestId('position-deliverable-cash-set')).toBeNull()
  })
})

function splitTrade(partial: Partial<OptionTrade> & Pick<OptionTrade, 'id' | 'action'>) {
  const base: OptionTrade = {
    id: partial.id,
    symbol: 'ZEXA1',
    expirationDate: '2027-01-15',
    strike: '5',
    optionType: 'CALL',
    action: partial.action,
    contracts: 1,
    multiplier: 100,
    netAmount: '13.80',
    tradedAt: '2026-12-07T14:30:00Z',
    tradedAtLocal: '2026-12-07T09:30:00',
    cashChange: '0.00',
    frozenChange: '0.00',
    contractLabel: 'ZEXA1 2027-01-15 5 C',
    note: null,
    ledgerEntryId: null,
    createdAt: '2026-12-08T15:00:00Z',
    coveredLots: null,
    realizedPnl: null,
    hasAuditLog: false,
    expiredDirection: null,
    assignment: null,
    splitTradeId: 2,
    splitDirection: 'SHORT',
    carriedFrom: null,
    adjustedContract: {
      id: 1,
      symbol: 'ZEXA1',
      contractLabel: 'ZEXA1 2027-01-15 5 C',
      originalContractLabel: 'ZEXA 2027-01-15 5 C',
      splitRatioLabel: '合股 8 : 1',
      splitEffectiveDate: '2026-12-07',
    },
    deliverableSymbol: 'ZEXA',
  }
  return { ...base, ...partial }
}

describe('期权交易列表的拆股记录（FEAT-062）', () => {
  it('shows 拆股移除 / 拆股调整开仓 with their split text and no 修改 / 删除', () => {
    const open = splitTrade({
      id: 3,
      action: 'SPLIT_OPEN',
      carriedFrom: {
        tradeId: 1,
        action: 'STO',
        tradedAt: '2026-11-25T15:00:00Z',
        tradedAtLocal: '2026-11-25T10:00:00',
      },
    })
    const remove = splitTrade({
      id: 2,
      action: 'SPLIT_REMOVE',
      symbol: 'ZEXA',
      contractLabel: 'ZEXA 2027-01-15 5 C',
      netAmount: '0.00',
      realizedPnl: '0.00',
    })
    renderWithProviders(
      <TradeTable
        trades={[open, remove]}
        loading={false}
        empty={null}
        onContractClick={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    )
    const [openRow, removeRow] = screen.getAllByTestId('trade-row')
    expect(openRow).toHaveTextContent('拆股调整开仓')
    expect(within(openRow as HTMLElement).getByTestId('trade-cell-split')).toHaveTextContent(
      '合股 8 : 1（生效日 2026-12-07），由 ZEXA 2027-01-15 5 C 结转，原 STO #1 2026-11-25 10:00',
    )
    expect(removeRow).toHaveTextContent('拆股移除')
    expect(within(removeRow as HTMLElement).getByTestId('trade-cell-split')).toHaveTextContent(
      '合股 8 : 1（生效日 2026-12-07），移到 ZEXA1 2027-01-15 5 C',
    )
    for (const row of [openRow, removeRow] as HTMLElement[]) {
      expect(within(row).queryByTestId('trade-edit')).toBeNull()
      expect(within(row).queryByTestId('trade-delete')).toBeNull()
      expect(within(row).getByTestId('trade-split-hint')).toHaveTextContent(
        '由拆股 / 合股生成，删除拆股 / 合股记录时一并删除',
      )
    }
  })
})

describe('审计：调整后合约（FEAT-062）', () => {
  it('shows the ADJUSTED_CONTRACT object and its deliverable cash before / after', async () => {
    const snapshot = {
      id: 1,
      symbol: 'ZEXA1',
      expirationDate: '2027-01-15',
      strike: '5',
      optionType: 'CALL',
      contractLabel: 'ZEXA1 2027-01-15 5 C',
      deliverableSymbol: 'ZEXA',
      deliverableSharesPerContract: 12,
      deliverableCashPerContract: null,
    }
    const record: AuditRecord = {
      id: 31,
      operation: 'UPDATE',
      objectType: 'ADJUSTED_CONTRACT',
      objectId: 1,
      summary: '调整后合约 ZEXA1 2027-01-15 5C（合股 8 : 1）',
      before: snapshot,
      after: { ...snapshot, deliverableCashPerContract: '22.50' },
      changes: [
        {
          field: 'deliverableCashPerContract',
          label: '每张交割现金',
          before: '—',
          after: '22.50',
          text: '每张交割现金：— → 22.50',
        },
      ],
      sideEffects: [],
      createdAt: '2026-12-08T15:00:00Z',
    } as unknown as AuditRecord
    renderWithProviders(<AuditTable records={[record]} loading={false} empty={null} />)
    const row = await screen.findByTestId('audit-row')
    expect(row).toHaveTextContent('调整后合约 #1')
    expect(row).toHaveTextContent('每张交割现金：— → 22.50')
    await userEvent.click(within(row).getByTestId('audit-expand'))
    const detail = await screen.findByTestId('audit-detail')
    expect(within(detail).getByTestId('audit-before-deliverableCashPerContract')).toHaveTextContent(
      '—',
    )
    expect(within(detail).getByTestId('audit-after-deliverableCashPerContract')).toHaveTextContent(
      '22.50',
    )
    expect(within(detail).getByTestId('audit-after-deliverableSharesPerContract')).toHaveTextContent(
      '12',
    )
  })
})
