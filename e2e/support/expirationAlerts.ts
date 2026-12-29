import { setApiAccount } from './backend'
import { nyInstant, setBackendNow } from './clock'
import { apiTransfer, expect } from './fixtures'
import { api } from './income'

/**
 * Scenario D of FEAT-065 (also used by FEAT-071), clock 2026-12-28 Mon 11:05 New York, fictional tickers and accounts:
 * 甲 (1) N1–N6, N8; 乙 (2) N7; ZEXA 48.00 and QRTV 33.00 quoted 12-28 10:45.
 */
export const NOW = '2026-12-28T11:05'

export const N1 = 'ZEXA 2026-12-31 50 P'
export const N2 = 'ZEXA 2026-12-31 48.5 C'
export const N3 = 'QRTV 2027-01-04 30 P'
export const N4 = 'QRTV 2026-12-31 32 C'
export const N5 = 'ZEXA 2027-01-05 47 P'
export const N6 = 'IXQZ 2026-12-24 20 P'
export const N7 = 'ZEXA 2026-12-28 45 P'
export const N8 = 'QRTV 2027-01-15 35 P'
export const W1 = 'WOLV 2026-12-31 10 P'
export const W2 = 'WOLV 2027-01-15 10 P'

/** `STO 1 ZEXA 2026-12-31 50P`, net 100.00, traded 2026-12-21 10:00 unless given. */
export async function trade(line: string, tradedAtLocal = '2026-12-21T10:00'): Promise<void> {
  const [action, contracts, symbol, expirationDate, strikeType = ''] = line.split(' ')
  await api('POST', '/api/option-trades', {
    symbol, expirationDate, strike: strikeType.slice(0, -1), optionType: strikeType.endsWith('C') ? 'CALL' : 'PUT', action,
    contracts: Number(contracts), netAmount: '100.00', tradedAtLocal, multiplier: 100, note: null,
  })
}

export async function transferIn(shares: number, tradeDate: string): Promise<void> {
  await api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol: 'ZEXA', shares, amount: '4500.00', tradeDate, note: null })
}

export async function createAccount(name: string): Promise<number> {
  return Number((await api('POST', '/api/accounts', { name, brokerNote: null })).id)
}

/** Fake Finnhub calendar of 2026–2027 with the 2026-12-24 13:00 early close, plus extra full-day closures. */
export async function calendar(...closures: string[]): Promise<void> {
  const day = (atDate: string, eventName: string, tradingHour = '') => ({ eventName, atDate, tradingHour, postMarket: '' })
  const holidays = [
    ['2026-01-01', "New Year's Day"], ['2026-01-19', 'Martin Luther King Jr. Day'], ['2026-02-16', "Washington's Birthday"],
    ['2026-04-03', 'Good Friday'], ['2026-05-25', 'Memorial Day'], ['2026-06-19', 'Juneteenth'], ['2026-07-03', 'Independence Day'],
    ['2026-09-07', 'Labor Day'], ['2026-11-26', 'Thanksgiving Day'], ['2026-12-25', 'Christmas'],
    ['2027-01-01', "New Year's Day"], ['2027-01-18', 'Martin Luther King Jr. Day'], ['2027-02-15', "Washington's Birthday"],
    ['2027-03-26', 'Good Friday'], ['2027-05-31', 'Memorial Day'], ['2027-06-18', 'Juneteenth'], ['2027-07-05', 'Independence Day'],
    ['2027-09-06', 'Labor Day'], ['2027-11-25', 'Thanksgiving Day'], ['2027-12-24', 'Christmas'],
  ].map(([d = '', n = '']) => day(d, n))
  const data = [
    ...holidays, day('2026-11-27', 'Thanksgiving Day', '09:30-13:00'), day('2026-12-24', 'Christmas', '09:30-13:00'),
    ...closures.map((d) => day(d, 'Test Closure')),
  ]
  const s = await api('POST', '/api/test-support/trading-calendar/fetch', {
    httpStatus: 200, body: { data, exchange: 'US', timezone: 'America/New_York' },
  })
  if (s.lastAttemptResult !== 'SUCCESS') throw new Error(`calendar: ${JSON.stringify(s)}`)
}

/** What the fake data source returns from now on; quote time New York `YYYY-MM-DDTHH:mm`. */
export async function source(prices: Record<string, number>, quotedAt = '2026-12-28T10:45'): Promise<void> {
  const cboe = Object.fromEntries(
    Object.entries(prices).map(([symbol, current_price]) => [
      symbol,
      { httpStatus: 200, body: { timestamp: `${quotedAt.replace('T', ' ')}:00`, data: { symbol, current_price, bid: null, ask: null, prev_day_close: 40, options: [] } } },
    ]),
  )
  await api('PUT', '/api/test-support/market-data/sources', { finnhubKeyPresent: true, cboe, finnhub: {} })
}

/** `source` + 立即刷新 through the API at the backend's current time. */
export async function pull(prices: Record<string, number>, quotedAt?: string): Promise<void> {
  await source(prices, quotedAt)
  const r = await api('POST', '/api/market-data/refresh')
  if (r.performed !== true) throw new Error(`refresh not performed: ${JSON.stringify(r)}`)
}

export const D_PRICES = { ZEXA: 48, QRTV: 33 }

/** Scenario D; `extra` trades go to 甲 before the pull. API account left at 甲. */
export async function scenarioD(...extra: string[]): Promise<void> {
  await setBackendNow(nyInstant(NOW))
  await calendar()
  setApiAccount(1)
  await api('PUT', '/api/accounts/1', { name: '甲', brokerNote: null })
  await apiTransfer('DEPOSIT', '30000.00', '2026-12-01T10:00')
  await transferIn(100, '2026-12-01')
  for (const line of [
    'STO 1 ZEXA 2026-12-31 50P', 'STO 1 ZEXA 2026-12-31 48.5C', 'STO 2 QRTV 2027-01-04 30P', 'BTO 1 QRTV 2026-12-31 32C',
    'STO 1 ZEXA 2027-01-05 47P', 'STO 1 IXQZ 2026-12-24 20P', 'STO 1 QRTV 2027-01-15 35P', ...extra,
  ]) await trade(line)
  expect(await createAccount('乙')).toBe(2)
  setApiAccount(2)
  await apiTransfer('DEPOSIT', '10000.00', '2026-12-01T10:00')
  await trade('STO 1 ZEXA 2026-12-28 45P')
  setApiAccount(1)
  await pull(D_PRICES)
}
