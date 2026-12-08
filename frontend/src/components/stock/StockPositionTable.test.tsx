import { screen, within } from '@testing-library/react'
import type { StockPosition, StockPositionLot, UnderlyingQuote } from '../../api/types'
import { renderWithProviders } from '../../test/render'
import userEvent from '../../test/userEvent'
import { StockPositionTable } from './StockPositionTable'

// FEAT-059 scenario (fictional tickers ZZQ / QXV). The table only shows the backend's values.

function quote(partial: Partial<UnderlyingQuote>): UnderlyingQuote {
  return {
    symbol: 'ZZQ',
    price: '8.65',
    automaticPrice: '8.65',
    source: 'YAHOO',
    quoteTime: '2026-11-16T15:00:00Z',
    quoteTimeLocal: '2026-11-16T10:00:00',
    manual: false,
    manualEnteredAt: null,
    manualEnteredAtLocal: null,
    fetchFailed: false,
    lastSuccessAt: '2026-11-16T15:00:00Z',
    lastSuccessAtLocal: '2026-11-16T10:00:00',
    staleLabel: null,
    ...partial,
  }
}

function lot(partial: Partial<StockPositionLot> & { tradeId: number }): StockPositionLot {
  return {
    type: 'BUY',
    tradedAt: '2026-11-03T15:00:00Z',
    tradedAtLocal: '2026-11-03T10:00:00',
    tradeDate: null,
    originalShares: 150,
    remainingShares: 150,
    originalCost: '1250.65',
    remainingCost: '1250.65',
    costPerShare: '8.3377',
    note: null,
    marketValue: '1297.50',
    unrealizedPnl: '46.85',
    unrealizedPnlPercent: '3.75',
    unrealizedStatus: 'OK',
    unrealizedLabel: null,
    ...partial,
  }
}

const S1 = lot({
  tradeId: 1,
  type: 'TRANSFER_IN',
  tradeDate: '2026-10-01',
  originalShares: 100,
  remainingShares: 100,
  originalCost: '950.00',
  remainingCost: '950.00',
  costPerShare: '9.5000',
  marketValue: '865.00',
  unrealizedPnl: '-85.00',
  unrealizedPnlPercent: '-8.95',
})
const S2 = lot({ tradeId: 2 })
const NO_QUOTE = {
  marketValue: null,
  unrealizedPnl: null,
  unrealizedPnlPercent: null,
  unrealizedStatus: 'NO_QUOTE',
  unrealizedLabel: '无报价',
} as const

const ZZQ: StockPosition = {
  accountId: 1,
  accountName: '甲账户',
  symbol: 'ZZQ',
  shares: 250,
  coveredShares: 0,
  availableShares: 250,
  totalCost: '2200.65',
  averageCost: '8.8026',
  lotCount: 2,
  lots: [S1, S2],
  quote: quote({}),
  marketValue: '2162.50',
  unrealizedPnl: '-38.15',
  unrealizedPnlPercent: '-1.73',
  unrealizedStatus: 'OK',
  unrealizedLabel: null,
}

async function renderLots(positions: StockPosition[], allAccounts = false) {
  renderWithProviders(
    <StockPositionTable
      positions={positions}
      loading={false}
      empty="empty"
      onSell={() => undefined}
      allAccounts={allAccounts}
    />,
  )
  for (const button of screen.getAllByTestId('stock-position-expand')) {
    await userEvent.click(button)
  }
  return screen.getAllByTestId('stock-lot-row')
}

function cells(row: HTMLElement) {
  return [
    'stock-lot-cost-per-share',
    'stock-lot-remaining-cost',
    'stock-lot-price',
    'stock-lot-market-value',
    'stock-lot-unrealized-pnl',
  ].map((id) => within(row).getByTestId(id).textContent)
}

describe('FEAT-059 StockPositionTable lot cost per share and price', () => {
  it('shows both columns in the required order (AC 1)', async () => {
    const rows = await renderLots([ZZQ])
    expect(rows.map(cells)).toEqual([
      ['9.5000', '950.00', '8.65', '+865.00', '−85.00'],
      ['8.3377', '1,250.65', '8.65', '+1,297.50', '+46.85'],
    ])
    const headers = within(screen.getByTestId('stock-position-lots')).getAllByRole('columnheader')
    expect(headers.map((th) => th.textContent)).toEqual([
      '来源',
      '时间（美东）',
      '原股数',
      '剩余股数',
      '每股成本',
      '剩余成本',
      '现价',
      '市值',
      '未实现盈亏',
      '备注',
    ])
    expect(screen.getByTestId('stock-position-average-cost')).toHaveTextContent('8.8026')
  })

  it('shows a manual or stale price as a number only (AC 3, rules 3 and 5)', async () => {
    const rows = await renderLots([
      {
        ...ZZQ,
        quote: quote({
          price: '9.00',
          manual: true,
          manualEnteredAt: '2026-11-16T15:30:00Z',
          manualEnteredAtLocal: '2026-11-16T10:30:00',
          fetchFailed: true,
          staleLabel: '行情未更新（11-16 10:00）',
        }),
      },
    ])
    expect(screen.getByTestId('stock-position-price-manual')).toBeInTheDocument()
    expect(screen.getByTestId('stock-position-price-stale')).toBeInTheDocument()
    for (const row of rows) {
      const price = within(row).getByTestId('stock-lot-price')
      expect(price.closest('td')).toHaveTextContent(/^9\.00$/)
      expect(within(row).queryByRole('button')).not.toBeInTheDocument()
    }
  })

  it.each([
    ['null price', quote({ symbol: 'QXV', price: null, automaticPrice: null, source: null })],
    ['missing quote', undefined],
  ])('shows 无报价 but keeps the cost per share (AC 4, %s)', async (_name, noQuote) => {
    const s3 = lot({ tradeId: 3, remainingCost: '125.00', costPerShare: '12.5000', ...NO_QUOTE })
    const rows = await renderLots([
      { ...ZZQ, symbol: 'QXV', lots: [s3], quote: noQuote, ...NO_QUOTE },
    ])
    expect(rows.map(cells)).toEqual([['12.5000', '125.00', '无报价', '无报价', '无报价']])
  })

  it('shows them for every account in 全部账户 mode (AC 5)', async () => {
    const s4 = lot({
      tradeId: 4,
      remainingCost: '700.00',
      costPerShare: '8.7500',
      marketValue: '692.00',
      unrealizedPnl: '-8.00',
    })
    const rows = await renderLots(
      [ZZQ, { ...ZZQ, accountId: 2, accountName: '乙账户', lots: [s4] }],
      true,
    )
    expect(rows.map(cells)).toEqual([
      ['9.5000', '950.00', '8.65', '+865.00', '−85.00'],
      ['8.3377', '1,250.65', '8.65', '+1,297.50', '+46.85'],
      ['8.7500', '700.00', '8.65', '+692.00', '−8.00'],
    ])
  })
})
