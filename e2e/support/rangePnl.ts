import { setApiAccount } from './backend'
import { nyInstant, setBackendNow } from './clock'
import { apiTransfer } from './fixtures'
import { api, JIA, YI } from './income'

/**
 * Scenario W of FEAT-066 (also used by FEAT-071), fictional tickers and accounts, December = EST, no 16:20 record on 12-17.
 * The transactions are listed in feat-066-range-pnl-breakdown.spec.ts.
 */
export type Chain = [price: number, options?: Record<string, number>]

/** The 16:20 record of `day`; fake CBOE, options quoted mark ± 0.05. */
export async function close(day: string, chains: Record<string, Chain>): Promise<void> {
  const cboe = Object.fromEntries(
    Object.entries(chains).map(([symbol, [price, marks = {}]]) => [
      symbol,
      {
        httpStatus: 200,
        body: {
          timestamp: `${day} 16:15:00`,
          data: {
            symbol, current_price: price, bid: null, ask: null, prev_day_close: 50,
            options: Object.entries(marks).map(([option, mark]) => ({
              option, bid: +(mark - 0.05).toFixed(2), ask: +(mark + 0.05).toFixed(2),
            })),
          },
        },
      },
    ]),
  )
  await api('PUT', '/api/test-support/market-data/sources', { finnhubKeyPresent: true, cboe, finnhub: {} })
  await setBackendNow(nyInstant(`${day}T16:20`))
  const t = await api('POST', '/api/test-support/market-data/tick')
  if (t.ran !== true || t.trigger !== 'CLOSE') throw new Error(`close ${day} did not run: ${JSON.stringify(t)}`)
}

export const P40 = 'QRTV261218P00040000'

export const buy = (symbol: string, shares: number, amount: string, at: string): Promise<unknown> =>
  api('POST', '/api/stock-trades', { type: 'BUY', symbol, shares, amount, tradedAtLocal: at, note: null })

export const sto = (symbol: string, expirationDate: string, strike: string, optionType: 'CALL' | 'PUT', netAmount: string): Promise<unknown> =>
  api('POST', '/api/option-trades', {
    symbol, expirationDate, strike, optionType, action: 'STO', contracts: 1, netAmount, tradedAtLocal: '2026-12-14T10:00', multiplier: 100, note: null,
  })

/** 测试甲 (account 1) and an empty 测试乙 (account 2; its records with `withYi`); `mark16` null = no 40P quote on 12-16. */
export async function seedJia({ withYi = false, mark16 = 2.1 }: { withYi?: boolean; mark16?: number | null } = {}): Promise<void> {
  await setBackendNow(nyInstant('2026-12-14T10:05'))
  await api('PUT', '/api/accounts/1', { name: JIA, brokerNote: null })
  await api('POST', '/api/accounts', { name: YI, brokerNote: null })
  await apiTransfer('DEPOSIT', '30000.00', '2026-12-14T09:35')
  await buy('ZEXA', 100, '5000.00', '2026-12-14T09:40')
  await sto('ZEXA', '2027-01-15', '55', 'CALL', '149.35')
  await sto('QRTV', '2026-12-18', '40', 'PUT', '119.35')
  await close('2026-12-14', { ZEXA: [50.5, { ZEXA270115C00055000: 1.5 }], QRTV: [40.5, { [P40]: 1.2 }] })
  await setBackendNow(nyInstant('2026-12-15T12:00'))
  await apiTransfer('WITHDRAWAL', '2000.00', '2026-12-15T10:00')
  await api('POST', '/api/option-trades/closes', {
    symbol: 'ZEXA', expirationDate: '2027-01-15', strike: '55', optionType: 'CALL', action: 'BTC', contracts: 1, netAmount: '80.65',
    tradedAtLocal: '2026-12-15T11:00', note: null,
  })
  if (withYi) {
    setApiAccount(2)
    await apiTransfer('DEPOSIT', '1000.00', '2026-12-15T09:40')
    await api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol: 'QRTV', shares: 10, amount: '380.00', tradeDate: '2026-12-15', note: null })
    setApiAccount(1)
  }
  await close('2026-12-15', { ZEXA: [49], QRTV: [39.5, { [P40]: 1.6 }] })
  await close('2026-12-16', { ZEXA: [51], QRTV: [38.5, mark16 === null ? {} : { [P40]: mark16 }] })
  await close('2026-12-18', { ZEXA: [52], QRTV: [37, { [P40]: 3 }] })
  await setBackendNow(nyInstant('2026-12-18T16:30'))
  await api('POST', '/api/option-trades/assignments', {
    symbol: 'QRTV', expirationDate: '2026-12-18', strike: '40', optionType: 'PUT', contracts: 1, assignmentDate: '2026-12-18', assignmentFee: '0.00', note: null,
  })
}
