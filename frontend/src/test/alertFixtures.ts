import type { ExpirationAlertRow, ExpirationAlertsResponse } from '../api/types'

/** FEAT-065 scene D, account 甲, as in docs/api/FEAT-065.md (fictional tickers / accounts). */

type RowInput = Pick<ExpirationAlertRow, 'contractLabel' | 'statusLabel'> &
  Partial<ExpirationAlertRow>

/** The contract fields follow from the label `ZEXA 2026-12-31 50 P`. */
export function alertRow(input: RowInput): ExpirationAlertRow {
  const [symbol = '', expirationDate = '', strike = '', type] = input.contractLabel.split(' ')
  return {
    accountId: 1,
    accountName: '甲',
    symbol,
    expirationDate,
    strike,
    optionType: type === 'P' ? 'PUT' : 'CALL',
    direction: 'SHORT',
    contracts: 1,
    multiplier: 100,
    group: 'ATTENTION',
    far: false,
    reasons: [],
    dte: 3,
    daysPastExpiration: 0,
    remainingTradingDays: 3,
    phase: 'UPCOMING',
    expiryFilter: '7',
    moneyness: null,
    moneynessLabel: null,
    difference: null,
    differencePercent: null,
    differenceBasis: null,
    nearStrike: false,
    quote: null,
    settlement: null,
    coveredShares: null,
    uncoveredContracts: null,
    uncoveredShares: null,
    availableShares: null,
    uncoveredShortfallAt: null,
    uncoveredShortfallAtLocal: null,
    uncoveredShortfallHeldShares: null,
    adjusted: false,
    adjustmentLabel: null,
    deliverableSymbol: symbol,
    deliverableSharesPerContract: 100,
    deliverableCashPerContract: null,
    deliverableCashPending: false,
    expiresOnAdhocClosure: false,
    adhocClosureEventName: null,
    earlyCloseTime: null,
    tags: [],
    ...input,
  }
}

function quote(symbol: string, price: string): ExpirationAlertRow['quote'] {
  return {
    symbol,
    price,
    source: 'YAHOO',
    quoteTime: '2026-12-28T15:45:00Z',
    quoteTimeLocal: '2026-12-28T10:45:00',
    stale: false,
    label: `${symbol} ${price}（12-28 10:45）`,
  }
}

const buy = (label: string, shares: number, note: string | null = null) =>
  ({
    type: note === null ? 'ASSIGNMENT' : 'EXERCISE',
    stockSide: 'BUY',
    cashToPay: null,
    shares,
    label,
    note,
  }) as const

export const N6 = alertRow({
  contractLabel: 'IXQZ 2026-12-24 20 P',
  statusLabel: '已过期 4 天，待处理',
  dte: -4,
  daysPastExpiration: 4,
  remainingTradingDays: null,
  phase: 'EXPIRED',
  expiryFilter: 'expired',
})
export const N2 = alertRow({
  contractLabel: 'ZEXA 2026-12-31 48.5 C',
  statusLabel: '3 天后到期（3 个交易日）',
  moneyness: 'OTM',
  moneynessLabel: '价外 0.50（1.03%）',
  nearStrike: true,
  quote: quote('ZEXA', '48.00'),
  settlement: {
    type: 'ASSIGNMENT',
    stockSide: 'DELIVER',
    cashToPay: null,
    shares: 100,
    label: '若被指派：交出 100 股',
    note: null,
  },
  coveredShares: 100,
  uncoveredContracts: 0,
  tags: [{ code: 'NEAR_STRIKE', label: '接近行权价' }],
})
export const N1 = alertRow({
  contractLabel: 'ZEXA 2026-12-31 50 P',
  statusLabel: '3 天后到期（3 个交易日）',
  moneyness: 'ITM',
  moneynessLabel: '价内 2.00（4.00%）',
  quote: quote('ZEXA', '48.00'),
  settlement: buy('若被指派：付 5,000.00，买入 100 股', 100),
})
export const N8 = alertRow({
  contractLabel: 'QRTV 2027-01-15 35 P',
  statusLabel: '18 天后到期（13 个交易日）',
  far: true,
  dte: 18,
  remainingTradingDays: 13,
  expiryFilter: null,
  moneyness: 'ITM',
  moneynessLabel: '价内 2.00（5.71%）',
  quote: quote('QRTV', '33.00'),
  settlement: buy('若被指派：付 3,500.00，买入 100 股', 100),
})
export const N4 = alertRow({
  contractLabel: 'QRTV 2026-12-31 32 C',
  statusLabel: '3 天后到期（3 个交易日）',
  group: 'UPCOMING',
  direction: 'LONG',
  moneyness: 'ITM',
  moneynessLabel: '价内 1.00（3.13%）',
  quote: quote('QRTV', '33.00'),
  settlement: buy('若行权：付 3,200.00，买入 100 股', 100, '到期时价内通常会被自动行权'),
})
export const N3 = alertRow({
  contractLabel: 'QRTV 2027-01-04 30 P',
  statusLabel: '7 天后到期（4 个交易日）',
  group: 'UPCOMING',
  contracts: 2,
  dte: 7,
  remainingTradingDays: 4,
  moneyness: 'OTM',
  moneynessLabel: '价外 3.00（10.00%）',
  quote: quote('QRTV', '33.00'),
  settlement: buy('若被指派：付 6,000.00，买入 200 股', 200),
})
/** Acceptance 7: account 乙. */
export const N7 = alertRow({
  accountId: 2,
  accountName: '乙',
  contractLabel: 'ZEXA 2026-12-28 45 P',
  statusLabel: '今天到期',
  dte: 0,
  phase: 'TODAY',
  expiryFilter: 'today',
  tags: [{ code: 'EARLY_CLOSE', label: '今天 13:00 提前收盘' }],
})

export function alertsResponse(
  attention: ExpirationAlertRow[],
  upcoming: ExpirationAlertRow[],
  unjudgedLabel: string | null = null,
): ExpirationAlertsResponse {
  const total = unjudgedLabel === null ? 0 : 1
  return {
    asOf: '2026-12-28T16:05:00Z',
    asOfLocal: '2026-12-28T11:05:00',
    asOfDate: '2026-12-28',
    attentionCount: attention.length,
    upcomingCount: upcoming.length,
    totalCount: attention.length + upcoming.length,
    attention,
    upcoming,
    unjudged: {
      total,
      noQuoteCount: total,
      quoteStaleCount: 0,
      cashPendingCount: 0,
      label: unjudgedLabel,
    },
  }
}

export const SCENE_D = alertsResponse([N6, N2, N1, N8], [N4, N3])
