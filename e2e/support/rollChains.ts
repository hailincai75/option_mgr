import { setApiAccount } from './backend'
import { nyInstant, setBackendNow } from './clock'
import { apiTransfer, expect } from './fixtures'
import { api } from './income'

/**
 * Scenario R of FEAT-024 (also used by FEAT-071), "today" 2026-12-28 10:00 New York, fictional tickers. Account 甲 (1):
 * option trade ids 1–18 in the order Z1, Z0, Z2–Z5, B1–B5, C1, C2, C3, C3b, C4–C6. Account 乙 (2): QFZ with the 8 : 1
 * reverse split, ZWLK. QFZ has no quote.
 */
export const NOW = '2026-12-28T10:00'

/** Option trade ids of account 甲. */
export const T = { Z1: 1, Z0: 2, Z2: 3, Z3: 4, Z4: 5, Z5: 6, B2: 8, B3: 9, C2: 13, C3: 14, C3b: 15, C4: 16, C5: 17, C6: 18 } as const

/** `STO 1 ZEXA 2026-11-20 50C 85.35 2026-10-20T10:00`; returns the trade id. */
export async function trade(line: string): Promise<number> {
  const [action, contracts, symbol, expirationDate, strikeType = '', netAmount, tradedAtLocal] = line.split(' ')
  const open = action === 'STO' || action === 'BTO'
  const r = await api('POST', `/api/option-trades${open ? '' : '/closes'}`, {
    symbol, expirationDate, strike: strikeType.slice(0, -1), optionType: strikeType.endsWith('C') ? 'CALL' : 'PUT', action,
    contracts: Number(contracts), netAmount, tradedAtLocal, note: null, ...(open ? { multiplier: 100 } : {}),
  })
  return Number(r.id)
}

export async function transferIn(symbol: string, shares: number, amount: string): Promise<void> {
  await api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol, shares, amount, tradeDate: '2026-10-01', note: null })
}

/** Fake quotes: ZEXA 50.00 with Z4 at `z4` and Z0 at 0.50, IXQZ with C6 at 0.50; every mark ± 0.05. */
export async function setQuotes(z4: number): Promise<void> {
  const o = (option: string, mark: number) => ({ option, bid: +(mark - 0.05).toFixed(2), ask: +(mark + 0.05).toFixed(2) })
  const chain = (symbol: string, price: number, options: unknown[]) => ({
    httpStatus: 200,
    body: { timestamp: '2026-12-28 09:45:00', data: { symbol, current_price: price, bid: null, ask: null, prev_day_close: 50, options } },
  })
  await api('PUT', '/api/test-support/market-data/sources', {
    finnhubKeyPresent: true,
    cboe: {
      ZEXA: chain('ZEXA', 50, [o('ZEXA270115C00052000', z4), o('ZEXA270219C00060000', 0.5)]),
      IXQZ: chain('IXQZ', 30, [o('IXQZ270115C00032000', 0.5)]),
    },
    finnhub: {},
  })
}

export async function seedJia(): Promise<void> {
  await setBackendNow(nyInstant(NOW))
  setApiAccount(1)
  await api('PUT', '/api/accounts/1', { name: '甲', brokerNote: null })
  await apiTransfer('DEPOSIT', '50000.00', '2026-10-01T09:00')
  await transferIn('ZEXA', 300, '15000.00')
  await transferIn('IXQZ', 300, '9000.00')
  for (const line of [
    'STO 1 ZEXA 2026-11-20 50C 85.35 2026-10-20T10:00',
    'STO 1 ZEXA 2027-02-19 60C 70.35 2026-11-02T10:00',
    'BTC 1 ZEXA 2026-11-20 50C 120.65 2026-11-18T10:00',
    'STO 1 ZEXA 2026-12-18 52C 150.35 2026-11-18T10:05',
    'STO 1 ZEXA 2027-01-15 52C 190.35 2026-12-16T10:00',
    'BTC 1 ZEXA 2026-12-18 52C 60.65 2026-12-16T10:08',
    'STO 1 QRTV 2026-11-20 45P 60.35 2026-11-02T10:05',
    'BTC 1 QRTV 2026-11-20 45P 90.65 2026-11-16T10:00',
    'STO 1 QRTV 2026-12-18 44P 110.35 2026-11-24T10:00',
  ]) await trade(line)
  await api('POST', '/api/option-trades/assignments', {
    symbol: 'QRTV', expirationDate: '2026-12-18', strike: '44', optionType: 'PUT', contracts: 1, assignmentDate: '2026-12-18',
    assignmentFee: '0.00', note: null,
  })
  let last = 0
  for (const line of [
    'STO 1 QRTV 2027-01-15 46C 95.35 2026-12-21T10:00',
    'STO 3 IXQZ 2026-11-20 30C 180.00 2026-11-03T10:00',
    'BTC 3 IXQZ 2026-11-20 30C 240.00 2026-11-17T10:00',
    'STO 1 IXQZ 2026-12-18 31C 76.00 2026-11-25T10:00',
    'STO 1 IXQZ 2026-12-18 31C 74.00 2026-11-25T10:01',
    'BTC 1 IXQZ 2026-12-18 31C 40.00 2026-12-14T10:00',
    'BTC 1 IXQZ 2026-12-18 31C 30.00 2026-12-16T10:00',
    'STO 3 IXQZ 2027-01-15 32C 210.00 2026-12-16T10:10',
  ]) last = await trade(line)
  expect(last, 'C6 has the id of the contract examples').toBe(T.C6)
  await setQuotes(1.2)
  const t = await api('POST', '/api/test-support/market-data/tick')
  if (t.ran !== true) throw new Error(`tick did not run: ${JSON.stringify(t)}`)
}

export async function seedYi(): Promise<void> {
  await setBackendNow(nyInstant(NOW))
  expect((await api('POST', '/api/accounts', { name: '乙', brokerNote: null })).id).toBe(2)
  setApiAccount(2)
  await apiTransfer('DEPOSIT', '10000.00', '2026-10-01T09:00')
  await transferIn('QFZ', 800, '8000.00')
  await trade('STO 1 QFZ 2026-12-18 5C 30.35 2026-11-04T10:00')
  await trade('BTC 1 QFZ 2026-12-18 5C 20.65 2026-11-25T10:00')
  await trade('STO 1 QFZ 2027-01-15 5C 45.35 2026-11-25T10:05')
  await api('POST', '/api/stock-splits', {
    symbol: 'QFZ', effectiveDate: '2026-12-07', ratioOld: 8, ratioNew: 1, note: null,
    optionAdjustments: [{ expirationDate: '2027-01-15', strike: '5', optionType: 'CALL', newSymbol: 'QFZ1' }],
  })
  await trade('STO 1 ZWLK 2026-11-20 20P 55.35 2026-11-02T10:00')
  await trade('BTC 1 ZWLK 2026-11-20 20P 30.65 2026-11-16T10:00')
  await trade('STO 1 ZWLK 2026-12-18 20P 60.35 2026-11-16T10:05')
  await trade('STO 1 ZWLK 2026-12-18 20P 40.35 2026-11-30T10:00')
  await api('POST', '/api/option-trades/expirations', {
    symbol: 'ZWLK', expirationDate: '2026-12-18', strike: '20', optionType: 'PUT', contracts: 2,
  })
  setApiAccount(1)
}

export const link = (closeTradeId: number, ...openTradeIds: number[]) => api('POST', '/api/option-rolls/links', { closeTradeId, openTradeIds })
