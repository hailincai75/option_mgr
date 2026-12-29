import { BACKEND_URL, setApiAccount } from './backend'
import { nyInstant, setBackendNow } from './clock'
import { apiTransfer } from './fixtures'
import { apiTrade, apiTransferInShares } from './trade'

/** Scenario L of FEAT-046 (also used by FEAT-072); the records #1..#13 are listed in feat-046-all-accounts-lists.spec.ts. */

export const A_NAME = '甲账户'
export const B_NAME = '乙账户'

/** System ids of scenario L (contract table). */
export const T = { n4: 1, n5: 2, n6: 3, n7: 4, n8: 5, n9: 6, n10: 7, n11: 8 } as const
export const S = { n3: 1, n12: 2, n13: 3 } as const

export async function accountsCall(method: 'POST' | 'PUT', path: string, name: string): Promise<number> {
  const r = await fetch(`${BACKEND_URL}/api/accounts${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, brokerNote: null }),
  })
  if (r.status !== (method === 'POST' ? 201 : 200)) throw new Error(`${method} account ${r.status} ${await r.text()}`)
  return ((await r.json()) as { id: number }).id
}

export async function apiClose(t: { action: 'BTC' | 'STC'; strike: string; type: 'CALL' | 'PUT'; netAmount: string; time: string }): Promise<number> {
  const r = await fetch(`${BACKEND_URL}/api/option-trades/closes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: 'QRTV', expirationDate: '2026-12-18', strike: t.strike, optionType: t.type, action: t.action, contracts: 1, netAmount: t.netAmount, tradedAtLocal: t.time }),
  })
  if (r.status !== 201) throw new Error(`close failed: ${r.status} ${await r.text()}`)
  return ((await r.json()) as { id: number }).id
}

export async function apiStock(type: 'BUY' | 'SELL', shares: number, amount: string, time: string): Promise<number> {
  const r = await fetch(`${BACKEND_URL}/api/stock-trades`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, symbol: 'QRTV', shares, amount, tradedAtLocal: time, note: null }),
  })
  if (r.status !== 201) throw new Error(`${type} failed: ${r.status} ${await r.text()}`)
  return ((await r.json()) as { id: number }).id
}

export async function apiEditNote(tradeId: number, net: string, time: string, note: string, account: number | 'ALL'): Promise<Response> {
  return fetch(`${BACKEND_URL}/api/option-trades/${tradeId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Account-Id': String(account) },
    body: JSON.stringify({ contracts: 1, netAmount: net, tradedAtLocal: time, multiplier: 100, note }),
  })
}

export function expectId(what: string, actual: number, expected: number): void {
  if (actual !== expected) throw new Error(`${what}: expected system id ${expected}, got ${actual}`)
}

/** Scenario L; backend clock 2026-11-23 10:00 New York; API account 1. */
export async function seedL(): Promise<void> {
  await setBackendNow(nyInstant('2026-11-23T10:00'))
  setApiAccount(1)
  await accountsCall('PUT', '/1', A_NAME)
  const b = await accountsCall('POST', '', B_NAME)
  if (b !== 2) throw new Error(`乙账户 expected id 2, got ${b}`)

  setApiAccount(1)
  await apiTransfer('DEPOSIT', '50000.00', '2026-10-01T09:30') // #1
  setApiAccount(2)
  await apiTransfer('DEPOSIT', '20000.00', '2026-10-01T09:30') // #2
  setApiAccount(1)
  expectId('#3', await apiTransferInShares('IXQZ', 100, '2026-10-01', '5880.00'), S.n3)
  setApiAccount(2)
  expectId('#4', (await apiTrade({ action: 'BTO', symbol: 'QRTV', expiration: '2026-12-18', strike: '55', type: 'CALL', netAmount: '50.00', time: '2026-10-15T10:00' })).id, T.n4)
  expectId('#5', await apiClose({ action: 'STC', strike: '55', type: 'CALL', netAmount: '80.00', time: '2026-10-20T10:00' }), T.n5)
  setApiAccount(1)
  expectId('#6', (await apiTrade({ action: 'STO', symbol: 'QRTV', expiration: '2026-12-18', strike: '48', type: 'PUT', netAmount: '100.00', time: '2026-11-02T10:00' })).id, T.n6)
  setApiAccount(2)
  expectId('#7', (await apiTrade({ action: 'STO', symbol: 'QRTV', expiration: '2026-11-20', strike: '45', type: 'PUT', netAmount: '60.00', time: '2026-11-02T10:00' })).id, T.n7)
  setApiAccount(1)
  expectId('#8', await apiClose({ action: 'BTC', strike: '48', type: 'PUT', netAmount: '40.00', time: '2026-11-10T10:00' }), T.n8)
  expectId('#9', (await apiTrade({ action: 'STO', symbol: 'QRTV', expiration: '2026-12-18', strike: '50', type: 'PUT', netAmount: '118.70', time: '2026-11-16T10:00' })).id, T.n9)
  setApiAccount(2)
  expectId('#10', (await apiTrade({ action: 'STO', symbol: 'QRTV', expiration: '2026-12-18', strike: '50', type: 'PUT', netAmount: '120.00', time: '2026-11-16T10:00' })).id, T.n10)
  setApiAccount(1)
  expectId('#11', (await apiTrade({ action: 'STO', symbol: 'IXQZ', expiration: '2026-11-27', strike: '65', type: 'CALL', netAmount: '84.35', time: '2026-11-16T10:30' })).id, T.n11)
  setApiAccount(2)
  expectId('#12', await apiStock('BUY', 100, '4800.00', '2026-11-17T10:00'), S.n12)
  expectId('#13', await apiStock('SELL', 50, '2450.00', '2026-11-18T10:00'), S.n13)
  const edit = await apiEditNote(T.n10, '120.00', '2026-11-16T10:00', '同价位', 2)
  if (edit.status !== 200) throw new Error(`edit #10 note: ${edit.status} ${await edit.text()}`)
  setApiAccount(1)
}
