import { existsSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Locator, Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, setBackendNow } from '../support/clock'
import { apiTransfer, expect, MINUS, test } from '../support/fixtures'
import { apiTrade, apiTransferInShares } from '../support/trade'

/**
 * FEAT-056 MCP 刷新报价与查看盈亏（docs/requirements/FEAT-056-mcp-refresh-quotes.md，Q306 A / Q307 A / Q308 A；
 * REST: docs/api/FEAT-016.md, FEAT-017.md, FEAT-052.md). Acceptance 8 (slow refresh / time-out) is covered by the unit
 * tests in mcp/test (here only the 20-second refresh, in real time); acceptance 10 is a manual check by the user.
 *
 * Same set-up as feat-053 / feat-055: each test starts the real MCP server (`node <repo>/mcp/dist/index.js`, stdio) with
 * the official SDK client, OPTIONMGR_API_URL pointed at this worker's e2e backend (18080 + slot, never 8080). Quotes come
 * from the in-memory fake Yahoo / Finnhub of the e2e profile (which defaults to CBOE: the scenario switches to Yahoo, the
 * real default), never from the internet. A browser is used only where the requirement mentions the web page.
 * Requires `cd mcp && npm install && npm run build` (mcp/dist/index.js) and the backend boot jar.
 *
 * Scenario S (fictional tickers; 2026-11-23 is a Monday; New York is UTC-5 on every date used here):
 *   account 1 "默认账户" empty; account 2 "小账户", deposit 20,000.00:
 *   P1 STO 1 QRTV 2026-12-18 50P 118.70; P2 BTO 2 QRTV 55C 301.30; P3 STO 1 IXQZ 65C 84.35; P4 STO 1 QRTV 47.5P 45.00
 *   (never in the fake chain); 100 IXQZ shares, cost 5,880.00. Refreshed once at 10:00.
 *
 * The numbers, recomputed by hand (mark = (bid + ask) / 2; market value = ±mark × contracts × 100; P&L = opening net +
 * market value; percent = P&L / |opening net|; stock P&L = price × shares − cost):
 *             10:00                          10:02
 *   P1        1.25  −125.00   −6.30          0.95   −95.00   +23.70  19.966… % → 19.97
 *   P2        1.85  +370.00  +68.70          2.05  +410.00  +108.70  36.076… % → 36.08
 *   P3        0.85   −85.00   −0.65          1.05  −105.00   −20.65  −24.481… % → −24.48
 *   options         +160.00  +61.75                +210.00  +111.75
 *   IXQZ      61.10 6110.00 +230.00          62.00 6200.00  +320.00  5.442… % → 5.44
 *   total           6270.00 +291.75                6410.00  +431.75
 */

const here = path.dirname(fileURLToPath(import.meta.url))
// E2E_MCP_ENTRY: another build, e.g. while mcp/dist is in use
const MCP_ENTRY = process.env.E2E_MCP_ENTRY ?? path.resolve(here, '../../mcp/dist/index.js')

const SMALL = '小账户'
const REFRESH = 'refresh_quotes'
const PNL = 'get_unrealized_pnl'

const DEC = '2026-12-18'
const P1 = 'QRTV 2026-12-18 50 P'
const P2 = 'QRTV 2026-12-18 55 C'
const P3 = 'IXQZ 2026-12-18 65 C'
const P4 = 'QRTV 2026-12-18 47.5 P'
const EXPIRED = 'QRTV 2026-11-20 45 P'

const T1000 = '2026-11-23T10:00:00'
const T1002 = '2026-11-23T10:02:00'
const T1003 = '2026-11-23T10:03:00'
const SATURDAY = '2026-11-28T12:00:00'

// rule 4
const REFRESHED_2 = '已刷新 2 个标的的报价'
const COOLDOWN_1002 =
  '1 分钟内已刷新过（上次 2026-11-23 10:02:00 美东），这次没有重新拉取；2026-11-23 10:03:00 美东后可再刷新'
const incomplete = (...parts: string[]): string => `已刷新，但 ${parts.length} 个标的没有完全更新：${parts.join('；')}`
const onlyPrice = (s: string): string => `${s}（期权报价没有更新，仍是上次的值；标的价已更新）`
const nothing = (s: string): string => `${s}（期权报价和标的价都没有更新，仍是上次的值）`
const onlyOptions = (s: string): string => `${s}（标的价没有更新，仍是上次的值）`

/** UTC instant of a New York local time with seconds; every date here is EST. */
const ny = (local: string): string => new Date(`${local}-05:00`).toISOString()
const epoch = (local: string): number => Date.parse(ny(local)) / 1000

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

async function startMcp(apiUrl: string): Promise<McpHandle> {
  if (!existsSync(MCP_ENTRY)) throw new Error(`MCP server not built: ${MCP_ENTRY} (run "cd mcp && npm run build")`)
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_ENTRY],
    env: { ...getDefaultEnvironment(), OPTIONMGR_API_URL: apiUrl },
    stderr: 'pipe',
  })
  let err = ''
  transport.stderr?.on('data', (c: Buffer) => {
    err += c.toString('utf8')
  })
  const client = new Client({ name: 'feat-056-e2e', version: '0.0.1' })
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

interface RefreshResult {
  message: string
  performed: boolean
  reason: string | null
  results: Json[]
  status: Json
}
interface Totals {
  marketValue: string
  unrealizedPnl: string
  includedCount: number
  noQuoteCount: number
  expiredPendingCount: number
}
interface Summary {
  option: Totals
  stock: Totals
  total: Totals
  excludedLabel: string | null
}
interface OptionRow extends Json {
  contractLabel: string
  optionQuote: Json
  underlyingQuote: Json
}
interface StockRow extends Json {
  symbol: string
  quote: Json
}
interface Pnl {
  accountId: number
  asOfDate: string
  summary: Summary
  options: OptionRow[]
  stocks: StockRow[]
  marketData: Json
}

const refresh = (client: Client): Promise<RefreshResult> => ok<RefreshResult>(client, REFRESH, {})
const pnl = (client: Client, accountId = 2): Promise<Pnl> => ok<Pnl>(client, PNL, { accountId })

function option(p: Pnl, label: string): OptionRow {
  const row = p.options.find((o) => o.contractLabel === label)
  if (!row) throw new Error(`${label} not in options: ${p.options.map((o) => o.contractLabel).join(', ')}`)
  return row
}
function stock(p: Pnl, symbol: string): StockRow {
  const row = p.stocks.find((s) => s.symbol === symbol)
  if (!row) throw new Error(`${symbol} not in stocks: ${p.stocks.map((s) => s.symbol).join(', ')}`)
  return row
}

/** "market value / unrealized P&L" of the three groups. */
function totals(p: Pnl): { option: string; stock: string; total: string } {
  const f = (t: Totals): string => `${t.marketValue} / ${t.unrealizedPnl}`
  return { option: f(p.summary.option), stock: f(p.summary.stock), total: f(p.summary.total) }
}
const TOTALS_1000 = { option: '160.00 / 61.75', stock: '6110.00 / 230.00', total: '6270.00 / 291.75' }
const TOTALS_1002 = { option: '210.00 / 111.75', stock: '6200.00 / 320.00', total: '6410.00 / 431.75' }

// Exactly the fields the requirement lists ("需要的数据和操作").
const PNL_FIELDS = ['marketValue', 'unrealizedPnl', 'unrealizedPnlPercent', 'unrealizedStatus', 'unrealizedLabel'] as const
const OPTION_FIELDS = [
  'contractLabel', 'symbol', 'expirationDate', 'strike', 'optionType', 'direction', 'contracts', 'multiplier',
  'openingNetTotal', 'expirationStatus', ...PNL_FIELDS,
] as const
const OPTION_QUOTE_FIELDS = [
  'bid', 'ask', 'mark', 'markBasis', 'source', 'quoteTimeLocal', 'manual', 'manualEnteredAtLocal', 'contractStatusLabel',
  'fetchFailed', 'staleLabel',
] as const
const UNDERLYING_FIELDS = [
  'price', 'source', 'quoteTimeLocal', 'manual', 'manualEnteredAtLocal', 'fetchFailed', 'staleLabel',
] as const
const STOCK_FIELDS = ['symbol', 'shares', 'totalCost', 'averageCost', ...PNL_FIELDS] as const
const STATUS_FIELDS = [
  'stale', 'warning', 'lastSuccessAtLocal', 'lastAttemptAtLocal', 'lastRefreshAtLocal', 'refreshAvailableAt', 'refreshAllowed',
] as const
const SUMMARY_FIELDS = ['option', 'stock', 'total', 'excludedLabel'] as const

/** The listed fields of `o`. A misspelt / missing field fails here instead of vanishing on both sides of a comparison. */
function pick(o: unknown, keys: readonly string[]): Json {
  const missing = keys.filter((k) => !(k in (o as Json)))
  if (missing.length > 0) throw new Error(`fields missing: ${missing.join(', ')} in ${JSON.stringify(o)}`)
  return Object.fromEntries(keys.map((k) => [k, (o as Json)[k]]))
}
const optionView = (o: OptionRow): Json => ({
  ...pick(o, OPTION_FIELDS),
  optionQuote: pick(o.optionQuote, OPTION_QUOTE_FIELDS),
  underlyingQuote: pick(o.underlyingQuote, UNDERLYING_FIELDS),
})
const stockView = (s: StockRow): Json => ({ ...pick(s, STOCK_FIELDS), quote: pick(s.quote, UNDERLYING_FIELDS) })

/** Rule 1: every listed field is there and is exactly what the web page's endpoints return for the account right now. */
async function expectSameAsRest(p: Pnl, account = 2): Promise<void> {
  const options = await restGet<{ asOfDate: string; positions: OptionRow[] }>('/api/option-positions', account)
  const stocks = await restGet<{ positions: StockRow[] }>('/api/stock-positions', account)
  const summary = await restGet<Summary>('/api/positions/unrealized-summary', account)
  const status = await restGet<Json>('/api/market-data/status', account)
  expect(p.accountId).toBe(account)
  expect(p.asOfDate).toBe(options.asOfDate)
  expect(pick(p.summary, SUMMARY_FIELDS)).toEqual(pick(summary, SUMMARY_FIELDS))
  expect(p.options.map(optionView)).toEqual(options.positions.map(optionView))
  expect(p.stocks.map(stockView)).toEqual(stocks.positions.map(stockView))
  expect(pick(p.marketData, STATUS_FIELDS)).toEqual(pick(status, STATUS_FIELDS))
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

// ------------------------------------------------------------------------------------------------ fake sources

type Reply =
  | { httpStatus: number; body: unknown }
  | { httpStatus: number; rawBody: string }
  | { unreachable: true }
interface Sources {
  yahoo?: Record<string, { default?: Reply; byDate?: Record<string, Reply> }>
  finnhub?: Record<string, Reply>
}

const DOWN: Reply = { unreachable: true }

/** Replaces all fake sources; whatever is not configured is unreachable. */
async function setSources(s: Sources): Promise<void> {
  await restSend('PUT', '/api/test-support/market-data/sources', {
    finnhubKeyPresent: true,
    cboe: {},
    finnhub: s.finnhub ?? {},
    yahoo: { handshake: { httpStatus: 200, rawBody: 'AbCdEfGhIjK' }, symbols: s.yahoo ?? {} },
  }, 204, null)
}

async function useYahoo(): Promise<void> {
  await restSend('PUT', '/api/test-support/market-data/settings', { optionSource: 'YAHOO', riskFreeRatePercent: null }, 200, null)
}

/** "SOURCE SYMBOL" / "SOURCE HANDSHAKE" of every request the fake sources received since the last clear. */
async function sourceRequests(): Promise<string[]> {
  const b = await restGet<{ requests: { source: string; kind: string | null; symbol: string | null }[] }>(
    '/api/test-support/market-data/requests',
  )
  return b.requests.map((q) => `${q.source} ${q.kind === 'HANDSHAKE' ? q.kind : q.symbol}`)
}

async function clearSourceRequests(): Promise<void> {
  expect((await rest('/api/test-support/market-data/requests', null, { method: 'DELETE' })).status).toBe(204)
}

type Quote = [occ: string, bid: number, ask: number, last: number]

/** Yahoo answer for one symbol: the 2026-12-18 chain, or only the stock (contracts null). price null = not in the answer. */
function yahoo(symbol: string, price: number | null, local: string, contracts: Quote[] | null): Reply {
  const expiration = Date.parse(`${DEC}T00:00:00Z`) / 1000
  const rows = (contracts ?? []).map(([occ, bid, ask, last]) => ({
    contractSymbol: occ, strike: Number(occ.slice(-8)) / 1000, bid, ask, lastPrice: last, impliedVolatility: 0.3,
    volume: 12, openInterest: 340, contractSize: 'REGULAR', currency: 'USD', expiration,
  }))
  const side = (t: 'C' | 'P'): unknown[] => rows.filter((r) => r.contractSymbol.slice(-9, -8) === t)
  return {
    httpStatus: 200,
    body: {
      optionChain: {
        error: null,
        result: [{
          underlyingSymbol: symbol,
          expirationDates: contracts === null ? [] : [expiration],
          quote: {
            symbol, regularMarketTime: epoch(local), marketState: 'REGULAR',
            ...(price === null ? {} : { regularMarketPrice: price }),
          },
          options: contracts === null ? [] : [{ expirationDate: expiration, calls: side('C'), puts: side('P') }],
        }],
      },
    },
  }
}

const P1_OCC = 'QRTV261218P00050000'
const P2_OCC = 'QRTV261218C00055000'
const P3_OCC = 'IXQZ261218C00065000'
const OTHER_OCC = 'QRTV261218P00045000' // nobody's position; P4 (47.5P) is in no chain

// last prices differ from every mid price on purpose
const qrtv1000 = (): Reply =>
  yahoo('QRTV', 52.4, T1000, [[P1_OCC, 1.2, 1.3, 1.11], [P2_OCC, 1.8, 1.9, 1.71], [OTHER_OCC, 0.3, 0.4, 0.33]])
const ixqz1000 = (): Reply => yahoo('IXQZ', 61.1, T1000, [[P3_OCC, 0.8, 0.9, 0.77]])
const qrtv1002 = (price: number | null = 53.1): Reply =>
  yahoo('QRTV', price, T1002, [[P1_OCC, 0.9, 1.0, 1.11], [P2_OCC, 2.0, 2.1, 1.71], [OTHER_OCC, 0.3, 0.4, 0.33]])
const ixqz1002 = (): Reply => yahoo('IXQZ', 62, T1002, [[P3_OCC, 1.0, 1.1, 0.77]])
const chain = (r: Reply): { byDate: Record<string, Reply> } => ({ byDate: { [DEC]: r } })
const finnhub = (c: number, local: string): Reply => ({ httpStatus: 200, body: { c, pc: 50, t: epoch(local) } })

const sources1000 = (): Promise<void> => setSources({ yahoo: { QRTV: chain(qrtv1000()), IXQZ: chain(ixqz1000()) } })
const sources1002 = (): Promise<void> => setSources({ yahoo: { QRTV: chain(qrtv1002()), IXQZ: chain(ixqz1002()) } })

// ------------------------------------------------------------------------------------------------ scenario

/** Scenario S incl. the 10:00 refresh (through REST, so that the tool under test is not part of the Given). */
async function scenarioS(): Promise<void> {
  await useYahoo()
  await setBackendNow(ny(T1000))
  const acc = await restSend<{ id: number }>('POST', '/api/accounts', { name: SMALL, brokerNote: null }, 201, null)
  expect(acc.id).toBe(2)
  setApiAccount(2)
  await apiTransfer('DEPOSIT', '20000.00', '2026-11-16T10:00')
  await apiTransferInShares('IXQZ', 100, '2026-11-17', '5880.00')
  const q = { symbol: 'QRTV', expiration: DEC }
  await apiTrade({ ...q, action: 'STO', strike: '50', type: 'PUT', netAmount: '118.70', time: '2026-11-20T10:00' })
  await apiTrade({ ...q, action: 'BTO', strike: '55', type: 'CALL', contracts: 2, netAmount: '301.30', time: '2026-11-20T10:05' })
  await apiTrade({ ...q, symbol: 'IXQZ', action: 'STO', strike: '65', type: 'CALL', netAmount: '84.35', time: '2026-11-20T10:10' })
  await apiTrade({ ...q, action: 'STO', strike: '47.5', type: 'PUT', netAmount: '45.00', time: '2026-11-20T10:15' })

  await sources1000()
  const r = await restSend<RefreshResult>('POST', '/api/market-data/refresh', undefined, 200, null)
  expect(r.performed).toBe(true)
  await clearSourceRequests()
}

/** "第 1 条之后": scenario S + the 10:02 quotes refreshed through the tool. */
async function afterAc1(client: Client): Promise<void> {
  await scenarioS()
  await sources1002()
  await setBackendNow(ny(T1002))
  expect((await refresh(client)).message).toBe(REFRESHED_2)
  expect(totals(await pnl(client))).toEqual(TOTALS_1002)
  await clearSourceRequests()
}

/** pnl-summary without the FEAT-063 snapshot fields and the FEAT-069 all-time composition (both move with quotes). */
function realizedPart(pnl: Record<string, unknown>): Record<string, unknown> {
  const { unrealized: _u, realizedPlusUnrealized: _r, allTime: _t, ...rest } = pnl
  return rest
}

/** Everything a refresh must not touch (rule 3), for both accounts. */
async function books(): Promise<unknown> {
  const of = async (a: number): Promise<unknown> => ({
    optionTrades: await restGet('/api/option-trades?page=1&size=100', a),
    stockTrades: await restGet('/api/stock-trades?page=1&size=100', a),
    cash: await restGet('/api/cash/summary', a),
    ledger: await restGet('/api/cash/ledger?page=1&size=100', a),
    closed: await restGet('/api/closed-trades?page=1&size=100', a),
    // FEAT-063: pnl-summary also carries the current unrealized snapshot (moves with quotes); books = realized part only
    realized: realizedPart(await restGet<Record<string, unknown>>('/api/pnl-summary', a)),
    dashboard: await restGet('/api/dashboard', a),
  })
  return { one: await of(1), two: await of(2) }
}

class Positions {
  constructor(readonly page: Page) {}

  /** Positions page of account 2, with positions and market-data status loaded. */
  async open(): Promise<void> {
    const status = this.page.waitForResponse((r) => r.url().includes('/api/market-data/status'))
    await this.page.goto('/positions')
    await expect(this.page.getByTestId('positions-as-of')).toBeVisible()
    await status
    if ((await this.page.getByTestId('account-current').textContent())?.trim() !== SMALL) {
      await this.page.getByTestId('account-switcher').click()
      await this.page.getByTestId('account-option-2').click()
    }
    await expect(this.page.getByTestId('account-current')).toHaveText(SMALL)
    await expect(this.row(P1)).toBeVisible()
  }

  get refresh(): Locator {
    return this.page.getByTestId('market-data-refresh')
  }

  row(contract: string): Locator {
    return this.page.locator(`[data-testid="position-row"][data-contract="${contract}"]`)
  }

  async expectRow(contract: string, mark: string, marketValue: string, unrealized: string): Promise<void> {
    const r = this.row(contract)
    await expect(r.getByTestId('position-mark')).toHaveText(mark)
    await expect(r.getByTestId('position-market-value')).toHaveText(marketValue)
    await expect(r.getByTestId('position-unrealized-pnl')).toHaveText(unrealized)
  }

  async expectTotal(marketValue: string, unrealized: string): Promise<void> {
    await expect(this.page.getByTestId('unrealized-summary-total-market-value')).toHaveText(marketValue)
    await expect(this.page.getByTestId('unrealized-summary-total-unrealized-pnl')).toHaveText(unrealized)
  }
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-056 MCP refresh_quotes / get_unrealized_pnl', () => {
  let mcp: McpHandle

  test.beforeEach(async () => {
    mcp = await startMcp(BACKEND_URL)
  })

  test.afterEach(async () => {
    setApiAccount(1)
    await mcp?.close()
  })

  test('AC1: 10:00 totals 6270.00 / 291.75; refresh_quotes at 10:02 → 已刷新 2 个标的的报价, totals 6410.00 / 431.75', async () => {
    await scenarioS()
    const before = await pnl(mcp.client)
    expect(totals(before)).toEqual(TOTALS_1000)
    await expectSameAsRest(before)

    // the quotes have moved: reading does not pull them
    await sources1002()
    await setBackendNow(ny(T1002))
    expect(totals(await pnl(mcp.client))).toEqual(TOTALS_1000)
    expect(await sourceRequests()).toEqual([])

    const r = await refresh(mcp.client)
    expect(r).toMatchObject({ message: REFRESHED_2, performed: true, reason: null })
    expect(r.results.map((x) => [x['symbol'], x['result'], x['yahooResult'], x['underlyingPriceSource']])).toEqual([
      ['IXQZ', 'SUCCESS', 'SUCCESS', 'YAHOO'],
      ['QRTV', 'SUCCESS', 'SUCCESS', 'YAHOO'],
    ])
    expect(r.status).toEqual(await restGet('/api/market-data/status'))
    expect(r.status).toMatchObject({ lastRefreshAtLocal: T1002, refreshAllowed: false, trackedSymbolCount: 2 })
    expect(await sourceRequests()).toEqual(['YAHOO HANDSHAKE', 'YAHOO IXQZ', 'YAHOO QRTV'])

    const after = await pnl(mcp.client)
    expect(totals(after)).toEqual(TOTALS_1002)
    await expectSameAsRest(after)
  })

  test('AC2: price, market value, P&L, percent of every position at 10:02; account 1 → empty lists and 0.00, not an error', async () => {
    await afterAc1(mcp.client)
    const p = await pnl(mcp.client)
    const line = (o: OptionRow): unknown[] => [
      o.optionQuote['mark'], o['marketValue'], o['unrealizedPnl'], o['unrealizedPnlPercent'], o.optionQuote['quoteTimeLocal'],
      o.optionQuote['manual'], o['unrealizedStatus'],
    ]
    expect(line(option(p, P1))).toEqual(['0.95', '-95.00', '23.70', '19.97', T1002, false, 'OK'])
    expect(line(option(p, P2))).toEqual(['2.05', '410.00', '108.70', '36.08', T1002, false, 'OK'])
    expect(line(option(p, P3))).toEqual(['1.05', '-105.00', '-20.65', '-24.48', T1002, false, 'OK'])
    const s = stock(p, 'IXQZ')
    expect([
      s.quote['price'], s['marketValue'], s['unrealizedPnl'], s['unrealizedPnlPercent'], s.quote['quoteTimeLocal'], s.quote['manual'],
    ]).toEqual(['62.00', '6200.00', '320.00', '5.44', T1002, false])

    // the other listed fields, spelled out for one short put, the stock, the counts and the status
    expect(option(p, P1)).toMatchObject({
      symbol: 'QRTV', expirationDate: DEC, strike: '50', optionType: 'PUT', direction: 'SHORT', contracts: 1, multiplier: 100,
      openingNetTotal: '118.70', expirationStatus: 'ACTIVE', unrealizedLabel: null,
      optionQuote: {
        bid: '0.90', ask: '1.00', markBasis: 'MID', source: 'YAHOO', contractStatusLabel: null, fetchFailed: false, staleLabel: null,
      },
      underlyingQuote: {
        price: '53.10', source: 'YAHOO', quoteTimeLocal: T1002, manual: false, fetchFailed: false, staleLabel: null,
      },
    })
    expect(s).toMatchObject({ shares: 100, totalCost: '5880.00', averageCost: '58.8000' })
    expect(p.summary).toMatchObject({
      option: { includedCount: 3, noQuoteCount: 1, expiredPendingCount: 0 },
      stock: { includedCount: 1, noQuoteCount: 0, expiredPendingCount: 0 },
      total: { includedCount: 4, noQuoteCount: 1, expiredPendingCount: 0 },
      excludedLabel: '1 个持仓无报价，未计入',
    })
    expect(p.marketData).toMatchObject({
      stale: false, warning: null, lastSuccessAtLocal: T1002, lastAttemptAtLocal: T1002, lastRefreshAtLocal: T1002,
      refreshAvailableAt: '2026-11-23T15:03:00Z', refreshAllowed: false,
    })
    expect(p.options).toHaveLength(4)
    expect(p.stocks).toHaveLength(1)
    await expectSameAsRest(p)
    // Q308: no lots, Greeks or realized P&L
    expect(JSON.stringify(p)).not.toMatch(/"(lots|greeks|realizedPnl)"/)

    const zero = { marketValue: '0.00', unrealizedPnl: '0.00', includedCount: 0, noQuoteCount: 0, expiredPendingCount: 0 }
    const one = await pnl(mcp.client, 1)
    expect([one.accountId, one.asOfDate, one.options, one.stocks]).toEqual([1, '2026-11-23', [], []])
    expect(pick(one.summary, SUMMARY_FIELDS)).toEqual({ option: zero, stock: zero, total: zero, excludedLabel: null })
  })

  test('AC3: no quote / expired and unprocessed → null (not 0), not in the totals, excludedLabel names both', async () => {
    await afterAc1(mcp.client)
    await apiTrade({
      action: 'STO', symbol: 'QRTV', expiration: '2026-11-20', strike: '45', type: 'PUT', netAmount: '60.00', time: '2026-11-17T09:40',
    })

    const p = await pnl(mcp.client)
    const none = { marketValue: null, unrealizedPnl: null, unrealizedPnlPercent: null }
    expect(option(p, P4)).toMatchObject({
      ...none, unrealizedStatus: 'NO_QUOTE', unrealizedLabel: '无报价', optionQuote: { mark: null },
    })
    expect(option(p, EXPIRED)).toMatchObject({
      ...none, unrealizedStatus: 'EXPIRED_PENDING', unrealizedLabel: '已到期，待处理', expirationStatus: 'EXPIRED', openingNetTotal: '60.00',
    })
    expect(totals(p)).toEqual(TOTALS_1002)
    expect(p.summary.total).toMatchObject({ includedCount: 4, noQuoteCount: 1, expiredPendingCount: 1 })
    expect(p.summary.excludedLabel).toBe('1 个持仓无报价、1 个持仓已到期待处理，未计入')
    await expectSameAsRest(p)

    // an expired position stays out even when it has a price
    await restSend('PUT', '/api/market-data/overrides/options', {
      symbol: 'QRTV', expirationDate: '2026-11-20', strike: '45', optionType: 'PUT', mark: '0.05',
    }, 200)
    const priced = await pnl(mcp.client)
    expect(option(priced, EXPIRED)).toMatchObject({ ...none, unrealizedStatus: 'EXPIRED_PENDING', optionQuote: { mark: '0.05' } })
    expect(totals(priced)).toEqual(TOTALS_1002)
  })

  test('AC4: again at 10:02:30 → COOLDOWN with both times, no source request, P&L still readable; 10:03:00 → performed', async () => {
    await afterAc1(mcp.client)
    await setBackendNow(ny('2026-11-23T10:02:30'))
    const cool = await refresh(mcp.client)
    expect(cool).toMatchObject({ message: COOLDOWN_1002, performed: false, reason: 'COOLDOWN', results: [] })
    expect(cool.status).toEqual(await restGet('/api/market-data/status'))
    expect(await sourceRequests()).toEqual([])
    const p = await pnl(mcp.client)
    expect(totals(p)).toEqual(TOTALS_1002)
    expect(p.marketData).toMatchObject({ lastRefreshAtLocal: T1002, refreshAllowed: false })

    // the last second of the cooldown, then its end: a refused refresh does not extend it
    await setBackendNow(ny('2026-11-23T10:02:59'))
    expect(await refresh(mcp.client)).toMatchObject({ message: COOLDOWN_1002, performed: false })
    await setBackendNow(ny(T1003))
    expect(await refresh(mcp.client)).toMatchObject({ message: REFRESHED_2, performed: true, reason: null })
    expect(await sourceRequests()).toEqual(['YAHOO IXQZ', 'YAHOO QRTV']) // the 10:02 session is reused
  })

  test('AC5: QRTV Yahoo down, Finnhub 52.90 → message names QRTV, old option quotes kept; 10:12 everything down → both named', async () => {
    await afterAc1(mcp.client)
    await setSources({
      yahoo: { QRTV: { default: DOWN }, IXQZ: chain(ixqz1002()) },
      finnhub: { QRTV: finnhub(52.9, '2026-11-23T10:09:30') },
    })
    await setBackendNow(ny('2026-11-23T10:10:00'))
    const partial = await refresh(mcp.client)
    expect(partial.message).toBe('已刷新，但 1 个标的没有完全更新：QRTV（期权报价没有更新，仍是上次的值；标的价已更新）')
    expect(partial.message).toBe(incomplete(onlyPrice('QRTV')))
    expect(partial).toMatchObject({ performed: true, reason: null })
    expect(partial.results.map((x) => [x['symbol'], x['result']])).toEqual([['IXQZ', 'SUCCESS'], ['QRTV', 'FALLBACK']])

    const p = await pnl(mcp.client)
    expect(option(p, P1)).toMatchObject({
      unrealizedPnl: '23.70',
      optionQuote: { mark: '0.95', quoteTimeLocal: T1002, fetchFailed: true, staleLabel: '行情未更新（上次：11-23 10:02）' },
      underlyingQuote: { price: '52.90', source: 'FINNHUB', fetchFailed: false, staleLabel: null },
    })
    expect(option(p, P3).optionQuote).toMatchObject({ fetchFailed: false, staleLabel: null })
    expect(totals(p)).toEqual(TOTALS_1002)
    await expectSameAsRest(p)

    await setSources({
      yahoo: { QRTV: { default: DOWN }, IXQZ: { default: DOWN } },
      finnhub: { QRTV: DOWN, IXQZ: DOWN },
    })
    await setBackendNow(ny('2026-11-23T10:12:00'))
    const failed = await refresh(mcp.client)
    expect(failed).toMatchObject({ message: incomplete(nothing('IXQZ'), nothing('QRTV')), performed: true, reason: null })
    expect(failed.results.map((x) => [x['symbol'], x['result']])).toEqual([['IXQZ', 'FAILED'], ['QRTV', 'FAILED']])
    const q = await pnl(mcp.client)
    expect(totals(q)).toEqual(TOTALS_1002)
    const stale1010 = '行情未更新（上次：11-23 10:10）'
    expect(option(q, P1).underlyingQuote).toMatchObject({ price: '52.90', staleLabel: stale1010 })
    expect(stock(q, 'IXQZ')).toMatchObject({ unrealizedPnl: '320.00', quote: { price: '62.00', staleLabel: stale1010 } })
    await expectSameAsRest(q)
  })

  test('AC6: Saturday, all bid / ask 0 → performed, 已刷新 2 个标的的报价, last valid quotes and their time kept', async () => {
    await afterAc1(mcp.client)
    await setSources({
      yahoo: {
        QRTV: chain(yahoo('QRTV', 53.1, T1002, [[P1_OCC, 0, 0, 1.11], [P2_OCC, 0, 0, 0]])),
        IXQZ: chain(yahoo('IXQZ', 62, T1002, [[P3_OCC, 0, 0, 0.77]])),
      },
    })
    await setBackendNow(ny(SATURDAY))
    expect(await refresh(mcp.client)).toMatchObject({ message: REFRESHED_2, performed: true, reason: null })
    const p = await pnl(mcp.client)
    expect(p.asOfDate).toBe('2026-11-28')
    expect(option(p, P1)).toMatchObject({
      unrealizedPnl: '23.70',
      optionQuote: { mark: '0.95', bid: '0.90', ask: '1.00', quoteTimeLocal: T1002, fetchFailed: false, staleLabel: null },
    })
    expect(option(p, P2).optionQuote).toMatchObject({ mark: '2.05', quoteTimeLocal: T1002 })
    expect(totals(p)).toEqual(TOTALS_1002)
    await expectSameAsRest(p)
  })

  test('rule 4: Saturday, every source down → warning is null, the message still names both symbols', async () => {
    await afterAc1(mcp.client)
    await setSources({})
    await setBackendNow(ny(SATURDAY))
    const r = await refresh(mcp.client)
    expect(r.status).toMatchObject({ stale: false, warning: null })
    expect(r).toMatchObject({ message: incomplete(nothing('IXQZ'), nothing('QRTV')), performed: true })
    const p = await pnl(mcp.client)
    expect(p.marketData).toMatchObject({ warning: null, lastSuccessAtLocal: T1002, lastAttemptAtLocal: SATURDAY })
    expect(option(p, P1).optionQuote['staleLabel']).toBe('行情未更新（上次：11-23 10:02）')
    expect(totals(p)).toEqual(TOTALS_1002)
  })

  test('AC7: mark set to 1.40 on the page → 1.40 / manual / −21.30; refresh replaces it and touches nothing else; the page agrees', async ({ page }) => {
    await scenarioS()
    // a closed round trip (+35.00), so that "realized P&L unchanged" is not just 0.00 = 0.00
    const put40 = { symbol: 'QRTV', strike: '40' }
    await apiTrade({ ...put40, action: 'STO', expiration: DEC, type: 'PUT', netAmount: '60.00', time: '2026-11-18T10:00' })
    await restSend('POST', '/api/option-trades/closes', {
      ...put40, expirationDate: DEC, optionType: 'PUT', action: 'BTC', contracts: 1, netAmount: '25.00', tradedAtLocal: '2026-11-19T10:00',
    }, 201)
    expect(await restGet('/api/pnl-summary')).toMatchObject({ closedCount: 1, realizedPnlTotal: '35.00' })

    await fixNow(page, ny('2026-11-23T10:01:00'))
    const ui = new Positions(page)
    await ui.open()
    await ui.expectRow(P1, '1.25', `${MINUS}125.00`, `${MINUS}6.30`)
    await ui.row(P1).getByTestId('position-mark-set').click()
    const modal = page.getByTestId('manual-quote-modal')
    await modal.getByTestId('manual-quote-price').fill('1.40')
    await modal.getByTestId('manual-quote-submit').click()
    await expect(modal.getByRole('dialog')).toHaveCount(0)
    await ui.expectRow(P1, '1.40', `${MINUS}140.00`, `${MINUS}21.30`)

    const manual = await pnl(mcp.client)
    expect(option(manual, P1)).toMatchObject({
      marketValue: '-140.00', unrealizedPnl: '-21.30',
      optionQuote: { mark: '1.40', manual: true, manualEnteredAtLocal: '2026-11-23T10:01:00' },
    })
    await expectSameAsRest(manual)

    await sources1002()
    await fixNow(page, ny(T1002))
    const before = await books()
    expect((await refresh(mcp.client)).message).toBe(REFRESHED_2)
    expect(await books()).toEqual(before)

    const p = await pnl(mcp.client)
    expect(option(p, P1)).toMatchObject({
      marketValue: '-95.00', unrealizedPnl: '23.70', optionQuote: { mark: '0.95', manual: false, manualEnteredAtLocal: null },
    })
    expect(totals(p)).toEqual(TOTALS_1002)

    await ui.open()
    await ui.expectRow(P1, '0.95', `${MINUS}95.00`, '+23.70')
    await expect(ui.row(P1).getByTestId('position-mark-manual')).toHaveCount(0)
    await ui.expectTotal('+6,410.00', '+431.75')
  })

  test('edge: the cooldown is shared with the page button, both ways', async ({ page }) => {
    await scenarioS()
    await sources1002()
    await fixNow(page, ny(T1002))
    const ui = new Positions(page)
    await ui.open()
    await expect(ui.refresh).toBeEnabled()
    await ui.refresh.click()
    await ui.expectRow(P1, '0.95', `${MINUS}95.00`, '+23.70')
    await clearSourceRequests()

    await setBackendNow(ny('2026-11-23T10:02:30'))
    expect(await refresh(mcp.client)).toMatchObject({ message: COOLDOWN_1002, performed: false, reason: 'COOLDOWN' })
    expect(await sourceRequests()).toEqual([])
    expect(totals(await pnl(mcp.client))).toEqual(TOTALS_1002)

    await fixNow(page, ny('2026-11-23T10:05:00'))
    await ui.open()
    await expect(ui.refresh).toBeEnabled()
    expect((await refresh(mcp.client)).performed).toBe(true)
    await ui.open()
    await expect(ui.refresh).toBeDisabled()
  })

  test('rule 4: nothing to track → 没有需要刷新的标的; chain without an underlying price → 标的价没有更新; with a Finnhub price → fully updated', async () => {
    await useYahoo()
    await setBackendNow(ny('2026-11-23T09:50:00'))
    expect(await refresh(mcp.client)).toMatchObject({ message: '没有需要刷新的标的', performed: true, reason: null, results: [] })

    await scenarioS()
    await setSources({ yahoo: { QRTV: chain(qrtv1002(null)), IXQZ: chain(ixqz1002()) } })
    await setBackendNow(ny(T1002))
    const noPrice = await refresh(mcp.client)
    expect(noPrice.results[1]).toMatchObject({ symbol: 'QRTV', result: 'SUCCESS', underlyingPriceSource: null })
    expect(noPrice).toMatchObject({ message: incomplete(onlyOptions('QRTV')), performed: true })
    expect(option(await pnl(mcp.client), P1)).toMatchObject({
      optionQuote: { mark: '0.95', staleLabel: null },
      underlyingQuote: { price: '52.40', staleLabel: '行情未更新（上次：11-23 10:00）' },
    })

    await setSources({
      yahoo: { QRTV: chain(qrtv1002(null)), IXQZ: chain(ixqz1002()) },
      finnhub: { QRTV: finnhub(53.05, '2026-11-23T10:02:50') },
    })
    await setBackendNow(ny(T1003))
    const fromFinnhub = await refresh(mcp.client)
    expect(fromFinnhub.results[1]).toMatchObject({ symbol: 'QRTV', result: 'SUCCESS', underlyingPriceSource: 'FINNHUB' })
    expect(fromFinnhub.message).toBe(REFRESHED_2)
  })

  test('rule 2: one refresh covers the symbols of every account; each account reads its own numbers', async () => {
    await scenarioS()
    setApiAccount(1)
    await apiTransferInShares('QRTW', 10, '2026-11-18', '80.00')
    expect(stock(await pnl(mcp.client, 1), 'QRTW')).toMatchObject({
      marketValue: null, unrealizedPnl: null, unrealizedStatus: 'NO_QUOTE', quote: { price: null },
    })

    await setSources({
      yahoo: { QRTV: chain(qrtv1002()), IXQZ: chain(ixqz1002()), QRTW: { default: yahoo('QRTW', 8.25, T1002, null) } },
    })
    await setBackendNow(ny(T1002))
    expect((await refresh(mcp.client)).message).toBe('已刷新 3 个标的的报价')
    const one = await pnl(mcp.client, 1)
    expect(stock(one, 'QRTW')).toMatchObject({
      shares: 10, totalCost: '80.00', marketValue: '82.50', unrealizedPnl: '2.50', unrealizedPnlPercent: '3.13', unrealizedStatus: 'OK',
    })
    expect(totals(one)).toEqual({ option: '0.00 / 0.00', stock: '82.50 / 2.50', total: '82.50 / 2.50' })
    await expectSameAsRest(one, 1)
    expect(totals(await pnl(mcp.client, 2))).toEqual(TOTALS_1002) // accounts stay separate
  })

  test('AC9: the 2 quote tools (of 26 since FEAT-072); refresh_quotes has no parameters, get_unrealized_pnl only accountId; descriptions carry every point of rule 6', async () => {
    const { tools } = await mcp.client.listTools()
    // the parameters of the original 8 are checked in feat-053-mcp.spec.ts and feat-055-mcp-stock.spec.ts
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'list_accounts', 'list_option_positions', 'record_option_open', 'record_option_close',
        'list_stock_positions', 'record_stock_buy', 'record_stock_sell', 'record_stock_transfer_in', REFRESH, PNL, 'get_period_pnl',
        'record_option_assignment', 'record_option_exercise', 'record_option_expiration',
        // FEAT-060 / FEAT-062 split tools
        'preview_stock_split', 'record_stock_split', 'record_fractional_cash', 'set_adjusted_option_cash', 'record_cash_income',
        'get_expiration_alerts', 'list_roll_chains', 'get_account_performance', // FEAT-071
        'list_trades', 'list_closed_trades', 'get_cash_ledger', 'get_pnl_by_symbol', // FEAT-072
      ].sort(),
    )
    const tool = (name: string): (typeof tools)[number] => tools.find((t) => t.name === name)!
    expect(Object.keys(tool(REFRESH).inputSchema.properties ?? {})).toEqual([])
    expect(tool(REFRESH).inputSchema.required ?? []).toEqual([])
    const props = (tool(PNL).inputSchema.properties ?? {}) as Record<string, { type?: string }>
    expect(Object.entries(props).map(([k, v]) => [k, v.type])).toEqual([['accountId', 'integer']])
    expect(tool(PNL).inputSchema.required).toEqual(['accountId'])

    // key facts, not sentences: [what, pattern]
    const points: Record<string, [string, RegExp][]> = {
      [REFRESH]: [
        ['all accounts', /(全部|所有)账户/],
        ['only quotes', /只(会)?(更新|刷新|改|动)[^。；]{0,6}报价/],
        ['not trades', /不(会)?(改|动|影响)[^。；]{0,12}交易/],
        ['not cash', /不(会)?(改|动|影响)[^。；]{0,16}现金/],
        ['not realized P&L', /不(会)?(改|动|影响)[^。；]{0,24}已实现盈亏/],
        ['replaces manual prices', /(替换|覆盖)[^。；]{0,12}手动|手动[^。；]{0,16}(替换|覆盖)/],
        ['may take tens of seconds', /几十秒/],
        ['once a minute', /(1 ?分钟|一分钟|60 ?秒)[^。；]{0,12}[一1] ?次/],
        ['cooldown', /冷却/],
        ['do not retry in a loop', /(不要|不能|别|勿)[^。；]{0,8}重试/],
        ['read the P&L with get_unrealized_pnl', /get_unrealized_pnl/],
      ],
      [PNL]: [
        ['account id from list_accounts', /list_accounts/],
        ['refresh_quotes first for the latest price', /refresh_quotes/],
        ['quotes are delayed', /延迟/],
        ['outside trading hours: the most recent price', /非交易时段[^。；]{0,10}最近/],
        ['tell the quote time', /报价时间/],
        ['mention manual prices', /手动价/],
        ['mention the 行情未更新 mark', /行情未更新/],
        ['short option market value is negative', /空头[^。；]{0,10}市值[^。；]{0,6}负/],
        ['closing fees not included', /不(含|包含|包括|计入?)[^。；]{0,8}平仓手续费/],
        ['null = cannot be computed', /null[^。；]{0,10}(无法|不能)计算/],
        ['null: no quote', /无报价|没有报价/],
        ['null: expired, unprocessed', /到期[^。；]{0,3}待处理/],
        ['null is not 0', /不是 ?0/],
        ['totals leave them out', /合计[^。；]{0,4}不(含|包含|包括|计入)/],
        ['tell the user excludedLabel', /excludedLabel/],
      ],
      list_option_positions: [['points to get_unrealized_pnl', /get_unrealized_pnl/]],
      list_stock_positions: [['points to get_unrealized_pnl', /get_unrealized_pnl/]],
    }
    for (const [name, list] of Object.entries(points)) {
      const d = tool(name).description ?? ''
      for (const [what, pattern] of list) expect.soft(d, `${name}: ${what}`).toMatch(pattern)
    }
  })

  test('AC9: unknown account 999 → 404 ACCOUNT_NOT_FOUND as the backend says it; a bad accountId is refused by the parameters', async () => {
    await scenarioS()
    const text = await toolError(mcp.client, PNL, { accountId: 999 })
    expect(JSON.parse(text)).toMatchObject({ httpStatus: 404, code: 'ACCOUNT_NOT_FOUND', message: 'Account 999 not found' })

    const requests: string[] = []
    const port = await freePort()
    const proxy = await startProxy(port, { onRequest: (r) => requests.push(r) })
    const m = await startMcp(`http://localhost:${port}`)
    try {
      for (const bad of [{}, { accountId: 'ALL' }, { accountId: '2' }, { accountId: 1.5 }]) {
        const r = await call(m.client, PNL, bad)
        expect(r.failed, `${JSON.stringify(bad)}: ${r.text}`).toBe(true)
      }
      // a symbol / account on refresh_quotes must not look like a partial refresh
      const unknown: [string, Json, string][] = [
        [REFRESH, { accountId: 2 }, 'accountId'], [REFRESH, { symbol: 'QRTV' }, 'symbol'], [PNL, { accountId: 2, symbol: 'QRTV' }, 'symbol'],
      ]
      for (const [name, args, param] of unknown) {
        const r = await call(m.client, name, args)
        expect(r.failed, `${name} with ${param}: ${r.text}`).toBe(true)
        expect(r.text, name).toContain(`本工具没有这些参数：${param}`)
      }
      expect(requests).toEqual([])
    } finally {
      await m.close()
      await closeServer(proxy)
    }
  })

  test('AC9: backend not running → Q286 message with the address, no stack, for both tools; works once it is up, no MCP restart', async () => {
    await scenarioS()
    await sources1002()
    await setBackendNow(ny(T1002))
    const port = await freePort()
    const url = `http://localhost:${port}`
    const down = await startMcp(url)
    let proxy: http.Server | undefined
    try {
      const calls: [string, Json][] = [[REFRESH, {}], [PNL, { accountId: 2 }]]
      for (const [name, args] of calls) {
        expect(await toolError(down.client, name, args), name).toContain(
          `Option Manager 后端没有运行（${url} 连不上），请先运行 start.cmd`,
        )
      }
      expect(await sourceRequests()).toEqual([])

      // backend becomes reachable at that address (a local pass-through to the e2e backend); same MCP process
      proxy = await startProxy(port)
      expect((await refresh(down.client)).message).toBe(REFRESHED_2)
      expect(totals(await pnl(down.client))).toEqual(TOTALS_1002)
    } finally {
      await down.close()
      if (proxy) await closeServer(proxy)
    }
  })

  test('rules 2 / 5: refresh_quotes sends exactly one POST, also in the cooldown and after errors; get_unrealized_pnl only GETs', async () => {
    await scenarioS()
    await sources1002()
    await setBackendNow(ny(T1002))
    const POST = 'POST /api/market-data/refresh'
    const requests: string[] = []
    const writes = (): string[] => requests.filter((r) => !r.startsWith('GET '))
    let drop = false
    let canned: Canned | undefined
    const port = await freePort()
    const url = `http://localhost:${port}`
    const proxy = await startProxy(port, {
      onRequest: (r) => requests.push(r),
      drop: () => drop,
      reply: (r) => (r === POST ? canned : undefined),
    })
    const m = await startMcp(url)
    try {
      // the connection breaks during the refresh: the Q286 message, not repeated, stored quotes kept
      drop = true
      expect(await toolError(m.client, REFRESH, {})).toContain(`Option Manager 后端没有运行（${url} 连不上），请先运行 start.cmd`)
      expect(writes()).toEqual([POST])
      drop = false
      expect(totals(await pnl(m.client))).toEqual(TOTALS_1000)

      // a backend error is passed through; an answer that is not a refresh result is an error, not "已刷新"
      const internal = {
        code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: '/api/market-data/refresh', details: [],
      }
      const answers: [Canned, string][] = [
        [{ status: 500, type: 'application/json', body: JSON.stringify(internal) }, 'INTERNAL_ERROR'],
        [{ status: 200, type: 'application/json', body: '{"unexpected": true}' }, '意外的响应'],
        [{ status: 200, type: 'text/html', body: '<html>another app</html>' }, '意外的响应'],
      ]
      for (const [answer, expected] of answers) {
        canned = answer
        requests.length = 0
        const text = await toolError(m.client, REFRESH, {})
        expect(text).toContain(expected)
        expect(text).not.toContain('已刷新')
        expect(writes()).toEqual([POST])
      }
      canned = undefined
      expect(await sourceRequests()).toEqual([])

      requests.length = 0
      expect((await refresh(m.client)).performed).toBe(true)
      expect(writes()).toEqual([POST])
      requests.length = 0
      expect((await refresh(m.client)).reason).toBe('COOLDOWN')
      expect(writes()).toEqual([POST])

      requests.length = 0
      expect(totals(await pnl(m.client))).toEqual(TOTALS_1002)
      expect(requests.length).toBeGreaterThan(0)
      expect(writes()).toEqual([])
    } finally {
      await m.close()
      await closeServer(proxy)
    }
  })

  test('AC8 in real time: the backend answers after 20 seconds → normal result, one POST, a progress notification every 10 seconds', async () => {
    await scenarioS()
    await sources1002()
    await setBackendNow(ny(T1002))
    const requests: string[] = []
    const port = await freePort()
    const proxy = await startProxy(port, { onRequest: (r) => requests.push(r), delayMs: 20_500 })
    const m = await startMcp(`http://localhost:${port}`)
    try {
      const progress: number[] = []
      const started = Date.now()
      const r = (await m.client.callTool({ name: REFRESH, arguments: {} }, undefined, {
        timeout: 15_000, // shorter than the refresh: only the progress notifications keep the client waiting
        resetTimeoutOnProgress: true,
        onprogress: (p) => progress.push(p.progress),
      })) as { content: { text: string }[]; isError?: boolean }
      expect(Date.now() - started).toBeGreaterThan(20_000)
      expect(r.isError ?? false, r.content[0]?.text).toBe(false)
      expect(JSON.parse(r.content[0]!.text)).toMatchObject({ message: REFRESHED_2, performed: true })
      expect(progress).toEqual([10, 20])
      expect(requests).toEqual(['POST /api/market-data/refresh'])
    } finally {
      await m.close()
      await closeServer(proxy)
    }
  })

  test('any backend request failing → get_unrealized_pnl fails as a whole, no partial data', async () => {
    await scenarioS()
    let broken = ''
    const hit = new Set<string>()
    const port = await freePort()
    const proxy = await startProxy(port, {
      reply: (r) => {
        if (broken === '' || !r.startsWith(`GET ${broken}`)) return undefined
        hit.add(broken)
        const body = { code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: broken, details: [] }
        return { status: 500, type: 'application/json', body: JSON.stringify(body) }
      },
    })
    const m = await startMcp(`http://localhost:${port}`)
    try {
      const paths = ['/api/option-positions', '/api/stock-positions', '/api/positions/unrealized-summary', '/api/market-data/status']
      for (const p of paths) {
        broken = p
        const text = await toolError(m.client, PNL, { accountId: 2 })
        expect(text, p).toContain('INTERNAL_ERROR')
        expect(text, p).not.toMatch(/marketValue|contractLabel|291\.75/)
      }
      expect([...hit]).toEqual(paths)
      broken = ''
      expect(totals(await pnl(m.client))).toEqual(TOTALS_1000)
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

interface Canned {
  status: number
  type: string
  body: string
}

/**
 * Pass-through from `port` to this worker's backend. `onRequest` gets "METHOD /path?query" of every request; `drop`
 * cuts the connection instead of forwarding (the client sees a network error); `reply` answers instead of the backend.
 */
async function startProxy(
  port: number,
  opts: {
    onRequest?: (request: string) => void
    drop?: (request: string) => boolean
    reply?: (request: string) => Canned | undefined
    /** wait this long before forwarding */
    delayMs?: number
  } = {},
): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const line = `${req.method} ${req.url ?? '/'}`
    opts.onRequest?.(line)
    if (opts.drop?.(line)) {
      req.socket.destroy()
      return
    }
    const canned = opts.reply?.(line)
    if (canned) {
      res.writeHead(canned.status, { 'Content-Type': canned.type })
      res.end(canned.body)
      return
    }
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', async () => {
      if (opts.delayMs !== undefined) await new Promise((r) => setTimeout(r, opts.delayMs))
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
