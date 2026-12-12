import { screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ACCOUNT_STORAGE_KEY } from '../account/accountStorage'
import type {
  ApiErrorResponse,
  AuditRecord,
  ClosedStockRecord,
  StockPosition,
  StockPositionLot,
  StockSplitDetail,
  StockSplitPreview,
  StockTrade,
} from '../api/types'
import { AuditTable } from '../components/audit/AuditTable'
import { ClosedTradeTable } from '../components/closed/ClosedTradeTable'
import { StockPositionsCard } from '../components/stock/StockPositionsCard'
import { StockTradeTable } from '../components/stock/StockTradeTable'
import { jsonResponse, mockFetch, renderWithProviders } from '../test/render'
import { stockTrade } from '../test/stockFixtures'
import userEvent from '../test/userEvent'
import { StockTradesPage } from './StockTradesPage'

// FEAT-028 拆股 / 合股, scene S of the requirement with the fictional ticker ZEXA: T1 = 转入 100 股
// 1,000.00 (2026-10-01, stock record #1), T2 = 买入 34 股 272.00 (2026-11-10 10:00, #2), S1 卖出
// 10 股; 合股 8 : 1 on 2026-12-07 = record #4, its 零股现金 = record #5. Every value is the backend's.

const noop = () => undefined

afterEach(() => {
  vi.useRealTimers()
})

/** 2026-12-08 10:00 New York unless given. */
function freezeDate(iso = '2026-12-08T15:00:00Z') {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(iso))
}

const T1_REF = {
  tradeId: 1,
  type: 'TRANSFER_IN',
  tradedAt: '2026-10-01T04:00:00Z',
  tradedAtLocal: '2026-10-01T00:00:00',
  tradeDate: '2026-10-01',
} as const

const DETAIL: StockSplitDetail = {
  kind: 'REVERSE_SPLIT',
  ratioOld: 8,
  ratioNew: 1,
  ratioLabel: '合股 8 : 1',
  effectiveDate: '2026-12-07',
  effectiveAt: '2026-12-07T14:30:00Z',
  effectiveAtLocal: '2026-12-07T09:30:00',
  sharesBefore: 124,
  sharesAfter: 15,
  costBefore: '1172.00',
  costAfter: '1132.87',
  averageCostAfter: '75.5247',
  fraction: {
    fractionalShares: '0.5000',
    cost: '39.13',
    sourceLot: T1_REF,
    status: 'PENDING',
    cashTradeId: null,
    cashAmount: null,
    receivedDate: null,
    realizedPnl: null,
  },
  lots: [
    {
      ...T1_REF,
      sharesBefore: 90,
      costBefore: '900.00',
      sharesAfter: 11,
      costAfter: '860.87',
      costPerShareAfter: '78.2609',
      fractionSource: true,
    },
    {
      tradeId: 2,
      type: 'BUY',
      tradedAt: '2026-11-10T15:00:00Z',
      tradedAtLocal: '2026-11-10T10:00:00',
      tradeDate: null,
      sharesBefore: 34,
      costBefore: '272.00',
      sharesAfter: 4,
      costAfter: '272.00',
      costPerShareAfter: '68.0000',
      fractionSource: false,
    },
  ],
}

const PREVIEW: StockSplitPreview = {
  symbol: 'ZEXA',
  ...DETAIL,
  fraction: DETAIL.fraction && { ...DETAIL.fraction, status: null },
}

const SPLIT: StockTrade = stockTrade({
  id: 4,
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
  deletable: false,
  split: DETAIL,
})

const SETTLED_SPLIT: StockTrade = {
  ...SPLIT,
  split: {
    ...DETAIL,
    fraction: DETAIL.fraction && {
      ...DETAIL.fraction,
      status: 'SETTLED',
      cashTradeId: 5,
      cashAmount: '46.00',
      receivedDate: '2026-12-10',
      realizedPnl: '6.87',
    },
  },
}

const FRACTION_CASH: StockTrade = stockTrade({
  id: 5,
  type: 'FRACTION_CASH',
  symbol: 'ZEXA',
  shares: null,
  fractionalShares: '0.5000',
  amount: '46.00',
  cashChange: '46.00',
  pricePerShare: '92.0000',
  tradedAt: '2026-12-10T21:00:00Z',
  tradedAtLocal: '2026-12-10T16:00:00',
  tradeDate: '2026-12-10',
  ledgerEntryId: 4,
  soldCost: '39.13',
  realizedPnl: '6.87',
  splitTradeId: 4,
  editable: false,
  deletable: false,
  split: null,
})

function lot(partial: Partial<StockPositionLot> & { tradeId: number }): StockPositionLot {
  return {
    ...T1_REF,
    originalShares: 100,
    remainingShares: 11,
    originalCost: '1000.00',
    remainingCost: '860.87',
    costPerShare: '78.2609',
    note: null,
    marketValue: '990.00',
    unrealizedPnl: '129.13',
    unrealizedPnlPercent: '15.00',
    unrealizedStatus: 'OK',
    unrealizedLabel: null,
    splitAdjustments: [
      {
        splitTradeId: 4,
        effectiveDate: '2026-12-07',
        ratioOld: 8,
        ratioNew: 1,
        ratioLabel: '合股 8 : 1',
        sharesBefore: 90,
        sharesAfter: 11,
        costBefore: '900.00',
        costAfter: '860.87',
      },
    ],
    ...partial,
  }
}

const PENDING = {
  splitTradeId: 4,
  effectiveDate: '2026-12-07',
  ratioOld: 8,
  ratioNew: 1,
  ratioLabel: '合股 8 : 1',
  fractionalShares: '0.5000',
  cost: '39.13',
  sourceLot: T1_REF,
}

const ZEXA_ROW: StockPosition = {
  accountId: 2,
  accountName: '账户2',
  symbol: 'ZEXA',
  shares: 15,
  coveredShares: 0,
  availableShares: 15,
  totalCost: '1132.87',
  averageCost: '75.5247',
  marketValue: '1350.00',
  unrealizedPnl: '217.13',
  unrealizedPnlPercent: '19.17',
  unrealizedStatus: 'OK',
  unrealizedLabel: null,
  pendingFractionalShares: '0.5000',
  pendingFractions: [PENDING],
  lotCount: 2,
  lots: [
    lot({ tradeId: 1 }),
    lot({
      tradeId: 2,
      type: 'BUY',
      tradedAt: '2026-11-10T15:00:00Z',
      tradedAtLocal: '2026-11-10T10:00:00',
      tradeDate: null,
      originalShares: 34,
      remainingShares: 4,
      originalCost: '272.00',
      remainingCost: '272.00',
      costPerShare: '68.0000',
      marketValue: '360.00',
      unrealizedPnl: '88.00',
      unrealizedPnlPercent: '32.35',
      splitAdjustments: [
        {
          splitTradeId: 4,
          effectiveDate: '2026-12-07',
          ratioOld: 8,
          ratioNew: 1,
          ratioLabel: '合股 8 : 1',
          sharesBefore: 34,
          sharesAfter: 4,
          costBefore: '272.00',
          costAfter: '272.00',
        },
      ],
    }),
  ],
}

/** Scenario 5: only the pending fraction is left (0 shares). */
const ZERO_ROW: StockPosition = {
  accountId: 2,
  accountName: '账户2',
  symbol: 'ZEXB',
  shares: 0,
  coveredShares: 0,
  availableShares: 0,
  totalCost: '0.00',
  averageCost: null,
  marketValue: '0.00',
  unrealizedPnl: '0.00',
  unrealizedPnlPercent: null,
  unrealizedStatus: 'OK',
  unrealizedLabel: null,
  pendingFractionalShares: '0.6250',
  pendingFractions: [{ ...PENDING, splitTradeId: 7, fractionalShares: '0.6250', cost: '50.00' }],
  lotCount: 0,
  lots: [],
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

type Handler = (url: string, init: RequestInit | undefined) => Response | undefined

/** Answers stock positions with the given rows; `handler` answers the rest. */
function mockPositions(positions: StockPosition[], handler: Handler = () => undefined) {
  const fetchMock = mockFetch()
  fetchMock.mockImplementation((input, init) => {
    const url = urlOf(input)
    const answer = handler(url, init)
    if (answer !== undefined) return Promise.resolve(answer)
    if (url === '/api/stock-positions') {
      return Promise.resolve(jsonResponse({ positionCount: 1, positions }))
    }
    return Promise.reject(new Error(`Unexpected request ${url}`))
  })
  return fetchMock
}

function calls(fetchMock: ReturnType<typeof mockFetch>, url: string, method: string) {
  return fetchMock.mock.calls.filter(
    ([input, init]) => urlOf(input) === url && (init?.method ?? 'GET') === method,
  )
}

describe('持仓页股票行（FEAT-028）', () => {
  it('shows the pending fraction, split tags and the fraction row; 0-share rows have no actions', async () => {
    mockPositions([ZEXA_ROW, ZERO_ROW])
    renderWithProviders(<StockPositionsCard />)
    const rows = await screen.findAllByTestId('stock-position-row')
    const zexa = rows[0] as HTMLElement
    const zero = rows[1] as HTMLElement
    expect(within(zexa).getByTestId('stock-position-shares')).toHaveTextContent('15')
    expect(within(zexa).getByTestId('stock-position-pending-fraction')).toHaveTextContent(
      '+ 零股 0.5000 待入账',
    )
    expect(within(zexa).getByTestId('stock-position-average-cost')).toHaveTextContent('75.5247')
    expect(within(zexa).getByTestId('stock-position-split')).toHaveTextContent('拆股 / 合股')
    expect(within(zexa).getByTestId('stock-position-sell')).toBeInTheDocument()

    expect(within(zero).getByTestId('stock-position-shares')).toHaveTextContent('0')
    expect(within(zero).getByTestId('stock-position-pending-fraction')).toHaveTextContent(
      '+ 零股 0.6250 待入账',
    )
    expect(within(zero).getByTestId('stock-position-average-cost')).toHaveTextContent('—')
    expect(within(zero).queryByTestId('stock-position-split')).not.toBeInTheDocument()
    expect(within(zero).queryByTestId('stock-position-sell')).not.toBeInTheDocument()

    await userEvent.click(within(zexa).getByTestId('stock-position-expand'))
    const lotRows = await screen.findAllByTestId('stock-lot-row')
    const tag = within(lotRows[0] as HTMLElement).getByTestId('stock-lot-split-tag')
    expect(tag).toHaveTextContent('合股 8 : 1')
    expect(tag).toHaveAttribute('data-detail', '2026-12-07：90 股 → 11 股')
    expect(
      within(lotRows[0] as HTMLElement).getByTestId('stock-lot-remaining-shares'),
    ).toHaveTextContent('11')
    expect(within(lotRows[1] as HTMLElement).getByTestId('stock-lot-split-tag')).toHaveAttribute(
      'data-detail',
      '2026-12-07：34 股 → 4 股',
    )
    const fraction = screen.getByTestId('stock-fraction-row')
    expect(within(fraction).getByTestId('stock-fraction-label')).toHaveTextContent(
      '零股（待现金入账）',
    )
    expect(within(fraction).getByTestId('stock-fraction-shares')).toHaveTextContent('0.5000')
    expect(within(fraction).getByTestId('stock-fraction-cost')).toHaveTextContent('39.13')
    expect(within(fraction).getByTestId('stock-fraction-source')).toHaveTextContent(
      '转入 #1（2026-10-01）',
    )
    expect(within(fraction).getByTestId('stock-fraction-effective-date')).toHaveTextContent(
      '2026-12-07',
    )
    expect(within(fraction).getByTestId('stock-fraction-settle')).toHaveTextContent('零股入账')

    // A row with only the fraction shows just the fraction table.
    await userEvent.click(within(zero).getByTestId('stock-position-expand'))
    await waitFor(() => {
      expect(screen.getAllByTestId('stock-fraction-row')).toHaveLength(2)
    })
    expect(screen.getAllByTestId('stock-position-lots')).toHaveLength(1)
  })

  it('零股入账: posts amount, date and note, then refreshes the positions', async () => {
    freezeDate('2026-12-11T15:00:00Z')
    const fetchMock = mockPositions([ZEXA_ROW], (url, init) =>
      url === '/api/stock-splits/4/fraction-cash' && init?.method === 'POST'
        ? jsonResponse(FRACTION_CASH, 201)
        : undefined,
    )
    renderWithProviders(<StockPositionsCard />)
    await userEvent.click(await screen.findByTestId('stock-position-expand'))
    await userEvent.click(await screen.findByTestId('stock-fraction-settle'))
    const modal = await screen.findByTestId('fraction-cash-modal')
    expect(within(modal).getByTestId('fraction-cash-target')).toHaveTextContent(
      'ZEXA 零股 0.5000 股，成本 39.13（合股 8 : 1，生效日 2026-12-07',
    )
    const date = within(modal).getByTestId('fraction-cash-date')
    expect(date).toHaveValue('2026-12-11')
    expect(date).toHaveAttribute('min', '2026-12-07')
    expect(date).toHaveAttribute('max', '2026-12-11')

    // Client checks first (the backend has the final say).
    await userEvent.type(within(modal).getByTestId('fraction-cash-amount'), '-1')
    await userEvent.click(within(modal).getByTestId('fraction-cash-submit'))
    expect(await within(modal).findByText('金额不能为负数')).toBeInTheDocument()
    expect(calls(fetchMock, '/api/stock-splits/4/fraction-cash', 'POST')).toHaveLength(0)

    await userEvent.clear(within(modal).getByTestId('fraction-cash-amount'))
    await userEvent.type(within(modal).getByTestId('fraction-cash-amount'), '46.00')
    await userEvent.clear(date)
    await userEvent.type(date, '2026-12-10')
    await userEvent.click(within(modal).getByTestId('fraction-cash-submit'))
    await waitFor(() => {
      expect(screen.queryByTestId('fraction-cash-modal')).not.toBeInTheDocument()
    })
    const [post] = calls(fetchMock, '/api/stock-splits/4/fraction-cash', 'POST')
    expect(bodyOf(post?.[1])).toEqual({ amount: '46.00', receivedDate: '2026-12-10', note: null })
    expect(calls(fetchMock, '/api/stock-positions', 'GET').length).toBeGreaterThanOrEqual(2)
  })

  it('零股入账: shows backend rejections (R10, R11) and keeps the input', async () => {
    freezeDate('2026-12-11T15:00:00Z')
    let attempt = 0
    mockPositions([ZEXA_ROW], (url, init) => {
      if (url !== '/api/stock-splits/4/fraction-cash' || init?.method !== 'POST') return undefined
      attempt += 1
      return attempt === 1
        ? error('VALIDATION_ERROR', 'Request validation failed', 400, [
            { field: 'receivedDate', message: '零股到账日期不能早于生效日（2026-12-07）' },
          ])
        : error('STOCK_SPLIT_FRACTION_ALREADY_SETTLED', '该零股已经入账')
    })
    renderWithProviders(<StockPositionsCard />)
    await userEvent.click(await screen.findByTestId('stock-position-expand'))
    await userEvent.click(await screen.findByTestId('stock-fraction-settle'))
    const modal = await screen.findByTestId('fraction-cash-modal')
    await userEvent.type(within(modal).getByTestId('fraction-cash-amount'), '46.00')
    await userEvent.click(within(modal).getByTestId('fraction-cash-submit'))
    expect(
      await within(modal).findByText('零股到账日期不能早于生效日（2026-12-07）'),
    ).toBeInTheDocument()
    await userEvent.click(within(modal).getByTestId('fraction-cash-submit'))
    const alert = await within(modal).findByTestId('fraction-cash-error')
    expect(alert).toHaveTextContent('该零股已经入账')
    expect(alert).toHaveAttribute('data-error-code', 'STOCK_SPLIT_FRACTION_ALREADY_SETTLED')
    expect(within(modal).getByTestId('fraction-cash-amount')).toHaveValue('46.00')
  })

  it('拆股 / 合股: 试算 shows the backend preview, a change clears it, 保存 posts the split', async () => {
    freezeDate()
    const fetchMock = mockPositions([ZEXA_ROW], (url, init) => {
      if (url === '/api/stock-splits/preview' && init?.method === 'POST')
        return jsonResponse(PREVIEW)
      if (url === '/api/stock-splits' && init?.method === 'POST') return jsonResponse(SPLIT, 201)
      return undefined
    })
    renderWithProviders(<StockPositionsCard />)
    await userEvent.click(await screen.findByTestId('stock-position-split'))
    const modal = await screen.findByTestId('split-modal')
    expect(within(modal).getByTestId('split-symbol')).toHaveTextContent('ZEXA')
    const date = within(modal).getByTestId('split-effective-date')
    expect(date).toHaveValue('2026-12-08')
    expect(date).toHaveAttribute('max', '2026-12-08')
    expect(modal).toHaveTextContent('8 并 1 填 8 : 1；1 拆 2 填 1 : 2')
    expect(within(modal).getByTestId('split-fraction-note')).toHaveTextContent(
      '零股现金到账后在持仓页入账',
    )

    await userEvent.clear(date)
    await userEvent.type(date, '2026-12-07')
    await userEvent.type(within(modal).getByTestId('split-ratio-old'), '8')
    await userEvent.type(within(modal).getByTestId('split-ratio-new'), '1')
    expect(within(modal).getByTestId('split-kind')).toHaveTextContent('合股')

    await userEvent.click(within(modal).getByTestId('split-preview-button'))
    expect(await within(modal).findByTestId('split-preview-summary')).toHaveTextContent(
      '调整前 124 股 → 调整后 15 股，零股 0.5000 股（成本 39.13，待现金入账）',
    )
    const [preview] = calls(fetchMock, '/api/stock-splits/preview', 'POST')
    expect(bodyOf(preview?.[1])).toEqual({
      symbol: 'ZEXA',
      effectiveDate: '2026-12-07',
      ratioOld: 8,
      ratioNew: 1,
      note: null,
      optionAdjustments: [],
    })
    const lotRows = within(modal).getAllByTestId('split-preview-lot-row')
    expect(lotRows).toHaveLength(2)
    const t1 = lotRows[0] as HTMLElement
    expect(within(t1).getByTestId('split-preview-lot-source')).toHaveTextContent('转入 #1')
    expect(within(t1).getByTestId('split-preview-lot-fraction-source')).toBeInTheDocument()
    expect(within(t1).getByTestId('split-preview-lot-time')).toHaveTextContent('2026-10-01')
    expect(within(t1).getByTestId('split-preview-lot-shares')).toHaveTextContent('90 → 11')
    expect(within(t1).getByTestId('split-preview-lot-cost')).toHaveTextContent('860.87')
    expect(within(t1).getByTestId('split-preview-lot-cost-per-share')).toHaveTextContent('78.2609')
    expect(
      within(lotRows[1] as HTMLElement).getByTestId('split-preview-lot-shares'),
    ).toHaveTextContent('34 → 4')
    expect(within(modal).getByTestId('split-preview-cost')).toHaveTextContent(
      '总成本 1,172.00 → 1,132.87，每股平均成本 75.5247',
    )

    // The preview belongs to its inputs.
    await userEvent.type(within(modal).getByTestId('split-note'), '券商通知')
    expect(within(modal).queryByTestId('split-preview-summary')).not.toBeInTheDocument()

    await userEvent.click(within(modal).getByTestId('split-submit'))
    await waitFor(() => {
      expect(screen.queryByTestId('split-modal')).not.toBeInTheDocument()
    })
    const [save] = calls(fetchMock, '/api/stock-splits', 'POST')
    expect(bodyOf(save?.[1])).toEqual({
      symbol: 'ZEXA',
      effectiveDate: '2026-12-07',
      ratioOld: 8,
      ratioNew: 1,
      note: '券商通知',
      optionAdjustments: [],
    })
  })

  it('拆股 / 合股: client checks (R1, R5), backend field errors and business rejections', async () => {
    freezeDate()
    let saves = 0
    const fetchMock = mockPositions([ZEXA_ROW], (url, init) => {
      if (url === '/api/stock-splits/preview' && init?.method === 'POST') {
        return error(
          'STOCK_SPLIT_OPEN_OPTIONS',
          'ZEXA 在 2026-12-07 09:30 有未平的期权持仓（2026-12-18 10C 空头 1 张），暂不支持带期权的拆股 / 合股',
        )
      }
      if (url === '/api/stock-splits' && init?.method === 'POST') {
        saves += 1
        return saves === 1
          ? error('VALIDATION_ERROR', 'Request validation failed', 400, [
              { field: 'effectiveDate', message: '生效日为今天时，美东 09:30 起才能记录' },
            ])
          : error('STOCK_SPLIT_DUPLICATE', 'ZEXA 在 2026-12-07 已有拆股 / 合股记录')
      }
      return undefined
    })
    renderWithProviders(<StockPositionsCard />)
    await userEvent.click(await screen.findByTestId('stock-position-split'))
    const modal = await screen.findByTestId('split-modal')
    const date = within(modal).getByTestId('split-effective-date')

    // Equal sides (R5) and a future date (R1) are caught before any request.
    await userEvent.type(within(modal).getByTestId('split-ratio-old'), '8')
    await userEvent.type(within(modal).getByTestId('split-ratio-new'), '8')
    await userEvent.clear(date)
    await userEvent.type(date, '2026-12-09')
    await userEvent.click(within(modal).getByTestId('split-preview-button'))
    expect(await within(modal).findByTestId('split-ratio-error')).toHaveTextContent(
      '比例两边须为 1–1000 的整数且不相等',
    )
    expect(await within(modal).findByText('生效日不能晚于今天（2026-12-08）')).toBeInTheDocument()
    expect(within(modal).queryByTestId('split-kind')).not.toBeInTheDocument()
    expect(calls(fetchMock, '/api/stock-splits/preview', 'POST')).toHaveLength(0)

    await userEvent.clear(within(modal).getByTestId('split-ratio-new'))
    await userEvent.type(within(modal).getByTestId('split-ratio-new'), '1')
    await userEvent.clear(date)
    await userEvent.type(date, '2026-12-07')

    // R6 from the preview: shown above the buttons, input kept.
    await userEvent.click(within(modal).getByTestId('split-preview-button'))
    const alert = await within(modal).findByTestId('split-error')
    expect(alert).toHaveAttribute('data-error-code', 'STOCK_SPLIT_OPEN_OPTIONS')
    expect(alert).toHaveTextContent('2026-12-18 10C 空头 1 张')
    expect(within(modal).getByTestId('split-ratio-old')).toHaveValue('8')

    // A backend field error goes under its field.
    await userEvent.click(within(modal).getByTestId('split-submit'))
    expect(
      await within(modal).findByText('生效日为今天时，美东 09:30 起才能记录'),
    ).toBeInTheDocument()

    // R4 from saving.
    await userEvent.click(within(modal).getByTestId('split-submit'))
    await waitFor(() => {
      expect(within(modal).getByTestId('split-error')).toHaveTextContent(
        'ZEXA 在 2026-12-07 已有拆股 / 合股记录',
      )
    })
    expect(screen.getByTestId('split-modal')).toBeInTheDocument()
  })

  it('全部账户: shows the fraction but has no 拆股 / 合股 or 零股入账', async () => {
    window.localStorage.setItem(ACCOUNT_STORAGE_KEY, 'ALL')
    mockFetch({ accounts: false }).mockImplementation((input) => {
      const url = urlOf(input)
      if (url === '/api/accounts') {
        return Promise.resolve(
          jsonResponse([
            { id: 2, name: '账户2', brokerNote: null, createdAt: '2026-11-01T15:00:00Z' },
            { id: 3, name: '账户3', brokerNote: null, createdAt: '2026-11-01T15:00:00Z' },
          ]),
        )
      }
      if (url === '/api/stock-positions') {
        return Promise.resolve(jsonResponse({ positionCount: 1, positions: [ZEXA_ROW] }))
      }
      return Promise.reject(new Error(`Unexpected request ${url}`))
    })
    renderWithProviders(<StockPositionsCard />)
    const row = await screen.findByTestId('stock-position-row')
    expect(within(row).getByTestId('stock-position-pending-fraction')).toHaveTextContent(
      '+ 零股 0.5000 待入账',
    )
    expect(within(row).queryByTestId('stock-position-split')).not.toBeInTheDocument()
    await userEvent.click(within(row).getByTestId('stock-position-expand'))
    expect(await screen.findByTestId('stock-fraction-row')).toBeInTheDocument()
    expect(screen.getAllByTestId('stock-lot-split-tag')).toHaveLength(2)
    expect(screen.queryByTestId('stock-fraction-settle')).not.toBeInTheDocument()
  })
})

describe('股票交易列表（FEAT-028）', () => {
  it('shows a split row and a 零股现金 row with their own actions', async () => {
    mockFetch()
    renderWithProviders(
      <StockTradeTable
        trades={[FRACTION_CASH, SPLIT]}
        loading={false}
        empty={null}
        onSymbolClick={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    )
    const rows = await screen.findAllByTestId('stock-row')
    const cash = rows[0] as HTMLElement
    const split = rows[1] as HTMLElement

    expect(within(split).getByTestId('stock-cell-type')).toHaveTextContent('合股 8 : 1')
    expect(within(split).getByTestId('stock-cell-time')).toHaveTextContent('2026-12-07')
    expect(within(split).getByTestId('stock-cell-shares')).toHaveTextContent('124 → 15')
    expect(within(split).getByTestId('stock-cell-amount')).toHaveTextContent(
      '零股 0.5000（待入账）',
    )
    expect(within(split).getByTestId('stock-cell-amount')).toHaveAttribute(
      'data-fraction-status',
      'PENDING',
    )
    expect(within(split).getByTestId('stock-cell-price')).toHaveTextContent('—')
    expect(within(split).getByTestId('stock-cell-pnl')).toHaveTextContent('—')
    expect(within(split).getByTestId('stock-split-edit')).toHaveTextContent('修改备注')
    expect(within(split).getByTestId('stock-split-delete')).toBeInTheDocument()
    expect(within(split).queryByTestId('stock-edit')).not.toBeInTheDocument()
    expect(within(split).queryByTestId('stock-delete')).not.toBeInTheDocument()
    await userEvent.click(within(split).getByTestId('stock-expand'))
    expect(await screen.findByTestId('stock-split-detail-summary')).toHaveTextContent(
      '调整前 124 股 → 调整后 15 股，零股 0.5000 股（成本 39.13，待现金入账）',
    )
    expect(screen.getAllByTestId('stock-split-detail-lot-row')).toHaveLength(2)

    expect(within(cash).getByTestId('stock-cell-type')).toHaveTextContent('零股现金')
    expect(within(cash).getByTestId('stock-cell-time')).toHaveTextContent('2026-12-10')
    expect(within(cash).getByTestId('stock-cell-shares')).toHaveTextContent('0.5000')
    expect(within(cash).getByTestId('stock-cell-amount')).toHaveTextContent('+46.00成本 39.13')
    expect(within(cash).getByTestId('stock-cell-fraction-cost')).toHaveTextContent('成本 39.13')
    expect(within(cash).getByTestId('stock-cell-price')).toHaveTextContent('每股 92.0000')
    expect(within(cash).getByTestId('stock-cell-pnl')).toHaveTextContent('+6.87')
    expect(within(cash).getByTestId('stock-fraction-split-ref')).toHaveTextContent(
      '来自拆股 / 合股 #4',
    )
    expect(within(cash).getByTestId('stock-fraction-cash-edit')).toBeInTheDocument()
    expect(within(cash).getByTestId('stock-fraction-cash-delete')).toBeInTheDocument()
    expect(within(cash).queryByTestId('stock-expand')).not.toBeInTheDocument()
  })

  it('shows a settled split as 已入账', async () => {
    mockFetch()
    renderWithProviders(
      <StockTradeTable
        trades={[SETTLED_SPLIT]}
        loading={false}
        empty={null}
        onSymbolClick={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    )
    const row = await screen.findByTestId('stock-row')
    expect(within(row).getByTestId('stock-cell-amount')).toHaveTextContent(
      '零股 0.5000（已入账 46.00）',
    )
  })

  function mockList(handler: Handler) {
    const fetchMock = mockFetch()
    fetchMock.mockImplementation((input, init) => {
      const url = urlOf(input)
      const answer = handler(url, init)
      if (answer !== undefined) return Promise.resolve(answer)
      if (url.startsWith('/api/stock-trades?')) {
        return Promise.resolve(
          jsonResponse({
            items: [FRACTION_CASH, SETTLED_SPLIT],
            page: 1,
            size: 20,
            totalItems: 2,
            totalPages: 1,
          }),
        )
      }
      return Promise.reject(new Error(`Unexpected request ${url}`))
    })
    return fetchMock
  }

  it('修改备注 and 删除 of a split go to the stock-split endpoints; R9 is shown', async () => {
    const fetchMock = mockList((url, init) => {
      if (url === '/api/stock-splits/4' && init?.method === 'PUT') {
        return jsonResponse({ ...SETTLED_SPLIT, note: '券商通知', hasAuditLog: true })
      }
      if (url === '/api/stock-splits/4' && init?.method === 'DELETE') {
        return error('STOCK_SPLIT_FRACTION_SETTLED', '请先删除 ZEXA 的零股入账（2026-12-10 46.00）')
      }
      return undefined
    })
    renderWithProviders(<StockTradesPage />, { route: '/stocks' })
    const rows = await screen.findAllByTestId('stock-row')
    const split = rows[1] as HTMLElement

    await userEvent.click(within(split).getByTestId('stock-split-edit'))
    const noteModal = await screen.findByTestId('split-note-modal')
    expect(within(noteModal).getByTestId('split-note-summary')).toHaveTextContent(
      '合股 8 : 1 ZEXA，生效日 2026-12-07，124 → 15 股，零股 0.5000（已入账 46.00）',
    )
    expect(within(noteModal).getByTestId('split-note-hint')).toHaveTextContent(
      '拆股 / 合股只能修改备注，其它录错请删除后重新录入',
    )
    await userEvent.type(within(noteModal).getByTestId('split-note-input'), '券商通知')
    await userEvent.click(within(noteModal).getByTestId('split-note-submit'))
    await waitFor(() => {
      expect(screen.queryByTestId('split-note-modal')).not.toBeInTheDocument()
    })
    const [put] = calls(fetchMock, '/api/stock-splits/4', 'PUT')
    expect(bodyOf(put?.[1])).toEqual({ note: '券商通知' })

    await userEvent.click(within(split).getByTestId('stock-split-delete'))
    const del = await screen.findByTestId('stock-delete-modal')
    expect(within(del).getByTestId('stock-delete-summary')).toHaveTextContent('合股 8 : 1 ZEXA')
    await userEvent.click(within(del).getByTestId('stock-delete-confirm'))
    expect(await within(del).findByTestId('stock-delete-error')).toHaveTextContent(
      '请先删除 ZEXA 的零股入账（2026-12-10 46.00）',
    )
    expect(calls(fetchMock, '/api/stock-splits/4', 'DELETE')).toHaveLength(1)
  })

  it('修改 and 删除 of a 零股现金 record use /fraction-cash of its split', async () => {
    freezeDate('2026-12-11T15:00:00Z')
    const fetchMock = mockList((url, init) => {
      if (url === '/api/stock-splits/4/fraction-cash' && init?.method === 'PUT') {
        return jsonResponse({ ...FRACTION_CASH, amount: '40.00', realizedPnl: '0.87' })
      }
      if (url === '/api/stock-splits/4/fraction-cash' && init?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      return undefined
    })
    renderWithProviders(<StockTradesPage />, { route: '/stocks' })
    const cash = (await screen.findAllByTestId('stock-row'))[0] as HTMLElement

    await userEvent.click(within(cash).getByTestId('stock-fraction-cash-edit'))
    const modal = await screen.findByTestId('fraction-cash-modal')
    expect(within(modal).getByTestId('fraction-cash-amount')).toHaveValue('46.00')
    expect(within(modal).getByTestId('fraction-cash-date')).toHaveValue('2026-12-10')
    await userEvent.clear(within(modal).getByTestId('fraction-cash-amount'))
    await userEvent.type(within(modal).getByTestId('fraction-cash-amount'), '40.00')
    await userEvent.click(within(modal).getByTestId('fraction-cash-submit'))
    await waitFor(() => {
      expect(screen.queryByTestId('fraction-cash-modal')).not.toBeInTheDocument()
    })
    const [put] = calls(fetchMock, '/api/stock-splits/4/fraction-cash', 'PUT')
    expect(bodyOf(put?.[1])).toEqual({ amount: '40.00', receivedDate: '2026-12-10', note: null })

    await userEvent.click(within(cash).getByTestId('stock-fraction-cash-delete'))
    const del = await screen.findByTestId('stock-delete-modal')
    expect(within(del).getByTestId('stock-delete-summary')).toHaveTextContent(
      '零股现金 0.5000 股 ZEXA，2026-12-10，实收 46.00',
    )
    expect(within(del).getByTestId('stock-delete-warning')).toHaveTextContent('零股回到待入账')
    await userEvent.click(within(del).getByTestId('stock-delete-confirm'))
    await waitFor(() => {
      expect(screen.queryByTestId('stock-delete-modal')).not.toBeInTheDocument()
    })
    expect(calls(fetchMock, '/api/stock-splits/4/fraction-cash', 'DELETE')).toHaveLength(1)
  })
})

describe('已平仓与审计（FEAT-028）', () => {
  it('shows a 零股现金 closed row like a sale, without sold lots', async () => {
    mockFetch()
    const row: ClosedStockRecord = {
      type: 'STOCK',
      id: 5,
      accountId: 2,
      accountName: '账户2',
      tradedAt: '2026-12-10T21:00:00Z',
      tradedAtLocal: '2026-12-10T16:00:00',
      symbol: 'ZEXA',
      expirationDate: null,
      strike: null,
      optionType: null,
      contractLabel: null,
      action: 'FRACTION_CASH',
      closedDirection: null,
      contracts: null,
      multiplier: null,
      shares: null,
      fractionalShares: '0.5000',
      openingNetTotal: '-39.13',
      openingNetPerContract: null,
      costPerShare: '78.2600',
      closeNetAmount: '46.00',
      closeNetPerContract: null,
      pricePerShare: '92.0000',
      realizedPnl: '6.87',
      note: null,
      coveredLots: null,
      soldLots: null,
      lotMode: null,
      assignment: null,
      assignmentTradeId: null,
      exerciseTradeId: null,
      exercise: null,
      splitTradeId: 4,
      hasAuditLog: false,
    }
    renderWithProviders(<ClosedTradeTable trades={[row]} loading={false} empty={null} />)
    const closed = await screen.findByTestId('closed-row')
    expect(within(closed).getByTestId('closed-cell-action')).toHaveTextContent('零股现金')
    expect(within(closed).getByTestId('closed-cell-contracts')).toHaveTextContent('0.5000 股')
    expect(within(closed).getByTestId('closed-cell-opening-net-per')).toHaveTextContent('每股 78.2600')
    expect(within(closed).queryByTestId('closed-expand')).not.toBeInTheDocument()
  })

  it('shows the fields of split and 零股现金 snapshots', async () => {
    mockFetch()
    const base = {
      operatedAt: '2026-12-11T15:00:00Z',
      objectType: 'STOCK_TRADE' as const,
      sideEffects: [],
    }
    const splitNote: AuditRecord = {
      ...base,
      id: 21,
      operation: 'UPDATE',
      objectId: 4,
      summary: '合股 ZEXA 8 : 1（生效日 2026-12-07）',
      before: {
        id: 4,
        type: 'SPLIT',
        symbol: 'ZEXA',
        effectiveDate: '2026-12-07',
        effectiveAt: '2026-12-07T14:30:00Z',
        effectiveAtLocal: '2026-12-07T09:30:00',
        ratioOld: 8,
        ratioNew: 1,
        sharesBefore: 124,
        sharesAfter: 15,
        fractionalShares: '0.5000',
        fractionCost: '39.13',
        note: null,
      },
      after: null,
      changes: [
        {
          field: 'note',
          label: '备注',
          before: '—',
          after: '券商通知',
          text: '备注：— → 券商通知',
        },
      ],
    }
    const cashEdit: AuditRecord = {
      ...base,
      id: 22,
      operation: 'UPDATE',
      objectId: 5,
      summary: '零股现金 ZEXA 0.5000 股（合股 8 : 1）',
      before: {
        id: 5,
        type: 'FRACTION_CASH',
        symbol: 'ZEXA',
        splitTradeId: 4,
        fractionalShares: '0.5000',
        amount: '46.00',
        receivedDate: '2026-12-10',
        tradedAt: '2026-12-10T21:00:00Z',
        tradedAtLocal: '2026-12-10T16:00:00',
        cost: '39.13',
        realizedPnl: '6.87',
        cashChange: '46.00',
        note: null,
      },
      after: null,
      changes: [
        {
          field: 'amount',
          label: '金额',
          before: '46.00',
          after: '40.00',
          text: '金额：46.00 → 40.00',
        },
      ],
    }
    renderWithProviders(<AuditTable records={[splitNote, cashEdit]} loading={false} empty={null} />)
    const expands = await screen.findAllByTestId('audit-expand')
    await userEvent.click(expands[0] as HTMLElement)
    const splitDetail = await screen.findByTestId('audit-detail')
    expect(within(splitDetail).getByTestId('audit-before-type')).toHaveTextContent('拆股 / 合股')
    expect(within(splitDetail).getByTestId('audit-before-sharesAfter')).toHaveTextContent('15')
    expect(within(splitDetail).getByTestId('audit-before-fractionCost')).toHaveTextContent('39.13')

    await userEvent.click(expands[1] as HTMLElement)
    await waitFor(() => {
      expect(screen.getAllByTestId('audit-detail')).toHaveLength(2)
    })
    const cashDetail = screen.getAllByTestId('audit-detail')[1] as HTMLElement
    expect(within(cashDetail).getByTestId('audit-before-type')).toHaveTextContent('零股现金')
    expect(within(cashDetail).getByTestId('audit-before-realizedPnl')).toHaveTextContent('+6.87')
    expect(within(cashDetail).getByTestId('audit-before-receivedDate')).toHaveTextContent(
      '2026-12-10',
    )
    expect(screen.getAllByTestId('audit-cell-changes')[1]).toHaveTextContent('金额：46.00 → 40.00')
  })
})
