import { existsSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { BACKEND_PORT, BACKEND_URL } from '../support/backend'
import { setBackendNow } from '../support/clock'
import { expect, test } from '../support/fixtures'

/**
 * FEAT-053 本机 MCP server（docs/requirements/FEAT-053-mcp-trade-entry.md，Q285–Q295）。
 *
 * No browser: each test starts the real MCP server (`node <repo>/mcp/dist/index.js`, stdio) with the official SDK
 * client, OPTIONMGR_API_URL pointed at this worker's e2e backend (18080 + slot, never 8080), calls the tools and
 * cross-checks through the backend REST API that the data really was written (that is what the web pages show).
 * The worker stack / reset-before-each-test come from support/fixtures.ts like every other spec.
 * Requires `cd mcp && npm install && npm run build` (mcp/dist/index.js) and the backend boot jar.
 *
 * Fixed backend clock: 2026-11-27 15:00 New York (after every trade time used below). Fictional tickers IXQZ / IXQY.
 *
 *   Scenario M: account 1 "默认账户" (no deposit); account 2 "小账户" created via REST, deposit 30,000.00
 *   (2026-11-02 10:00).
 *
 * Tool parameters (requirement "需要的数据和操作", aligned with mcp/README.md and mcp/src/server.ts):
 *   list_accounts {}                                    → [{id, name}] (or {accounts: [...]})
 *   list_option_positions {accountId, symbol?}           → [position] (or {positions: [...]}), position.lots[]
 *   record_option_open {accountId, symbol, expirationDate, strike, optionType, action, contracts, netAmount,
 *                       tradedAtLocal, multiplier?, note?, allowDuplicate?}
 *   record_option_close {accountId, symbol, expirationDate, strike, optionType, action, netAmount, tradedAtLocal,
 *                        contracts?, lotTradeIds?, note?, allowDuplicate?}
 * Success = CallToolResult with the backend JSON as text (structuredContent also accepted); failure = isError: true
 * whose text carries HTTP status, code, message and details (rule 4). Final implementation: backend 4xx/5xx →
 * JSON {httpStatus, ...backend error body}; duplicate → JSON {code: "DUPLICATE_SUSPECTED", existingTradeIds, ...};
 * unreachable / non-JSON / invalid URL → plain text; schema errors → MCP -32602 text.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
// E2E_MCP_ENTRY: another build, e.g. while mcp/dist is in use
const MCP_ENTRY = process.env.E2E_MCP_ENTRY ?? path.resolve(here, '../../mcp/dist/index.js')

const NOW_UTC = '2026-11-27T20:00:00Z' // 15:00 New York (EST)
const SMALL = '小账户'
const DEFAULT = '默认账户'
const EXP = '2026-12-18'
const P50 = { symbol: 'IXQZ', expirationDate: EXP, strike: '50', optionType: 'PUT' } as const
const LABEL = 'IXQZ 2026-12-18 50 P'

// ------------------------------------------------------------------------------------------------ MCP client

interface ToolOutcome {
  /** true = the tool reported failure (isError result) or the call itself was rejected (thrown, e.g. schema). */
  failed: boolean
  /** true only when callTool threw instead of returning a result. */
  thrown: boolean
  /** All text content joined (or the thrown error message). */
  text: string
  /** Parsed JSON of the text content, else structuredContent, else undefined. */
  data: unknown
}

interface McpHandle {
  client: Client
  stderr: () => string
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
  const client = new Client({ name: 'feat-053-e2e', version: '0.0.1' })
  try {
    await client.connect(transport)
  } catch (e) {
    await new Promise((r) => setTimeout(r, 300)) // let stderr drain
    throw new Error(`MCP server did not start: ${e instanceof Error ? e.message : String(e)}\nstderr: ${err}`)
  }
  return {
    client,
    stderr: () => err,
    close: async () => {
      await client.close().catch(() => undefined)
    },
  }
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> {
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
async function ok<T>(client: Client, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await call(client, name, args)
  expect(r.failed, `${name} should succeed, got: ${r.text}`).toBe(false)
  expect(r.data, `${name} should return JSON, got: ${r.text}`).toBeDefined()
  return r.data as T
}

/** Backend error passed through as an MCP error result (not a thrown protocol error), rule 4. */
async function backendError(client: Client, name: string, args: Record<string, unknown>): Promise<string> {
  const r = await call(client, name, args)
  expect(r.failed, `${name} should fail, got: ${r.text}`).toBe(true)
  expect(r.thrown, `${name} should return an MCP error result, not throw: ${r.text}`).toBe(false)
  return r.text
}

/** JSON object carried by a failure text (backend error pass-through / duplicate). */
function errorJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new Error(`failure text is not JSON: ${text}`)
  }
}

/** Tools return a JSON array, or an object wrapping it (structuredContent must be an object). */
function unwrapArray<T>(data: unknown, key: string): T[] {
  if (Array.isArray(data)) return data as T[]
  const inner = (data as Record<string, unknown> | undefined)?.[key]
  if (Array.isArray(inner)) return inner as T[]
  throw new Error(`expected an array (or {${key}: [...]}), got ${JSON.stringify(data)}`)
}

interface Lot {
  tradeId: number
  action: string
  tradedAtLocal: string
  remainingContracts: number
  remainingNetAmount: string
  remainingFrozen: string
  closeDefault: boolean
}
interface Position {
  symbol: string
  expirationDate: string
  strike: string
  optionType: string
  contractLabel: string
  multiplier: number
  direction?: string
  contracts: number
  closeAction: string
  lots: Lot[]
}
interface TradeOut {
  id: number
  accountName: string
  contractLabel: string
  contracts: number
  cashChange: string
  frozenChange: string
  tradedAtLocal: string
  realizedPnl?: string
  coveredLots?: { tradeId: number }[]
}

/** Short contracts of a position, whether expressed as direction + contracts or as a signed count. */
function shortContracts(p: Position): number {
  if (p.direction === 'SHORT') return p.contracts
  if (p.direction === undefined && p.contracts < 0) return -p.contracts
  throw new Error(`not a short position: ${JSON.stringify(p)}`)
}

function lotView(l: Lot): Pick<Lot, 'tradeId' | 'action' | 'tradedAtLocal' | 'remainingContracts' | 'remainingNetAmount' | 'remainingFrozen' | 'closeDefault'> {
  return {
    tradeId: l.tradeId,
    action: l.action,
    tradedAtLocal: l.tradedAtLocal,
    remainingContracts: l.remainingContracts,
    remainingNetAmount: l.remainingNetAmount,
    remainingFrozen: l.remainingFrozen,
    closeDefault: l.closeDefault,
  }
}

// ------------------------------------------------------------------------------------------------ REST (cross-check)

async function rest<T>(p: string, account: number | null, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const headers = new Headers(init.headers)
  if (account !== null) headers.set('X-Account-Id', String(account))
  if (init.body !== undefined) headers.set('Content-Type', 'application/json')
  const r = await fetch(`${BACKEND_URL}${p}`, { ...init, headers })
  const text = await r.text()
  return { status: r.status, body: (text ? JSON.parse(text) : undefined) as T }
}

async function scenarioM(): Promise<void> {
  await setBackendNow(NOW_UTC)
  const acc = await rest<{ id: number }>('/api/accounts', null, {
    method: 'POST',
    body: JSON.stringify({ name: SMALL, brokerNote: null }),
  })
  expect(acc.status).toBe(201)
  expect(acc.body.id).toBe(2)
  const dep = await rest('/api/cash/transfers', 2, {
    method: 'POST',
    body: JSON.stringify({ type: 'DEPOSIT', amount: '30000.00', occurredAtLocal: '2026-11-02T10:00', remark: null }),
  })
  expect(dep.status).toBe(201)
}

async function tradeCount(account: number): Promise<number> {
  const r = await rest<{ totalItems: number }>('/api/option-trades?page=1&size=100', account)
  expect(r.status).toBe(200)
  return r.body.totalItems
}

async function cashSummary(account: number): Promise<{ totalCash: string; frozenCash: string; availableCash: string }> {
  const r = await rest<{ totalCash: string; frozenCash: string; availableCash: string }>('/api/cash/summary', account)
  expect(r.status).toBe(200)
  return { totalCash: r.body.totalCash, frozenCash: r.body.frozenCash, availableCash: r.body.availableCash }
}

async function restPositions(account: number): Promise<Position[]> {
  const r = await rest<{ positions: Position[] }>('/api/option-positions', account)
  expect(r.status).toBe(200)
  return r.body.positions
}

async function restTrade(account: number, id: number): Promise<unknown> {
  const r = await rest<unknown>(`/api/option-trades/${id}`, account)
  expect(r.status).toBe(200)
  return r.body
}

const openA = { accountId: 2, ...P50, action: 'STO', contracts: 1, netAmount: '120.35', tradedAtLocal: '2026-11-20T10:30' }
const openB = { accountId: 2, ...P50, action: 'STO', contracts: 1, netAmount: '95.35', tradedAtLocal: '2026-11-23T11:00' }

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-053 MCP server', () => {
  let mcp: McpHandle

  test.beforeEach(async () => {
    mcp = await startMcp(BACKEND_URL)
  })

  test.afterEach(async () => {
    await mcp?.close()
  })

  test('rules 2/3/6: the original 4 tools (of 26 since FEAT-072), same parameters; types / required / enums; descriptions say 记账 not 下单', async () => {
    const { tools } = await mcp.client.listTools()
    // FEAT-055 added the 4 stock tools (feat-055-mcp-stock.spec.ts), FEAT-056 the 2 quote tools (feat-056-mcp-quotes.spec.ts),
    // FEAT-057 get_period_pnl (feat-057-mcp-period-pnl.spec.ts), FEAT-058 the last 3 (feat-058-mcp-option-events.spec.ts)
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'list_accounts', 'list_option_positions', 'record_option_close', 'record_option_open',
        'list_stock_positions', 'record_stock_buy', 'record_stock_sell', 'record_stock_transfer_in',
        'refresh_quotes', 'get_unrealized_pnl', 'get_period_pnl',
        'record_option_assignment', 'record_option_exercise', 'record_option_expiration',
        'preview_stock_split', 'record_stock_split', 'record_fractional_cash', 'set_adjusted_option_cash', 'record_cash_income',
        'get_expiration_alerts', 'list_roll_chains', 'get_account_performance', // FEAT-071
        'list_trades', 'list_closed_trades', 'get_cash_ledger', 'get_pnl_by_symbol', // FEAT-072
      ].sort(),
    )
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]))
    // FEAT-055 rule 2 / AC8: the original 4 keep exactly these parameters
    const params = (name: string): string[] => Object.keys(byName[name]!.inputSchema.properties ?? {}).sort()
    expect(params('list_accounts')).toEqual([])
    expect(params('list_option_positions')).toEqual(['accountId', 'symbol'])
    expect(params('record_option_open')).toEqual(
      ['accountId', 'symbol', 'expirationDate', 'strike', 'optionType', 'action', 'contracts', 'netAmount', 'tradedAtLocal',
        'multiplier', 'note', 'allowDuplicate'].sort(),
    )
    expect(params('record_option_close')).toEqual(
      ['accountId', 'symbol', 'expirationDate', 'strike', 'optionType', 'action', 'lotTradeIds', 'contracts', 'netAmount',
        'tradedAtLocal', 'note', 'allowDuplicate'].sort(),
    )
    type Schema = { required?: string[]; properties?: Record<string, { type?: string; enum?: string[]; items?: { type?: string } }> }

    const pos = byName['list_option_positions']!.inputSchema as Schema
    expect(pos.required ?? []).toEqual(['accountId'])
    expect(pos.properties?.['accountId']?.type).toBe('integer')
    expect(pos.properties?.['symbol']?.type).toBe('string')

    const open = byName['record_option_open']!.inputSchema as Schema
    expect([...(open.required ?? [])].sort()).toEqual(
      ['accountId', 'symbol', 'expirationDate', 'strike', 'optionType', 'action', 'contracts', 'netAmount', 'tradedAtLocal'].sort(),
    )
    expect(open.properties?.['accountId']?.type).toBe('integer')
    expect(open.properties?.['contracts']?.type).toBe('integer')
    expect(open.properties?.['strike']?.type).toBe('string')
    expect(open.properties?.['netAmount']?.type).toBe('string')
    expect([...(open.properties?.['optionType']?.enum ?? [])].sort()).toEqual(['CALL', 'PUT'])
    expect([...(open.properties?.['action']?.enum ?? [])].sort()).toEqual(['BTO', 'STO'])
    expect(open.properties?.['multiplier']).toBeDefined()
    expect(open.properties?.['note']).toBeDefined()
    expect(open.properties?.['allowDuplicate']?.type).toBe('boolean')

    const close = byName['record_option_close']!.inputSchema as Schema
    expect([...(close.required ?? [])].sort()).toEqual(
      ['accountId', 'symbol', 'expirationDate', 'strike', 'optionType', 'action', 'netAmount', 'tradedAtLocal'].sort(),
    )
    expect(close.properties?.['netAmount']?.type).toBe('string')
    expect(close.properties?.['contracts']?.type).toBe('integer')
    expect([...(close.properties?.['action']?.enum ?? [])].sort()).toEqual(['BTC', 'STC'])
    expect(close.properties?.['lotTradeIds']?.type).toBe('array')
    expect(close.properties?.['lotTradeIds']?.items?.type).toBe('integer')
    expect(close.properties?.['allowDuplicate']?.type).toBe('boolean')

    for (const name of ['record_option_open', 'record_option_close']) {
      const d = byName[name]!.description ?? ''
      // "只在 Option Manager 记账、不下单" (wording free: e.g. "不下任何真实订单")
      expect(d, `${name} description`).toContain('记账')
      expect(d, `${name} description`).toMatch(/不下单|不下[^。]{0,6}订单/)
      expect(d, `${name} description`).toContain('美东')
      expect(d, `${name} description`).toContain('手续费')
      expect(d, `${name} description`).toContain('字符串')
      expect(d, `${name} description`).toContain('list_accounts')
    }
    expect(byName['record_option_close']!.description ?? '').toContain('list_option_positions')
  })

  test('AC1: list_accounts returns [{1, 默认账户}, {2, 小账户}] in backend order', async () => {
    await scenarioM()
    const accounts = unwrapArray<{ id: number; name: string }>(await ok(mcp.client, 'list_accounts'), 'accounts')
    expect(accounts.map((a) => ({ id: a.id, name: a.name }))).toEqual([
      { id: 1, name: DEFAULT },
      { id: 2, name: SMALL },
    ])
  })

  test('AC2: record_option_open STO 1 IXQZ 50P 120.35 → backend trade; cash 30,120.35 / 5,000.00 / 25,120.35; short 1', async () => {
    await scenarioM()
    const t = await ok<TradeOut>(mcp.client, 'record_option_open', openA)
    expect(t.cashChange).toBe('120.35')
    expect(t.frozenChange).toBe('5000.00')
    expect(t.contractLabel).toBe(LABEL)
    expect(t.accountName).toBe(SMALL)
    expect(t.tradedAtLocal).toBe('2026-11-20T10:30:00')
    // rule 4: success returns the backend's full JSON, i.e. the same trade the web page reads
    expect(t).toEqual(await restTrade(2, t.id))

    expect(await cashSummary(2)).toEqual({ totalCash: '30120.35', frozenCash: '5000.00', availableCash: '25120.35' })
    expect(await cashSummary(1)).toEqual({ totalCash: '0.00', frozenCash: '0.00', availableCash: '0.00' })
    const positions = await restPositions(2)
    expect(positions).toHaveLength(1)
    expect(positions[0]!.contractLabel).toBe(LABEL)
    expect(positions[0]!.direction).toBe('SHORT')
    expect(positions[0]!.contracts).toBe(1)
    expect(positions[0]!.lots.map((l) => l.tradeId)).toEqual([t.id])
    expect(await tradeCount(1)).toBe(0)
  })

  test('AC3: list_option_positions (account 2, symbol "ixqz") → 1 short position of 2 with lots A, B; empty account → []', async () => {
    await scenarioM()
    const a = await ok<TradeOut>(mcp.client, 'record_option_open', openA)
    const b = await ok<TradeOut>(mcp.client, 'record_option_open', openB)
    // another underlying in the same account, to prove the symbol filter
    await ok<TradeOut>(mcp.client, 'record_option_open', {
      accountId: 2, symbol: 'IXQY', expirationDate: EXP, strike: '20', optionType: 'CALL', action: 'BTO', contracts: 1,
      netAmount: '50.65', tradedAtLocal: '2026-11-23T11:30',
    })

    const all = unwrapArray<Position>(await ok(mcp.client, 'list_option_positions', { accountId: 2 }), 'positions')
    expect(all.map((p) => p.contractLabel).sort()).toEqual(['IXQY 2026-12-18 20 C', LABEL])

    const filtered = unwrapArray<Position>(
      await ok(mcp.client, 'list_option_positions', { accountId: 2, symbol: 'ixqz' }),
      'positions',
    )
    expect(filtered).toHaveLength(1)
    const p = filtered[0]!
    expect({ symbol: p.symbol, expirationDate: p.expirationDate, strike: p.strike, optionType: p.optionType }).toEqual(P50)
    expect(p.contractLabel).toBe(LABEL)
    expect(p.multiplier).toBe(100)
    expect(shortContracts(p)).toBe(2)
    expect(p.closeAction).toBe('BTC')
    expect(p.lots.map(lotView)).toEqual([
      { tradeId: a.id, action: 'STO', tradedAtLocal: '2026-11-20T10:30:00', remainingContracts: 1, remainingNetAmount: '120.35', remainingFrozen: '5000.00', closeDefault: true },
      { tradeId: b.id, action: 'STO', tradedAtLocal: '2026-11-23T11:00:00', remainingContracts: 1, remainingNetAmount: '95.35', remainingFrozen: '5000.00', closeDefault: false },
    ])
    // same lots as the backend positions endpoint (what the positions page shows)
    const restP = (await restPositions(2)).find((x) => x.contractLabel === LABEL)!
    expect(p.lots.map(lotView)).toEqual(restP.lots.map(lotView))

    // account 1 has nothing: empty array, not an error (accounts are independent, Q53)
    expect(unwrapArray<Position>(await ok(mcp.client, 'list_option_positions', { accountId: 1 }), 'positions')).toEqual([])
  })

  test('AC4–AC6: close lot B by lotTradeIds, then FIFO closes A; re-closing B → CLOSE_LOTS_INVALID passed through, nothing written', async () => {
    await scenarioM()
    const a = await ok<TradeOut>(mcp.client, 'record_option_open', openA)
    const b = await ok<TradeOut>(mcp.client, 'record_option_open', openB)

    // AC4: chosen lot B, no contracts
    const c1 = await ok<TradeOut>(mcp.client, 'record_option_close', {
      accountId: 2, ...P50, action: 'BTC', lotTradeIds: [b.id], netAmount: '40.65', tradedAtLocal: '2026-11-25T14:00',
    })
    expect(c1.contracts).toBe(1)
    expect((c1.coveredLots ?? []).map((l) => l.tradeId)).toEqual([b.id])
    expect(c1.frozenChange).toBe('-5000.00')
    expect(c1.realizedPnl).toBe('54.70')
    expect(c1).toEqual(await restTrade(2, c1.id))
    let left = unwrapArray<Position>(await ok(mcp.client, 'list_option_positions', { accountId: 2 }), 'positions')
    expect(left).toHaveLength(1)
    expect(left[0]!.lots.map((l) => [l.tradeId, l.closeDefault])).toEqual([[a.id, true]])
    expect(shortContracts(left[0]!)).toBe(1)

    // AC6 (after AC4): lot B is already closed
    const before = await tradeCount(2)
    const err = await backendError(mcp.client, 'record_option_close', {
      accountId: 2, ...P50, action: 'BTC', lotTradeIds: [b.id], netAmount: '40.65', tradedAtLocal: '2026-11-27T10:00',
    })
    expect(err).toContain('422')
    expect(err).toContain('CLOSE_LOTS_INVALID')
    expect(err).toContain('所选批次（2026-11-23 11:00 STO 1 张）已被 2026-11-25 14:00 的 BTC 1 张平掉')
    expect(errorJson(err)).toMatchObject({
      httpStatus: 422,
      code: 'CLOSE_LOTS_INVALID',
      status: 422,
      message: '所选批次（2026-11-23 11:00 STO 1 张）已被 2026-11-25 14:00 的 BTC 1 张平掉',
      path: '/api/option-trades/closes',
    })
    expect(await tradeCount(2)).toBe(before)

    // AC5: FIFO, contracts 1 → closes A
    const c2 = await ok<TradeOut>(mcp.client, 'record_option_close', {
      accountId: 2, ...P50, action: 'BTC', contracts: 1, netAmount: '30.65', tradedAtLocal: '2026-11-26T10:00',
    })
    expect((c2.coveredLots ?? []).map((l) => l.tradeId)).toEqual([a.id])
    expect(c2.realizedPnl).toBe('89.70')
    expect(c2.frozenChange).toBe('-5000.00')
    expect(c2).toEqual(await restTrade(2, c2.id))
    left = unwrapArray<Position>(await ok(mcp.client, 'list_option_positions', { accountId: 2, symbol: 'IXQZ' }), 'positions')
    expect(left).toEqual([])
    expect(await restPositions(2)).toEqual([])

    // closed-trades page data: both closes with the same numbers
    const closed = await rest<{ items: { id: number; realizedPnl: string; coveredLots: { tradeId: number }[] }[] }>(
      '/api/closed-trades?page=1&size=20',
      2,
    )
    expect(closed.status).toBe(200)
    expect(closed.body.items.map((i) => [i.id, i.realizedPnl, i.coveredLots.map((l) => l.tradeId)])).toEqual([
      [c2.id, '89.70', [a.id]],
      [c1.id, '54.70', [b.id]],
    ])
    // 30,000 + 120.35 + 95.35 − 40.65 − 30.65; nothing frozen
    expect(await cashSummary(2)).toEqual({ totalCash: '30144.40', frozenCash: '0.00', availableCash: '30144.40' })
  })

  test('AC7: backend errors passed through as-is — CASH_INSUFFICIENT, VALIDATION_ERROR, ACCOUNT_NOT_FOUND', async () => {
    await scenarioM()
    const base = { ...P50, action: 'STO', contracts: 1, netAmount: '120.35', tradedAtLocal: '2026-11-20T10:30' }

    const a = await backendError(mcp.client, 'record_option_open', { ...base, accountId: 1 })
    expect(a).toContain('422')
    expect(a).toContain('CASH_INSUFFICIENT')
    expect(a).toContain('可用现金不足以担保卖出 put：需要 5,000.00，可用 0.00')

    const b = await backendError(mcp.client, 'record_option_open', { ...base, accountId: 2, contracts: 0 })
    expect(b).toContain('400')
    expect(b).toContain('VALIDATION_ERROR')
    expect(b).toContain('contracts')
    expect(b).toContain('张数必须是正整数')

    const c = await backendError(mcp.client, 'record_option_open', { ...base, accountId: 99 })
    expect(c).toContain('404')
    expect(c).toContain('ACCOUNT_NOT_FOUND')
    expect(c).toContain('Account 99 not found')

    // the backend error body itself, unchanged (rule 4)
    expect(errorJson(a)).toMatchObject({
      httpStatus: 422, code: 'CASH_INSUFFICIENT', message: '可用现金不足以担保卖出 put：需要 5,000.00，可用 0.00', details: [],
    })
    const bj = errorJson(b)
    expect(bj).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR', status: 400 })
    expect(bj['details']).toContainEqual({ field: 'contracts', message: '张数必须是正整数' })
    expect(errorJson(c)).toMatchObject({ httpStatus: 404, code: 'ACCOUNT_NOT_FOUND', message: 'Account 99 not found' })

    expect(await tradeCount(1)).toBe(0)
    expect(await tradeCount(2)).toBe(0)
    expect(await cashSummary(2)).toEqual({ totalCash: '30000.00', frozenCash: '0.00', availableCash: '30000.00' })
  })

  test('AC8: backend not reachable → Q286 Chinese message with the address, no stack; works once it is up, no MCP restart', async () => {
    await scenarioM()
    const port = await freePort()
    const url = `http://localhost:${port}`
    const down = await startMcp(url)
    let proxy: http.Server | undefined
    try {
      const expected = `Option Manager 后端没有运行（${url} 连不上），请先运行 start.cmd`
      const calls: [string, Record<string, unknown>][] = [
        ['list_accounts', {}],
        ['list_option_positions', { accountId: 2 }],
        ['record_option_open', openA],
        ['record_option_close', { accountId: 2, ...P50, action: 'BTC', contracts: 1, netAmount: '30.65', tradedAtLocal: '2026-11-26T10:00' }],
      ]
      for (const [name, args] of calls) {
        const text = await backendError(down.client, name, args)
        expect(text, name).toContain(expected)
        expect(text, name).not.toMatch(/\n\s+at\s/) // no stack frames
        expect(text, name).not.toMatch(/TypeError|fetch failed/)
      }

      // backend becomes reachable at that address (a local pass-through to the e2e backend); same MCP process
      proxy = await startProxy(port)
      const accounts = unwrapArray<{ id: number; name: string }>(await ok(down.client, 'list_accounts'), 'accounts')
      expect(accounts.map((x) => x.name)).toEqual([DEFAULT, SMALL])
      const t = await ok<TradeOut>(down.client, 'record_option_open', openA)
      expect(t.cashChange).toBe('120.35')
      expect(await tradeCount(2)).toBe(1)
    } finally {
      await down.close()
      if (proxy) await new Promise<void>((r) => proxy!.close(() => r()))
    }
  })

  test('AC9 / Q289: identical open (same minute) refused with the existing id; allowDuplicate: true records it', async () => {
    await scenarioM()
    // unrelated trades first, so the duplicate's id is not a trivial 1
    await ok<TradeOut>(mcp.client, 'record_option_open', { ...openA, strike: '45', netAmount: '60.35' })
    await ok<TradeOut>(mcp.client, 'record_option_open', { ...openA, strike: '40', netAmount: '30.35' })
    const first = await ok<TradeOut>(mcp.client, 'record_option_open', openA)
    expect(first.id).toBe(3)
    const before = await tradeCount(2)

    const dup = await backendError(mcp.client, 'record_option_open', openA)
    expect(dup).toMatch(new RegExp(`(?<![0-9])${first.id}(?![0-9])`))
    // same minute, different seconds: still a duplicate
    const dupSec = await backendError(mcp.client, 'record_option_open', { ...openA, tradedAtLocal: '2026-11-20T10:30:45' })
    expect(dupSec).toMatch(new RegExp(`(?<![0-9])${first.id}(?![0-9])`))
    expect(errorJson(dup)).toMatchObject({ code: 'DUPLICATE_SUSPECTED', existingTradeIds: [first.id] })
    expect(errorJson(dupSec)).toMatchObject({ code: 'DUPLICATE_SUSPECTED', existingTradeIds: [first.id] })
    expect(await tradeCount(2)).toBe(before)

    // not a duplicate: next minute / different net amount
    const nextMinute = await ok<TradeOut>(mcp.client, 'record_option_open', { ...openA, tradedAtLocal: '2026-11-20T10:31' })
    const otherNet = await ok<TradeOut>(mcp.client, 'record_option_open', { ...openA, netAmount: '120.36' })
    expect(await tradeCount(2)).toBe(before + 2)

    const again = await ok<TradeOut>(mcp.client, 'record_option_open', { ...openA, allowDuplicate: true })
    expect(again.id).not.toBe(first.id)
    expect(again.cashChange).toBe('120.35')
    expect(await tradeCount(2)).toBe(before + 3)
    const lots = (await restPositions(2)).find((p) => p.contractLabel === LABEL)!.lots.map((l) => l.tradeId)
    // lots in (traded time, id) order: the three at 10:30 by id, then 10:31
    expect(lots).toEqual([first.id, otherNet.id, again.id, nextMinute.id])
  })

  test('Q289: identical FIFO close refused (would silently close the next lot); allowDuplicate: true closes it', async () => {
    await scenarioM()
    const a = await ok<TradeOut>(mcp.client, 'record_option_open', openA)
    const b = await ok<TradeOut>(mcp.client, 'record_option_open', openB)
    const close = { accountId: 2, ...P50, action: 'BTC', contracts: 1, netAmount: '30.65', tradedAtLocal: '2026-11-25T14:00' }
    const c1 = await ok<TradeOut>(mcp.client, 'record_option_close', close)
    expect((c1.coveredLots ?? []).map((l) => l.tradeId)).toEqual([a.id])

    const dup = await backendError(mcp.client, 'record_option_close', close)
    expect(dup).toMatch(new RegExp(`(?<![0-9])${c1.id}(?![0-9])`))
    expect(errorJson(dup)).toMatchObject({ code: 'DUPLICATE_SUSPECTED', existingTradeIds: [c1.id] })
    expect((await restPositions(2))[0]!.lots.map((l) => l.tradeId)).toEqual([b.id]) // B still open
    expect(await tradeCount(2)).toBe(3)

    const c2 = await ok<TradeOut>(mcp.client, 'record_option_close', { ...close, allowDuplicate: true })
    expect((c2.coveredLots ?? []).map((l) => l.tradeId)).toEqual([b.id])
    expect(await restPositions(2)).toEqual([])
  })

  test('Q292: OPTIONMGR_API_URL other than localhost / 127.0.0.1 is refused; 127.0.0.1 works', async () => {
    await scenarioM()
    // 192.0.2.1 = TEST-NET-1 (documentation range, never routed): nothing can be sent anywhere even if not refused
    const bad = 'http://192.0.2.1:18080'
    let handle: McpHandle | undefined
    let connectError: string | undefined
    try {
      handle = await startMcp(bad)
    } catch (e) {
      connectError = e instanceof Error ? e.message : String(e)
    }
    try {
      if (handle) {
        // server started but must refuse to call the address (no request sent)
        const r = await call(handle.client, 'list_accounts')
        expect(r.failed, r.text).toBe(true)
        expect(r.text).toContain('localhost')
        expect(r.text).not.toMatch(/\n\s+at\s/)
      } else {
        // refused at startup: the reason (stderr) must name the allowed hosts
        expect(connectError).toContain('localhost')
      }
    } finally {
      await handle?.close()
    }

    const loop = await startMcp(`http://127.0.0.1:${BACKEND_PORT}`)
    try {
      const accounts = unwrapArray<{ id: number; name: string }>(await ok(loop.client, 'list_accounts'), 'accounts')
      expect(accounts.map((x) => x.id)).toEqual([1, 2])
    } finally {
      await loop.close()
    }
  })

  test('edge: schema rejects amount as number ("金额请用字符串") and accountId "ALL"; nothing written', async () => {
    await scenarioM()
    const numAmount = await call(mcp.client, 'record_option_open', { ...openA, netAmount: 120.35 })
    expect(numAmount.failed, numAmount.text).toBe(true)
    expect(numAmount.text).toContain('金额请用字符串')

    const numStrike = await call(mcp.client, 'record_option_open', { ...openA, strike: 50 })
    expect(numStrike.failed, numStrike.text).toBe(true)

    const all = await call(mcp.client, 'record_option_open', { ...openA, accountId: 'ALL' })
    expect(all.failed, all.text).toBe(true)
    const allPos = await call(mcp.client, 'list_option_positions', { accountId: 'ALL' })
    expect(allPos.failed, allPos.text).toBe(true)
    const frac = await call(mcp.client, 'list_option_positions', { accountId: 1.5 })
    expect(frac.failed, frac.text).toBe(true)

    expect(await tradeCount(1)).toBe(0)
    expect(await tradeCount(2)).toBe(0)
  })

  test('edge: non-JSON 5xx from the backend address → failure with HTTP status, Chinese "unexpected response", no stack', async () => {
    const port = await freePort()
    const fake = http.createServer((_req, res) => {
      res.writeHead(502, { 'Content-Type': 'text/html' })
      res.end('<html><body>Bad Gateway</body></html>')
    })
    await new Promise<void>((r) => fake.listen(port, () => r()))
    const m = await startMcp(`http://localhost:${port}`)
    try {
      const text = await backendError(m.client, 'list_accounts', {})
      expect(text).toContain('502')
      expect(text).toContain('意外的响应')
      expect(text).not.toMatch(/\n\s+at\s/)
      expect(text).not.toMatch(/SyntaxError/)
    } finally {
      await m.close()
      await new Promise<void>((r) => fake.close(() => r()))
    }
  })
})

// ------------------------------------------------------------------------------------------------ local helpers

/** A currently unused local TCP port (listen on 0, read it, close). */
async function freePort(): Promise<number> {
  const s = http.createServer()
  await new Promise<void>((r) => s.listen(0, () => r()))
  const port = (s.address() as AddressInfo).port
  await new Promise<void>((r) => s.close(() => r()))
  return port
}

/** Plain pass-through from `port` (all interfaces, so localhost resolves either way) to this worker's backend. */
async function startProxy(port: number): Promise<http.Server> {
  const server = http.createServer((req, res) => {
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
