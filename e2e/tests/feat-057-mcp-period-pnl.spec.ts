import { existsSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { pickCustomRange } from '../support/analysis'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant, setBackendNow } from '../support/clock'
import { apiTransfer, expect, test } from '../support/fixtures'
import { apiTrade, apiTransferInShares } from '../support/trade'

/**
 * FEAT-057 MCP 按月 / 季 / 年查看盈亏（docs/requirements/FEAT-057-mcp-period-pnl.md，Q309 A / Q310 A / Q311 A；
 * REST: docs/api/FEAT-008.md, FEAT-017.md, FEAT-033.md, FEAT-040.md). Acceptance 6 and the mocked-HTTP part of 7 are
 * covered by the unit tests in mcp/test; acceptance 9 is a manual check by the user.
 *
 * Same set-up as feat-056: each test starts the real MCP server (`node <repo>/mcp/dist/index.js`, stdio) with the official
 * SDK client, pointed at this worker's e2e backend (18080 + slot, never 8080). Quotes come from the in-memory fake Yahoo of
 * the e2e profile, never from the internet. A browser is used only where the requirement mentions the web page (AC5).
 * Requires `cd mcp && npm install && npm run build` (mcp/dist/index.js) and the backend boot jar.
 *
 * Scenario S: see scenarioS(). Realized P&L of account 2, recomputed by hand from the opening / closing amounts:
 *   E0 2025-12-31 option 700.00 − 200.00 = +500.00        E4 2026-11-20 option (expired)           = +62.35
 *   E1 2026-02-10 option 120.00 − 45.00  = +75.00         E5 2026-11-30 option 175.00 − 200.00     = −25.00
 *   E2 2026-09-30 option 90.00 − 130.00  = −40.00         E6 2026-12-01 option 80.25 − 30.00       = +50.25
 *   E3 2026-10-01 stock 2630.50 − 2500.00 = +130.50       E7 2026-12-02 option (assigned, FEAT-061) = +150.00
 *                                                         E8 2026-12-03 stock 5900 − 6000          = −100.00
 *   month   E6 E7 | E8        2 / 50.25 + 150.00 = 200.25                    1 / −100.00  3 / 100.25
 *   quarter + E4 E5 | E3      4 / 200.25 + 62.35 − 25.00 = 237.60           2 / 30.50    6 / 268.10
 *   year    + E1 E2           6 / 237.60 + 75.00 − 40.00 = 272.60           2 / 30.50    8 / 303.10
 * Unrealized: P1 mark 0.95 → −95.00, 118.70 − 95.00 = +23.70; 20 QRTV × 53.10 = 1062.00 − 1000.00 = +62.00;
 * total 967.00 / 85.70.
 * E0, E2 and E5 are late in the evening: by UTC they would fall into the next year / quarter / month.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
// E2E_MCP_ENTRY: another build, e.g. while mcp/dist is in use
const MCP_ENTRY = process.env.E2E_MCP_ENTRY ?? path.resolve(here, '../../mcp/dist/index.js')

const PERIOD = 'get_period_pnl'
const PNL = 'get_unrealized_pnl'
const REFRESH = 'refresh_quotes'
const MAIN = '默认账户'
const SMALL = '小账户'
const EMPTY = '空账户'

const DEC = '2026-12-18'
const P1 = 'QRTV 2026-12-18 50 P'
const NOW = '2026-12-03T10:00'
const TODAY = '2026-12-03'

// ------------------------------------------------------------------------------------------------ MCP client

interface ToolOutcome {
  /** true = the tool reported failure (isError result) or the call itself was rejected (thrown, e.g. schema). */
  failed: boolean
  /** true only when callTool threw instead of returning a result. */
  thrown: boolean
  text: string
  data: unknown
}

interface McpHandle {
  client: Client
  close: () => Promise<void>
}

async function startMcp(apiUrl: string, env: Record<string, string> = {}): Promise<McpHandle> {
  if (!existsSync(MCP_ENTRY)) throw new Error(`MCP server not built: ${MCP_ENTRY} (run "cd mcp && npm run build")`)
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_ENTRY],
    env: { ...getDefaultEnvironment(), ...env, OPTIONMGR_API_URL: apiUrl },
    stderr: 'pipe',
  })
  let err = ''
  transport.stderr?.on('data', (c: Buffer) => {
    err += c.toString('utf8')
  })
  const client = new Client({ name: 'feat-057-e2e', version: '0.0.1' })
  try {
    await client.connect(transport)
  } catch (e) {
    await new Promise((r) => setTimeout(r, 300)) // let stderr drain
    throw new Error(`MCP server did not start: ${e instanceof Error ? e.message : String(e)}\nstderr: ${err}`)
  }
  return {
    client,
    close: async () => {
      await client.close().catch(() => undefined)
    },
  }
}

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  try {
    const r = (await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000 })) as {
      content?: { type: string; text?: string }[]
      isError?: boolean
      structuredContent?: unknown
    }
    const text = (r.content ?? [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('\n')
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      data = r.structuredContent
    }
    return { failed: r.isError === true, thrown: false, text, data }
  } catch (e) {
    return { failed: true, thrown: true, text: e instanceof Error ? e.message : String(e), data: undefined }
  }
}

/** Successful call; returns the parsed JSON. */
async function ok<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const r = await call(client, name, args)
  expect(r.failed, `${name} should succeed, got: ${r.text}`).toBe(false)
  expect(r.data, `${name} should return JSON, got: ${r.text}`).toBeDefined()
  return r.data as T
}

/** Failure returned as an MCP error result (not a thrown protocol error), without a stack; returns its text. */
async function toolError(client: Client, name: string, args: Record<string, unknown>): Promise<string> {
  const r = await call(client, name, args)
  expect(r.failed, `${name} should fail, got: ${r.text}`).toBe(true)
  expect(r.thrown, `${name} should return an MCP error result, not throw: ${r.text}`).toBe(false)
  expect(r.text, name).not.toMatch(/\n\s+at\s/)
  expect(r.text, name).not.toMatch(/TypeError|fetch failed|ECONNREFUSED|ECONNRESET/)
  return r.text
}

type Json = Record<string, unknown>

interface Part {
  closedCount: number
  realizedPnl: string
}
interface Period {
  startDate: string
  endDate: string
  closedCount: number
  realizedPnlTotal: string
  option: Part
  stock: Part
  dividends: string
  interest: string
}
interface Totals {
  marketValue: string
  unrealizedPnl: string
  includedCount: number
  noQuoteCount: number
  expiredPendingCount: number
}
interface Unrealized {
  asOfDate: string
  option: Totals
  stock: Totals
  total: Totals
  excludedLabel: string | null
}
interface ThreePeriods {
  month: Period
  quarter: Period
  year: Period
}
interface AccountPnl extends ThreePeriods {
  accountId: number
  accountName: string
  unrealized: Unrealized
}
interface PeriodPnl {
  asOfDate: string
  accounts: AccountPnl[]
}

const periodPnl = (client: Client, args: { accountId?: number } = {}): Promise<PeriodPnl> =>
  ok<PeriodPnl>(client, PERIOD, args)

/** The only account of a call with `accountId`. */
async function one(client: Client, accountId = 2): Promise<AccountPnl> {
  const r = await periodPnl(client, { accountId })
  expect(r.accounts.map((a) => a.accountId)).toEqual([accountId])
  return r.accounts[0]!
}

// Expected values: "count / amount", as in the tables of the requirement.
function part(s: string): Part {
  const [count, amount] = s.split(' / ')
  return { closedCount: Number(count), realizedPnl: amount! }
}
function period(startDate: string, endDate: string, option: string, stock: string, total: string): Period {
  const t = part(total)
  return {
    startDate, endDate, closedCount: t.closedCount, realizedPnlTotal: t.realizedPnl, option: part(option), stock: part(stock),
    dividends: '0.00', interest: '0.00', // FEAT-070: never null; with amounts in feat-070-dividends-by-symbol.spec.ts
  }
}
/** Realized numbers of account 2 in scenario S; `end` ≤ 2026-12-31 and no closing after 2026-12-03. */
const smallPeriods = (end: string): ThreePeriods => ({
  month: period('2026-12-01', end, '2 / 200.25', '1 / -100.00', '3 / 100.25'),
  quarter: period('2026-10-01', end, '4 / 237.60', '2 / 30.50', '6 / 268.10'),
  year: period('2026-01-01', end, '6 / 272.60', '2 / 30.50', '8 / 303.10'),
})
const samePeriods = (end: string, option: string, stock: string, total: string): ThreePeriods => ({
  month: period('2026-12-01', end, option, stock, total),
  quarter: period('2026-10-01', end, option, stock, total),
  year: period('2026-01-01', end, option, stock, total),
})
const mainPeriods = (end: string): ThreePeriods => samePeriods(end, '1 / -12.50', '0 / 0.00', '1 / -12.50')
const emptyPeriods = (end: string): ThreePeriods => samePeriods(end, '0 / 0.00', '0 / 0.00', '0 / 0.00')
const threePeriods = ({ month, quarter, year }: AccountPnl): ThreePeriods => ({ month, quarter, year })

const totals = (
  marketValue: string, unrealizedPnl: string, includedCount: number, noQuoteCount = 0, expiredPendingCount = 0,
): Totals => ({ marketValue, unrealizedPnl, includedCount, noQuoteCount, expiredPendingCount })
const NONE = totals('0.00', '0.00', 0)
const noHoldings = (asOfDate: string): Unrealized => ({
  asOfDate, option: NONE, stock: NONE, total: NONE, excludedLabel: null,
})
const SMALL_UNREALIZED: Unrealized = {
  asOfDate: TODAY,
  option: totals('-95.00', '23.70', 1),
  stock: totals('1062.00', '62.00', 1),
  total: totals('967.00', '85.70', 2),
  excludedLabel: null,
}
/** P1 expired, not processed yet. */
const smallExpiredPending = (asOfDate: string): Unrealized => ({
  asOfDate,
  option: totals('0.00', '0.00', 0, 0, 1),
  stock: totals('1062.00', '62.00', 1),
  total: totals('1062.00', '62.00', 1, 0, 1),
  excludedLabel: '1 个持仓已到期待处理，未计入',
})

/** The listed fields of `o`. A missing field fails here instead of vanishing on both sides of a comparison. */
function pick(o: unknown, keys: readonly string[]): Json {
  const missing = keys.filter((k) => !(k in (o as Json)))
  if (missing.length > 0) throw new Error(`fields missing: ${missing.join(', ')} in ${JSON.stringify(o)}`)
  return Object.fromEntries(keys.map((k) => [k, (o as Json)[k]]))
}

const STARTS_2026 = { month: '2026-12-01', quarter: '2026-10-01', year: '2026-01-01' }
const STARTS_2027 = { month: '2027-01-01', quarter: '2027-01-01', year: '2027-01-01' }

/**
 * "数字与网页盈亏分析页的"已实现"选同一账户、同一日期范围时相同": every period equals GET /api/pnl-summary (the page's endpoint) for
 * `starts` – `end`, and the closed-trades totals of the same range; the snapshot equals the unrealized summary.
 * The ranges come from the test, not from the tool.
 */
async function expectSameAsRest(a: AccountPnl, end: string, starts: typeof STARTS_2026): Promise<void> {
  for (const p of ['month', 'quarter', 'year'] as const) {
    const range = `startDate=${starts[p]}&endDate=${end}`
    const what = `account ${a.accountId} ${p} ${range}`
    const summary = await restGet<Json>(`/api/pnl-summary?${range}`, a.accountId)
    expect([summary['dividends'], summary['interest']], 'scenario S has neither').toEqual([null, null])
    expect(a[p], what).toEqual({
      ...pick(summary, ['startDate', 'endDate', 'closedCount', 'realizedPnlTotal', 'option', 'stock']),
      dividends: '0.00', interest: '0.00',
    })
    const closed = await restGet<Json>(`/api/closed-trades?${range}&page=1&size=100`, a.accountId)
    expect([a[p].closedCount, a[p].realizedPnlTotal], what).toEqual([
      closed['filteredCount'], closed['filteredRealizedPnlTotal'],
    ])
  }
  const unrealized = await restGet<Json>('/api/positions/unrealized-summary', a.accountId)
  expect(a.unrealized).toEqual(pick(unrealized, ['asOfDate', 'option', 'stock', 'total', 'excludedLabel']))
}

// ------------------------------------------------------------------------------------------------ REST

async function rest<T>(p: string, account: number | null, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const headers = new Headers(init.headers)
  if (account !== null) headers.set('X-Account-Id', String(account))
  if (init.body !== undefined) headers.set('Content-Type', 'application/json')
  const r = await fetch(`${BACKEND_URL}${p}`, { ...init, headers })
  const text = await r.text()
  return { status: r.status, body: (text ? JSON.parse(text) : undefined) as T }
}

async function restGet<T>(p: string, account = 2): Promise<T> {
  const r = await rest<T>(p, account)
  expect(r.status, `GET ${p}: ${JSON.stringify(r.body)}`).toBe(200)
  return r.body
}

async function restSend<T>(
  method: 'POST' | 'PUT', p: string, body: unknown, status: number, account: number | null = 2,
): Promise<T> {
  const r = await rest<T>(p, account, { method, body: body === undefined ? undefined : JSON.stringify(body) })
  expect(r.status, `${method} ${p}: ${JSON.stringify(r.body)}`).toBe(status)
  return r.body
}

interface Contract {
  symbol: string
  expirationDate: string
  strike: string
  optionType: 'CALL' | 'PUT'
}
const contract = (symbol: string, expirationDate: string, strike: string, optionType: 'CALL' | 'PUT'): Contract => ({
  symbol, expirationDate, strike, optionType,
})

/** Opens one contract in the current API account. */
async function open(c: Contract, action: 'BTO' | 'STO', netAmount: string, time: string): Promise<void> {
  await apiTrade({
    action, symbol: c.symbol, expiration: c.expirationDate, strike: c.strike, type: c.optionType, netAmount, time,
  })
}

/** Closes one contract; returns the realized P&L the backend recorded. */
async function close(
  c: Contract, action: 'BTC' | 'STC', netAmount: string, tradedAtLocal: string, account = 2,
): Promise<string> {
  const r = await restSend<{ realizedPnl: string }>(
    'POST', '/api/option-trades/closes', { ...c, action, contracts: 1, netAmount, tradedAtLocal }, 201, account,
  )
  return r.realizedPnl
}

async function sellShares(symbol: string, shares: number, amount: string, tradedAtLocal: string): Promise<string> {
  const r = await restSend<{ realizedPnl: string }>(
    'POST', '/api/stock-trades', { type: 'SELL', symbol, shares, amount, tradedAtLocal, note: null }, 201,
  )
  return r.realizedPnl
}

/** FEAT-061: the option side realizes the covered lots' opening net (`realizedPnl`). */
async function assign(c: Contract, assignmentDate: string, assignmentFee: string, realizedPnl: string): Promise<Json> {
  const r = await restSend<{ realizedPnl: string; assignment: Json }>(
    'POST', '/api/option-trades/assignments', { ...c, contracts: 1, assignmentDate, assignmentFee, note: null }, 201,
  )
  expect(r.realizedPnl).toBe(realizedPnl)
  return r.assignment
}

async function exercise(c: Contract, exerciseDate: string, exerciseFee: string, realizedPnl: string): Promise<Json> {
  const r = await restSend<{ realizedPnl: string; exercise: Json }>(
    'POST', '/api/option-trades/exercises', { ...c, contracts: 1, exerciseDate, exerciseFee, note: null }, 201,
  )
  expect(r.realizedPnl).toBe(realizedPnl)
  return r.exercise
}

async function createAccount(name: string, id: number): Promise<void> {
  const r = await restSend<{ id: number }>('POST', '/api/accounts', { name, brokerNote: null }, 201, null)
  expect(r.id).toBe(id)
}

// ------------------------------------------------------------------------------------------------ fake quotes

/** Fake Yahoo: QRTV at `price`, P1 bid 0.90 / ask 1.00 (mark 0.95); everything else is unreachable. */
async function setQrtvPrice(price: number, local: string): Promise<void> {
  const expiration = Date.parse(`${DEC}T00:00:00Z`) / 1000
  const body = {
    optionChain: {
      error: null,
      result: [{
        underlyingSymbol: 'QRTV',
        expirationDates: [expiration],
        quote: {
          symbol: 'QRTV', regularMarketTime: Date.parse(nyInstant(local)) / 1000, marketState: 'REGULAR',
          regularMarketPrice: price,
        },
        options: [{
          expirationDate: expiration,
          calls: [],
          puts: [{
            contractSymbol: 'QRTV261218P00050000', strike: 50, bid: 0.9, ask: 1.0, lastPrice: 1.11, impliedVolatility: 0.3,
            volume: 12, openInterest: 340, contractSize: 'REGULAR', currency: 'USD', expiration,
          }],
        }],
      }],
    },
  }
  await restSend('PUT', '/api/test-support/market-data/sources', {
    finnhubKeyPresent: true,
    cboe: {},
    finnhub: {},
    yahoo: {
      handshake: { httpStatus: 200, rawBody: 'AbCdEfGhIjK' },
      symbols: { QRTV: { byDate: { [DEC]: { httpStatus: 200, body } } } },
    },
  }, 204, null)
}

async function sourceRequestCount(): Promise<number> {
  return (await restGet<{ requests: unknown[] }>('/api/test-support/market-data/requests')).requests.length
}

// ------------------------------------------------------------------------------------------------ scenario

/** Scenario S, entered through REST (the tool under test only reads); each recorded P&L is checked against the table. */
async function scenarioS(): Promise<void> {
  await restSend(
    'PUT', '/api/test-support/market-data/settings', { optionSource: 'YAHOO', riskFreeRatePercent: null }, 200, null,
  )
  await setBackendNow(nyInstant('2026-12-02T12:00'))
  await createAccount(SMALL, 2)
  await createAccount(EMPTY, 3)

  // account 1
  const a1 = contract('QRTV', DEC, '50', 'PUT')
  setApiAccount(1)
  await apiTransfer('DEPOSIT', '20000.00', '2026-11-02T10:00')
  await open(a1, 'STO', '40.00', '2026-11-25T10:00')
  expect(await close(a1, 'BTC', '52.50', '2026-12-02T11:00', 1)).toBe('-12.50') // A1

  // account 2
  setApiAccount(2)
  await apiTransfer('DEPOSIT', '100000.00', '2025-12-01T10:00')
  const e0 = contract('QRTV', '2026-01-16', '50', 'PUT')
  await open(e0, 'STO', '700.00', '2025-12-02T10:00')
  expect(await close(e0, 'BTC', '200.00', '2025-12-31T22:00')).toBe('500.00')
  const e1 = contract('QRTV', '2026-03-20', '50', 'PUT')
  await open(e1, 'STO', '120.00', '2026-01-20T10:00')
  expect(await close(e1, 'BTC', '45.00', '2026-02-10T10:00')).toBe('75.00')
  const e2 = contract('QRTV', '2026-10-16', '50', 'PUT')
  await open(e2, 'STO', '90.00', '2026-09-14T10:00')
  expect(await close(e2, 'BTC', '130.00', '2026-09-30T23:30')).toBe('-40.00')
  await apiTransferInShares('IXQZ', 50, '2026-09-01', '2500.00')
  expect(await sellShares('IXQZ', 50, '2630.50', '2026-10-01T00:10')).toBe('130.50') // E3
  const e4 = contract('QRTV', '2026-11-20', '45', 'PUT')
  await open(e4, 'STO', '62.35', '2026-10-26T10:00')
  const e5 = contract('QRTV', DEC, '55', 'CALL')
  await open(e5, 'BTO', '200.00', '2026-11-16T10:00')
  expect(await close(e5, 'STC', '175.00', '2026-11-30T23:50')).toBe('-25.00')
  const e6 = contract('QRTV', DEC, '45', 'PUT')
  await open(e6, 'STO', '80.25', '2026-11-17T10:00')
  expect(await close(e6, 'BTC', '30.00', '2026-12-01T00:05')).toBe('50.25')
  const e7 = contract('IXQZ', DEC, '60', 'PUT')
  await open(e7, 'STO', '150.00', '2026-11-18T10:00')
  await open(contract('QRTV', DEC, '50', 'PUT'), 'STO', '118.70', '2026-11-24T10:00') // P1
  await apiTransferInShares('QRTV', 20, '2026-09-01', '1000.00')
  // recorded on 2026-12-02, counted on the expiration date
  const expired = await restSend<Json>('POST', '/api/option-trades/expirations', { ...e4, contracts: 1 }, 201)
  expect(expired).toMatchObject({ realizedPnl: '62.35', tradedAtLocal: '2026-11-20T16:00:00' })

  await setBackendNow(nyInstant(NOW))
  expect(await assign(e7, '2026-12-02', '0.00', '150.00')).toMatchObject({ premium: '150.00', shares: 100, stockCost: '6000.00' })
  expect(await sellShares('IXQZ', 100, '5900.00', '2026-12-03T09:45')).toBe('-100.00') // E8

  await setQrtvPrice(53.1, NOW)
  expect(await restSend<Json>('POST', '/api/market-data/refresh', undefined, 200, null)).toMatchObject({ performed: true })
  expect((await rest('/api/test-support/market-data/requests', null, { method: 'DELETE' })).status).toBe(204)
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-057 MCP get_period_pnl', () => {
  let mcp: McpHandle

  test.beforeEach(async () => {
    mcp = await startMcp(BACKEND_URL)
  })

  test.afterEach(async () => {
    setApiAccount(1)
    await mcp?.close()
  })

  test('AC1 + AC2: every account, three periods, option / stock apart, unrealized snapshot, nothing else; equals the web page endpoints', async () => {
    await scenarioS()
    const r = await periodPnl(mcp.client)
    // the whole result: no cross-account total, no per-symbol / per-month rows, amounts are strings
    expect(r).toEqual({
      asOfDate: TODAY,
      accounts: [
        { accountId: 1, accountName: MAIN, ...mainPeriods(TODAY), unrealized: noHoldings(TODAY) },
        { accountId: 2, accountName: SMALL, ...smallPeriods(TODAY), unrealized: SMALL_UNREALIZED },
        { accountId: 3, accountName: EMPTY, ...emptyPeriods(TODAY), unrealized: noHoldings(TODAY) },
      ],
    })
    for (const a of r.accounts) await expectSameAsRest(a, TODAY, STARTS_2026)

    // same snapshot as get_unrealized_pnl
    const now = await ok<{ summary: Json }>(mcp.client, PNL, { accountId: 2 })
    const groups = ['option', 'stock', 'total', 'excludedLabel']
    expect(pick(r.accounts[1]!.unrealized, groups)).toEqual(pick(now.summary, groups))
    // E0 exists, it is only outside 2026: 303.10 + 500.00
    expect(await restGet('/api/pnl-summary')).toMatchObject({ closedCount: 9, realizedPnlTotal: '803.10' })
  })

  test('AC2: QRTV 53.10 → 54.10: unchanged until refreshed, then stock unrealized 82.00; the three periods stay the same', async () => {
    await scenarioS()
    await setQrtvPrice(54.1, '2026-12-03T10:02')
    await setBackendNow(nyInstant('2026-12-03T10:02'))
    expect((await one(mcp.client)).unrealized).toEqual(SMALL_UNREALIZED)
    expect(await sourceRequestCount()).toBe(0) // rule 1: reading does not refresh

    expect(await ok<Json>(mcp.client, REFRESH, {})).toMatchObject({ performed: true })
    const after = await one(mcp.client)
    expect(after.unrealized).toEqual({
      ...SMALL_UNREALIZED, stock: totals('1082.00', '82.00', 1), total: totals('987.00', '105.70', 2),
    })
    expect(threePeriods(after)).toEqual(smallPeriods(TODAY))
    await expectSameAsRest(after, TODAY, STARTS_2026)
  })

  test('AC3: accountId 2 → only account 2, same numbers; 999 → 404 ACCOUNT_NOT_FOUND; dates and other parameters are refused', async () => {
    await scenarioS()
    expect(await periodPnl(mcp.client, { accountId: 2 })).toEqual({
      asOfDate: TODAY,
      accounts: [{ accountId: 2, accountName: SMALL, ...smallPeriods(TODAY), unrealized: SMALL_UNREALIZED }],
    })

    const text = await toolError(mcp.client, PERIOD, { accountId: 999 })
    expect(JSON.parse(text)).toMatchObject({ httpStatus: 404, code: 'ACCOUNT_NOT_FOUND' })

    const requests: string[] = []
    const port = await freePort()
    const proxy = await startProxy(port, (r) => requests.push(r))
    const m = await startMcp(`http://localhost:${port}`)
    try {
      for (const bad of [{ accountId: 'ALL' }, { accountId: '2' }, { accountId: 1.5 }]) {
        const r = await call(m.client, PERIOD, bad)
        expect(r.failed, `${JSON.stringify(bad)}: ${r.text}`).toBe(true)
      }
      // Q311: a date must not be ignored (the caller would take the current periods for the ones asked for)
      for (const param of ['startDate', 'endDate', 'asOfDate', 'month', 'year', 'symbol']) {
        const r = await call(m.client, PERIOD, { accountId: 2, [param]: '2026-11-01' })
        expect(r.failed, `${param}: ${r.text}`).toBe(true)
        expect(r.text).toContain(`本工具没有这些参数：${param}`)
      }
      expect(requests).toEqual([])
    } finally {
      await m.close()
      await closeServer(proxy)
    }
  })

  test('AC4: 2026-12-31 23:30 New York (UTC 2027) → still the 2026 periods; 2027-01-01 00:10 → all three 2027-01-01, all 0 / 0.00', async () => {
    await scenarioS()
    const EVE = '2026-12-31'
    await setBackendNow(nyInstant(`${EVE}T23:30`))
    const eve = await periodPnl(mcp.client)
    expect(eve).toEqual({
      asOfDate: EVE,
      accounts: [
        { accountId: 1, accountName: MAIN, ...mainPeriods(EVE), unrealized: noHoldings(EVE) },
        { accountId: 2, accountName: SMALL, ...smallPeriods(EVE), unrealized: smallExpiredPending(EVE) },
        { accountId: 3, accountName: EMPTY, ...emptyPeriods(EVE), unrealized: noHoldings(EVE) },
      ],
    })
    for (const a of eve.accounts) await expectSameAsRest(a, EVE, STARTS_2026)
    // the time zone of the computer the MCP server runs on does not matter
    for (const TZ of ['Asia/Tokyo', 'Pacific/Honolulu']) {
      const m = await startMcp(BACKEND_URL, { TZ })
      try {
        expect(await periodPnl(m.client), TZ).toEqual(eve)
      } finally {
        await m.close()
      }
    }

    await setBackendNow(nyInstant('2027-01-01T00:10'))
    const newYear = await periodPnl(mcp.client)
    expect(newYear.asOfDate).toBe('2027-01-01')
    expect(newYear.accounts.map((a) => a.accountId)).toEqual([1, 2, 3])
    const zero = period('2027-01-01', '2027-01-01', '0 / 0.00', '0 / 0.00', '0 / 0.00')
    for (const a of newYear.accounts) {
      expect(threePeriods(a), a.accountName).toEqual({ month: zero, quarter: zero, year: zero })
      await expectSameAsRest(a, '2027-01-01', STARTS_2027)
    }
  })

  test('AC5: 2026-12-21, P1 expired and unprocessed → not realized, excludedLabel; expired on the web page → month option 3 / 318.95', async ({ page }) => {
    await scenarioS()
    const MON = '2026-12-21'
    await fixNow(page, nyInstant(`${MON}T10:00`))
    const pending = await one(mcp.client)
    expect(threePeriods(pending)).toEqual(smallPeriods(MON)) // month option still 2 / 200.25
    expect(pending.unrealized).toEqual(smallExpiredPending(MON))
    await expectSameAsRest(pending, MON, STARTS_2026)

    await page.goto('/positions')
    await expect(page.getByTestId('positions-as-of')).toBeVisible()
    await page.getByTestId('account-switcher').click()
    await page.getByTestId('account-option-2').click()
    await expect(page.getByTestId('account-current')).toHaveText(SMALL)
    await page.locator(`[data-testid="position-row"][data-contract="${P1}"]`).getByTestId('position-expire').click()
    const dialog = page.getByTestId('expire-modal').getByRole('dialog')
    await dialog.getByTestId('expire-submit').click()
    await expect(dialog.getByTestId('expire-result-pnl')).toHaveText('+118.70')
    await dialog.getByTestId('expire-done').click()

    // + 118.70 on 2026-12-18 in all three periods
    const done = await one(mcp.client)
    expect(threePeriods(done)).toEqual({
      month: period('2026-12-01', MON, '3 / 318.95', '1 / -100.00', '4 / 218.95'),
      quarter: period('2026-10-01', MON, '5 / 356.30', '2 / 30.50', '7 / 386.80'),
      year: period('2026-01-01', MON, '7 / 391.30', '2 / 30.50', '9 / 421.80'),
    })
    expect(done.unrealized).toEqual({
      asOfDate: MON, option: NONE, stock: totals('1062.00', '62.00', 1), total: totals('1062.00', '62.00', 1),
      excludedLabel: null,
    })
    await expectSameAsRest(done, MON, STARTS_2026)

    // the tab 已实现 of 盈亏分析 shows the same for the same account and range
    await page.goto('/pnl-summary')
    await expect(page.getByTestId('account-current')).toHaveText(SMALL)
    const shown = [['2026-12-01', '4', '+218.95'], ['2026-10-01', '7', '+386.80'], ['2026-01-01', '9', '+421.80']] as const
    for (const [start, count, total] of shown) {
      await pickCustomRange(page, start, MON)
      await expect(page.getByTestId('pnl-total-count')).toHaveText(count)
      await expect(page.getByTestId('pnl-total')).toHaveText(total)
    }
  })

  test('rules 8c–8e (FEAT-061): an assignment / exercise realizes the option side at once (opening net); stock cost / proceeds without the premium', async () => {
    await setBackendNow(nyInstant(NOW))
    await createAccount(SMALL, 2)
    setApiAccount(2)
    await apiTransfer('DEPOSIT', '50000.00', '2026-11-02T10:00')
    const expectAll = async (option: string, stock: string, total: string): Promise<AccountPnl> => {
      const a = await one(mcp.client)
      // everything is realized in December, so month = quarter = year
      expect(threePeriods(a)).toEqual(samePeriods(TODAY, option, stock, total))
      await expectSameAsRest(a, TODAY, STARTS_2026)
      return a
    }

    // short call, premium 150.00 → option +150.00; assigned with a 1.25 fee: 6000.00 − 1.25 = 5998.75; − 5500.00 = +498.75
    await apiTransferInShares('IXQZ', 100, '2026-11-17', '5500.00')
    const call60 = contract('IXQZ', DEC, '60', 'CALL')
    await open(call60, 'STO', '150.00', '2026-11-18T10:00')
    await expectAll('0 / 0.00', '0 / 0.00', '0 / 0.00') // 8c: the premium alone is not realized before the event
    expect(await assign(call60, '2026-12-01', '1.25', '150.00')).toMatchObject({ proceeds: '5998.75', stockRealizedPnl: '498.75' })
    await expectAll('1 / 150.00', '1 / 498.75', '2 / 648.75') // one event, two records; same total as before FEAT-061

    // long put, paid 80.35 → option −80.35; exercised: proceeds 5500.00; − 5000.00 = +500.00
    await apiTransferInShares('QRTV', 100, '2026-11-17', '5000.00')
    const put55 = contract('QRTV', DEC, '55', 'PUT')
    await open(put55, 'BTO', '80.35', '2026-11-18T10:00')
    expect(await exercise(put55, '2026-12-01', '0.00', '-80.35')).toMatchObject({ proceeds: '5500.00', stockRealizedPnl: '500.00' })
    await expectAll('2 / 69.65', '2 / 998.75', '4 / 1068.40')

    // long call, paid 30.00 → option −30.00, exercised: cost 1000.00; short put, premium 45.00 → option +45.00, assigned: cost 900.00
    const call10 = contract('QFZ', DEC, '10', 'CALL')
    await open(call10, 'BTO', '30.00', '2026-11-18T10:00')
    expect(await exercise(call10, '2026-12-01', '0.00', '-30.00')).toMatchObject({ stockCost: '1000.00' })
    const put9 = contract('QFZ', DEC, '9', 'PUT')
    await open(put9, 'STO', '45.00', '2026-11-18T10:00')
    expect(await assign(put9, '2026-12-02', '0.00', '45.00')).toMatchObject({ stockCost: '900.00' })
    const held = await expectAll('4 / 84.65', '2 / 998.75', '6 / 1083.40') // the option side is realized at once
    // the shares have no quote: left out of the snapshot and said so; realized P&L is not affected
    expect(held.unrealized).toMatchObject({
      stock: totals('0.00', '0.00', 0, 1), total: totals('0.00', '0.00', 0, 1), excludedLabel: '1 个持仓无报价，未计入',
    })
    // 200 shares sold for 2000.00 − (1000.00 + 900.00) = +100.00
    expect(await sellShares('QFZ', 200, '2000.00', '2026-12-03T09:45')).toBe('100.00')
    const sold = await expectAll('4 / 84.65', '3 / 1098.75', '7 / 1183.40')
    expect(sold.unrealized).toEqual(noHoldings(TODAY))
  })

  test('AC7: backend not running → Q286 message with the address, no stack; works once it is up, no MCP restart', async () => {
    await scenarioS()
    const port = await freePort()
    const url = `http://localhost:${port}`
    const down = await startMcp(url)
    let proxy: http.Server | undefined
    try {
      for (const args of [{}, { accountId: 2 }]) {
        const text = await toolError(down.client, PERIOD, args)
        expect(text).toContain(`Option Manager 后端没有运行（${url} 连不上），请先运行 start.cmd`)
        expect(text).not.toMatch(/realizedPnl|accountName/)
      }
      proxy = await startProxy(port)
      expect(threePeriods(await one(down.client))).toEqual(smallPeriods(TODAY))
    } finally {
      await down.close()
      if (proxy) await closeServer(proxy)
    }
  })

  test('AC8: 26 tools (since FEAT-072); get_period_pnl has only the optional accountId; the description carries every point of rule 8', async () => {
    const { tools } = await mcp.client.listTools()
    // the parameters of the other 13 are checked in feat-053 / feat-055 / feat-056 / feat-058
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'list_accounts', 'list_option_positions', 'record_option_open', 'record_option_close',
        'list_stock_positions', 'record_stock_buy', 'record_stock_sell', 'record_stock_transfer_in', REFRESH, PNL, PERIOD,
        'record_option_assignment', 'record_option_exercise', 'record_option_expiration',
        'preview_stock_split', 'record_stock_split', 'record_fractional_cash', 'set_adjusted_option_cash', 'record_cash_income',
        'get_expiration_alerts', 'list_roll_chains', 'get_account_performance', // FEAT-071
        'list_trades', 'list_closed_trades', 'get_cash_ledger', 'get_pnl_by_symbol', // FEAT-072
      ].sort(),
    )
    const tool = (name: string): (typeof tools)[number] => tools.find((t) => t.name === name)!
    const props = (tool(PERIOD).inputSchema.properties ?? {}) as Record<string, { type?: string }>
    expect(Object.entries(props).map(([k, v]) => [k, v.type])).toEqual([['accountId', 'integer']])
    expect(tool(PERIOD).inputSchema.required ?? []).toEqual([])

    // key facts, not sentences: [what, pattern]
    const points: [string, RegExp][] = [
      ['a: realized P&L', /已实现盈亏/],
      ['a: closed / expired / assigned / exercised / stock sold', /^(?=[^]*平仓)(?=[^]*作废)(?=[^]*指派)(?=[^]*行权)(?=[^]*卖出)/],
      ['a: not the positions still held', /不(含|包含|包括|计入)[^。；]{0,10}(持有|未平仓|持仓)/],
      ['a: fees included', /手续费[^。；，]{0,4}(计入|扣除)|(已|包?含|计入|扣除)[^。；，]{0,4}手续费/],
      ['a: realized without dividends / interest', /已实现盈亏不(含|包含|包括|计入)[^。；]{0,4}股息[^。；]{0,4}利息/],
      ['a: they are separate fields, not to be added (FEAT-070)', /单独列出[^。；]{0,4}dividends[^。；]{0,4}interest[^。]{0,8}不要加进已实现/],
      ['a: no account fees, they are in get_pnl_by_symbol (FEAT-072)', /不(含|包含|包括|计入)[^。；]{0,4}账户费用[^。；]{0,8}get_pnl_by_symbol/],
      ['b: unrealized is a snapshot of now', /unrealized[^。]{0,30}快照/],
      ['b: not the change of a period', /不是[^。]{0,24}变化/],
      ['b: do not add it to a period', /(不要|不能|不可|勿)[^。；]{0,10}加/],
      ['b: do not derive a period change from it', /推算|推出|推断/],
      ['c: closings and sales by trade date', /成交日/],
      ['c: expired worthless by expiration date', /作废[^。；]{0,8}到期日/],
      ['c: New York dates', /美东/],
      ['c: opening premium not counted before the closing', /平仓前[^。；]{0,12}不(计入|算)/],
      // FEAT-061 rule 8: the old "1 笔 0.00 / 权利金并入股票" points are replaced by the new rule
      ['d: assigned / exercised option = 1 record, P&L = covered lots\' opening net', /1 ?笔[^。]{0,20}开仓净额/],
      ['d: fees included in it', /开仓净额[^。；]{0,4}含手续费/],
      ['d: counted in option', /计入 ?option/],
      ['d: on the assignment / exercise date', /归属[^。；]{0,4}被指派 ?\/ ?行权日/],
      ['d: premium not in the stock cost or proceeds', /权利金[^。；]{0,4}不计入[^。；]{0,4}股票成本[^。；]{0,4}卖出实收/],
      ['d: stock cost = strike × shares + fee', /股票成本[^。；]{0,4}行权价 ?× ?股数 ?\+ ?费用/],
      ['d: proceeds = strike × shares − fee', /卖出实收[^。；]{0,4}行权价 ?× ?股数 ?− ?费用/],
      ['e: closedCount counts records', /closedCount[^。]{0,12}记录/],
      ['e: call assigned / put exercised = 2', /2 ?笔/],
      ['e: not for a win rate', /胜率/],
      ['f: the periods contain each other', /包含/],
      ['f: do not add them', /不(能|要|可)[^。；]{0,4}相加/],
      ['f: no cross-account total', /(没有|不提供|不给|无)[^。；]{0,4}跨账户/],
      ['g: tell the user excludedLabel', /excludedLabel/],
      ['g: expired, unprocessed: not realized yet', /到期[^。；]{0,3}待处理[^。；]{0,24}(没|未|不)[^。；]{0,6}已实现/],
      ['h: latest stored quote', /最近一次[^。；]{0,4}报价/],
      ['h: refresh_quotes first for the latest price', /refresh_quotes/],
      ['h: details with get_unrealized_pnl', /get_unrealized_pnl/],
    ]
    const d = tool(PERIOD).description ?? ''
    for (const [what, pattern] of points) expect.soft(d, what).toMatch(pattern)
    // FEAT-061: the old wording must be gone
    for (const old of [/并入[^。；]{0,4}股票/, /1 ?笔[^。]{0,16}0\.00/, /权利金已计入/]) expect.soft(d, `old wording ${old}`).not.toMatch(old)
    expect.soft(tool(PNL).description ?? '', 'get_unrealized_pnl points to get_period_pnl').toMatch(
      /已实现盈亏[^。]{0,10}get_period_pnl|get_period_pnl[^。]{0,20}已实现盈亏/,
    )
  })

  test('AC8, rules 1 + 3: only GETs, "today" read once; trades, cash, quotes and quote times are the same afterwards', async () => {
    await scenarioS()
    const paths = [
      '/api/option-trades?page=1&size=100', '/api/stock-trades?page=1&size=100', '/api/cash/summary',
      '/api/cash/ledger?page=1&size=100', '/api/option-positions', '/api/stock-positions', '/api/market-data/status',
    ]
    const books = async (): Promise<unknown> =>
      Promise.all([1, 2, 3].flatMap((account) => paths.map((p) => restGet(p, account))))
    const requests: string[] = []
    const port = await freePort()
    const proxy = await startProxy(port, (r) => requests.push(r))
    const m = await startMcp(`http://localhost:${port}`)
    try {
      const before = await books()
      expect((await periodPnl(m.client)).accounts).toHaveLength(3)
      expect(requests.length).toBeGreaterThan(0)
      expect(requests.filter((r) => r.startsWith('GET /api/dashboard')).length).toBeLessThanOrEqual(1)
      await periodPnl(m.client, { accountId: 2 })
      expect(requests.filter((r) => !r.startsWith('GET '))).toEqual([])
      expect(await books()).toEqual(before)
      expect(await sourceRequestCount()).toBe(0)
    } finally {
      await m.close()
      await closeServer(proxy)
    }
  })
})

// ------------------------------------------------------------------------------------------------ local helpers

/** A currently unused local TCP port (listen on 0, read it, close). */
async function freePort(): Promise<number> {
  const s = http.createServer()
  await new Promise<void>((r) => s.listen(0, () => r()))
  const port = (s.address() as AddressInfo).port
  await closeServer(s)
  return port
}

async function closeServer(s: http.Server): Promise<void> {
  const closed = new Promise<void>((r) => s.close(() => r()))
  s.closeAllConnections()
  await closed
}

/** Pass-through from `port` to this worker's backend; `onRequest` gets "METHOD /path?query" of every request. */
async function startProxy(port: number, onRequest?: (request: string) => void): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    onRequest?.(`${req.method} ${req.url ?? '/'}`)
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const headers = new Headers()
      for (const h of ['content-type', 'x-account-id', 'accept']) {
        const v = req.headers[h]
        if (typeof v === 'string') headers.set(h, v)
      }
      const body = chunks.length ? Buffer.concat(chunks) : undefined
      fetch(`${BACKEND_URL}${req.url ?? '/'}`, { method: req.method, headers, body })
        .then(async (r) => {
          const buf = Buffer.from(await r.arrayBuffer())
          res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') ?? 'application/json' })
          res.end(buf)
        })
        .catch(() => {
          res.writeHead(599)
          res.end()
        })
    })
  })
  await new Promise<void>((r) => server.listen(port, () => r()))
  return server
}
