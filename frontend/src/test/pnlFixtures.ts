import type {
  AccountValueHistoryResponse,
  PnlAllTimeRow,
  PnlMonthRow,
  PnlSummary,
  PnlSymbolRow,
  ReportPeriod,
  StatisticsResponse,
} from '../api/types'

/**
 * FEAT-069 scenario G (fictional tickers ZEXA / QRTV, account 测试甲), the contract's examples.
 * Tests of the 盈亏分析 page spread these and change what they check.
 */

const NONE = { closedCount: 0, realizedPnl: '0.00' }

const options = (closedCount: number, realizedPnl: string) => ({
  closedCount,
  realizedPnl,
  option: closedCount === 0 ? NONE : { closedCount, realizedPnl },
  stock: NONE,
})

/** A month with option records only. */
export function monthRow(month: string, closedCount: number, realizedPnl: string): PnlMonthRow {
  return { month, ...options(closedCount, realizedPnl) }
}

/** A symbol with option records only. */
export function symbolRow(symbol: string, closedCount: number, realizedPnl: string): PnlSymbolRow {
  return { symbol, ...options(closedCount, realizedPnl) }
}

export function allTimeRow(realizedPnl: string, unrealizedPnl: string, pnl: string): PnlAllTimeRow {
  return { realizedPnl, unrealizedPnl, pnl }
}

export const PERIOD_ALL: ReportPeriod = {
  asOfDate: '2026-12-29', range: 'ALL', startDate: '2026-10-05', endDate: '2026-12-29',
}

export const PERIOD_DEC_10_28: ReportPeriod = {
  asOfDate: '2026-12-29', range: 'CUSTOM', startDate: '2026-12-10', endDate: '2026-12-28',
}

const group = (marketValue: string, unrealizedPnl: string, includedCount: number) => ({
  marketValue, unrealizedPnl, includedCount, noQuoteCount: 0, expiredPendingCount: 0,
})

/** AC 1, 2: `range=ALL`. */
export const SUMMARY_ALL: PnlSummary = {
  startDate: null,
  endDate: null,
  closedCount: 2,
  realizedPnlTotal: '18.40',
  option: { closedCount: 2, realizedPnl: '18.40' },
  stock: NONE,
  bySymbol: [symbolRow('QRTV', 1, '-80.30'), symbolRow('ZEXA', 1, '98.70')],
  byMonth: [monthRow('2026-12', 1, '-80.30'), monthRow('2026-10', 1, '98.70')],
  unrealized: {
    asOfDate: '2026-12-29',
    option: group('-160.00', '-10.65', 1),
    stock: group('5100.00', '100.00', 1),
    total: group('4940.00', '89.35', 2),
    excludedLabel: null,
    quotesLastSuccessAt: '2026-12-29T15:05:00Z',
    quotesLastSuccessAtLocal: '2026-12-29T10:05:00',
  },
  accountFees: '-25.00',
  period: PERIOD_ALL,
  allTime: {
    option: allTimeRow('18.40', '-10.65', '7.75'),
    stock: allTimeRow('0.00', '100.00', '100.00'),
    beforeFees: allTimeRow('18.40', '89.35', '107.75'),
    accountFees: '-25.00',
    total: allTimeRow('18.40', '89.35', '82.75'),
  },
  monthSeries: [monthRow('2026-10', 1, '98.70'), monthRow('2026-11', 0, '0.00'), monthRow('2026-12', 1, '-80.30')],
  symbolRanking: [symbolRow('ZEXA', 1, '98.70'), symbolRow('QRTV', 1, '-80.30')],
}

/** AC 4: 自定义 2026-12-10 ~ 2026-12-28. */
export const SUMMARY_DEC_10_28: PnlSummary = {
  ...SUMMARY_ALL,
  startDate: '2026-12-10',
  endDate: '2026-12-28',
  closedCount: 1,
  realizedPnlTotal: '-80.30',
  option: { closedCount: 1, realizedPnl: '-80.30' },
  bySymbol: [symbolRow('QRTV', 1, '-80.30')],
  byMonth: [monthRow('2026-12', 1, '-80.30')],
  period: PERIOD_DEC_10_28,
  monthSeries: [monthRow('2026-12', 1, '-80.30')],
  symbolRanking: [symbolRow('QRTV', 1, '-80.30')],
}

/** An account without any record. */
export const SUMMARY_EMPTY: PnlSummary = {
  ...SUMMARY_ALL,
  closedCount: 0,
  realizedPnlTotal: '0.00',
  option: NONE,
  bySymbol: [],
  byMonth: [],
  unrealized: {
    ...SUMMARY_ALL.unrealized,
    option: group('0.00', '0.00', 0),
    stock: group('0.00', '0.00', 0),
    total: group('0.00', '0.00', 0),
    quotesLastSuccessAt: null,
    quotesLastSuccessAtLocal: null,
  },
  accountFees: null,
  period: { ...PERIOD_ALL, startDate: null },
  allTime: {
    option: allTimeRow('0.00', '0.00', '0.00'),
    stock: allTimeRow('0.00', '0.00', '0.00'),
    beforeFees: null,
    accountFees: null,
    total: allTimeRow('0.00', '0.00', '0.00'),
  },
  monthSeries: [],
  symbolRanking: [],
}

const DAY_10 = { date: '2026-12-10', status: 'OK', totalValue: '20018.40', netInvested: '20000.00', cumulativePnl: '18.40' } as const
const DAY_28 = { date: '2026-12-28', status: 'OK', totalValue: '20042.75', netInvested: '20000.00', cumulativePnl: '42.75' } as const

/** AC 4 at the close (two of its days). */
export const HISTORY_DEC_10_28: AccountValueHistoryResponse = {
  period: PERIOD_DEC_10_28,
  firstValuedDate: '2026-10-05',
  lastValuedDate: '2026-12-28',
  summary: {
    valuedCount: 12,
    estimatedCount: 0,
    gapCount: 0,
    latest: DAY_28,
    rangePnl: '24.35',
    rangePnlFromDate: '2026-12-10',
    rangePnlToDate: '2026-12-28',
    breakdown: {
      from: DAY_10,
      to: DAY_28,
      change: { totalValue: '24.35', netInvested: '0.00', cumulativePnl: '24.35' },
      stock: { realizedPnl: '0.00', unrealizedPnlChange: '50.00', unrealizedPnlFrom: '0.00', unrealizedPnlTo: '50.00', pnl: '50.00' },
      option: { realizedPnl: '0.00', unrealizedPnlChange: '-0.65', unrealizedPnlFrom: '0.00', unrealizedPnlTo: '-0.65', pnl: '-0.65' },
      total: { realizedPnl: '0.00', unrealizedPnlChange: '49.35', unrealizedPnlFrom: '0.00', unrealizedPnlTo: '49.35', pnl: '24.35' },
      accountFees: '-25.00',
      pendingFraction: null,
      unclassified: null,
    },
  },
  points: [DAY_10, DAY_28].map((day) => ({
    ...day, cash: '15117.75', stockMarketValue: '5050.00', optionMarketValue: '-150.00', reasons: [],
  })),
}

/** AC 1 at the close. */
export const HISTORY_ALL: AccountValueHistoryResponse = {
  ...HISTORY_DEC_10_28,
  period: PERIOD_ALL,
  summary: { ...HISTORY_DEC_10_28.summary, rangePnl: '42.75', rangePnlFromDate: '2026-10-05' },
}

/** AC 3. */
export const STATISTICS_ALL: StatisticsResponse = {
  period: PERIOD_ALL,
  monthlyPremium: {
    tradeCount: 5,
    received: '419.05',
    paid: '251.30',
    net: '167.75',
    months: [
      { month: '2026-10', tradeCount: 2, received: '149.35', paid: '50.65', net: '98.70' },
      { month: '2026-11', tradeCount: 0, received: '0.00', paid: '0.00', net: '0.00' },
      { month: '2026-12', tradeCount: 3, received: '269.70', paid: '200.65', net: '69.05' },
    ],
  },
  winLoss: {
    includedCount: 2, excludedCount: 0, excluded: [],
    winCount: 1, lossCount: 1, breakevenCount: 0,
    winRatePercent: '50.0', averageWin: '98.70', averageLoss: '-80.30', winLossRatio: '1.23',
    largestWin: '98.70', largestLoss: '-80.30',
    histogram: {
      binWidth: '100',
      bins: [
        { lower: '-100', upper: '0', count: 1 },
        { lower: '0', upper: '100', count: 1 },
      ],
    },
  },
  endings: {
    totalContracts: 2,
    totalCount: 2,
    byType: [
      { type: 'CLOSE', contracts: 2, count: 2, percent: '100.0' },
      { type: 'EXPIRE', contracts: 0, count: 0, percent: '0.0' },
      { type: 'ASSIGN', contracts: 0, count: 0, percent: '0.0' },
      { type: 'EXERCISE', contracts: 0, count: 0, percent: '0.0' },
    ],
  },
}

const stocks = (closedCount: number, realizedPnl: string) => ({
  closedCount, realizedPnl, option: NONE, stock: { closedCount, realizedPnl },
})

/** FEAT-070 scenario J (fictional tickers), `range=ALL`: AC 1. */
export const SUMMARY_DIVIDENDS: PnlSummary = {
  ...SUMMARY_ALL,
  closedCount: 2,
  realizedPnlTotal: '98.70',
  option: { closedCount: 1, realizedPnl: '68.70' },
  stock: { closedCount: 1, realizedPnl: '30.00' },
  byMonth: [
    { month: '2026-12', ...stocks(2, '98.70'), option: { closedCount: 1, realizedPnl: '68.70' }, stock: { closedCount: 1, realizedPnl: '30.00' } },
  ],
  dividends: '70.00',
  interest: '3.20',
  accountFees: '-25.00',
  allTime: {
    option: allTimeRow('68.70', '0.00', '68.70'),
    stock: allTimeRow('30.00', '100.00', '130.00'),
    dividends: '70.00',
    interest: '3.20',
    beforeFees: allTimeRow('98.70', '100.00', '271.90'),
    accountFees: '-25.00',
    total: allTimeRow('98.70', '100.00', '246.90'),
  },
  symbolRanking: [symbolRow('ZEXA', 1, '68.70'), { symbol: 'QRTV', ...stocks(1, '30.00') }],
  symbolTable: [
    { ...symbolRow('ZEXA', 1, '68.70'), dividends: '45.00' },
    { symbol: 'QRTV', ...stocks(1, '30.00'), dividends: '12.00' },
    { symbol: 'MNOX', ...stocks(0, '0.00'), dividends: '8.00' },
    { symbol: null, ...stocks(0, '0.00'), dividends: '5.00' },
  ],
}
