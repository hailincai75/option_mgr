import { existsSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { BACKEND_URL } from '../support/backend'
import { setBackendNow } from '../support/clock'
import { expect, test } from '../support/fixtures'

/**
 * FEAT-055 MCP 股票录入工具（docs/requirements/FEAT-055-mcp-stock-entry.md，Q302 B / Q303 A / Q304 B / Q305 A；
 * REST: docs/api/FEAT-011.md, FEAT-054.md, FEAT-039.md）。Acceptance 10 is a manual check by the user.
 *
 * Same set-up as feat-053-mcp.spec.ts: no browser; each test starts the real MCP server (`node <repo>/mcp/dist/index.js`,
 * stdio) with the official SDK client, OPTIONMGR_API_URL pointed at this worker's e2e backend (18080 + slot, never 8080).
 * Every write is cross-checked through the REST API; every rejected call must leave both accounts unchanged (snapshot()).
 * Requires `cd mcp && npm install && npm run build` (mcp/dist/index.js) and the backend boot jar.
 *
 * Fixed backend clock: 2026-11-27 15:00 New York (after every trade time used below). Fictional tickers QRTV / QRTW.
 *
 *   Scenario S: account 1 "默认账户" (no deposit); account 2 "小账户", deposit 10,000.00 (2026-11-02 10:00).
 *   T1 = transfer in 300 / 4314.00 / 2026-11-05 (AC1); B1 = buy 200 / 1500.65 / 2026-11-10T10:00 (AC2);
 *   S1 = sell 100 of B1 / 900.35 / 2026-11-20T10:00 (AC4).
 *
 * Duplicate failure = the FEAT-053 format: JSON {code: "DUPLICATE_SUSPECTED", existingTradeIds: [...], ...}.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
// E2E_MCP_ENTRY: another build, e.g. while mcp/dist is in use
const MCP_ENTRY = process.env.E2E_MCP_ENTRY ?? path.resolve(here, '../../mcp/dist/index.js')

const NOW_UTC = '2026-11-27T20:00:00Z' // 15:00 New York (EST)
const SMALL = '小账户'
const DEFAULT = '默认账户'
const SYM = 'QRTV'

const LIST = 'list_stock_positions'
const BUY = 'record_stock_buy'
const SELL = 'record_stock_sell'
const TRANSFER = 'record_stock_transfer_in'
const WRITE_TOOLS = [BUY, SELL, TRANSFER] as const

const transferT1 = { accountId: 2, symbol: SYM, shares: 300, amount: '4314.00', tradeDate: '2026-11-05' }
const buyB1 = { accountId: 2, symbol: SYM, shares: 200, amount: '1500.65', tradedAtLocal: '2026-11-10T10:00' }
const sellBase = { accountId: 2, symbol: SYM, amount: '900.35', tradedAtLocal: '2026-11-20T10:00' }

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
  const client = new Client({ name: 'feat-055-e2e', version: '0.0.1' })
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

/** Failure returned as an MCP error result (not a thrown protocol error); returns its text. */
async function toolError(client: Client, name: string, args: Record<string, unknown>): Promise<string> {
  const r = await call(client, name, args)
  expect(r.failed, `${name} should fail, got: ${r.text}`).toBe(true)
  expect(r.thrown, `${name} should return an MCP error result, not throw: ${r.text}`).toBe(false)
  return r.text
}

function errorJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new Error(`failure text is not JSON: ${text}`)
  }
}

interface SoldLot {
  tradeId: number
  type: string
  shares: number
  cost: string
}
interface StockTrade {
  id: number
  accountId: number
  accountName: string
  type: string
  symbol: string
  shares: number
  amount: string
  cashChange: string
  pricePerShare: string
  tradedAtLocal: string
  tradeDate: string | null
  note: string | null
  soldCost: string | null
  realizedPnl: string | null
  lotMode: string | null
  soldLots: SoldLot[] | null
}

const POSITION_FIELDS = ['symbol', 'shares', 'coveredShares', 'availableShares', 'totalCost', 'averageCost'] as const
const LOT_FIELDS = [
  'tradeId', 'type', 'tradedAtLocal', 'tradeDate', 'originalShares', 'remainingShares', 'originalCost', 'remainingCost', 'note',
] as const
type Lot = Record<(typeof LOT_FIELDS)[number], unknown>
type Position = Record<(typeof POSITION_FIELDS)[number], unknown> & { lots: Lot[] }

/** Exactly the fields the requirement lists. A field missing from the source stays out, so a missing one shows up. */
function view(p: Position): Record<string, unknown> {
  const pick = (o: object, keys: readonly string[]): Record<string, unknown> =>
    Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, (o as Record<string, unknown>)[k]]))
  return { ...pick(p, POSITION_FIELDS), lots: p.lots.map((l) => pick(l, LOT_FIELDS)) }
}

/** [tradeId, remainingShares, remainingCost] of each lot, in the order returned. */
function remaining(p: Position): unknown[][] {
  return p.lots.map((l) => [l.tradeId, l.remainingShares, l.remainingCost])
}

async function listPositions(client: Client, args: Record<string, unknown>): Promise<Position[]> {
  const data = await ok<unknown>(client, LIST, args)
  const list = Array.isArray(data) ? data : (data as { positions?: unknown }).positions
  if (!Array.isArray(list)) throw new Error(`expected an array (or {positions: [...]}), got ${JSON.stringify(data)}`)
  return list as Position[]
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

async function restPost<T>(p: string, account: number | null, body: unknown): Promise<T> {
  const r = await rest<T>(p, account, { method: 'POST', body: JSON.stringify(body) })
  expect(r.status, `POST ${p}: ${JSON.stringify(r.body)}`).toBe(201)
  return r.body
}

async function restGet<T>(p: string, account: number): Promise<T> {
  const r = await rest<T>(p, account)
  expect(r.status, `GET ${p}: ${JSON.stringify(r.body)}`).toBe(200)
  return r.body
}

async function scenarioS(): Promise<void> {
  await setBackendNow(NOW_UTC)
  const acc = await restPost<{ id: number }>('/api/accounts', null, { name: SMALL, brokerNote: null })
  expect(acc.id).toBe(2)
  await restPost('/api/cash/transfers', 2, {
    type: 'DEPOSIT', amount: '10000.00', occurredAtLocal: '2026-11-02T10:00', remark: null,
  })
}

/** "total / frozen / available" */
async function cash(account: number): Promise<string> {
  const s = await restGet<{ totalCash: string; frozenCash: string; availableCash: string }>('/api/cash/summary', account)
  return `${s.totalCash} / ${s.frozenCash} / ${s.availableCash}`
}

async function restTrades(account: number): Promise<{ items: StockTrade[]; totalItems: number }> {
  return restGet('/api/stock-trades?page=1&size=100', account)
}

/** Ids of all the account's stock records, ascending (only for tests with at most 100 records). */
async function restIds(account: number): Promise<number[]> {
  return (await restTrades(account)).items.map((t) => t.id).sort((a, b) => a - b)
}

async function restPositions(account: number): Promise<Position[]> {
  return (await restGet<{ positions: Position[] }>('/api/stock-positions', account)).positions
}

/** Rule 1: the tool returns the backend's full record, i.e. exactly what the web page reads for the same id. */
async function expectSavedAs(t: StockTrade, account = 2): Promise<void> {
  expect(t).toEqual(await restGet(`/api/stock-trades/${t.id}`, account))
}

/** Everything a stock write could change, in both accounts. */
async function snapshot(): Promise<unknown> {
  const of = async (a: number): Promise<unknown> => ({
    trades: await restTrades(a),
    positions: await restPositions(a),
    cash: await cash(a),
    ledger: await restGet('/api/cash/ledger?page=1&size=100', a),
  })
  return { one: await of(1), two: await of(2) }
}

/** Runs a call that must be refused and checks nothing was written in either account. Returns the failure JSON. */
async function refused(client: Client, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const before = await snapshot()
  const text = await toolError(client, name, args)
  expect(await snapshot(), `${name} was refused but changed data`).toEqual(before)
  return errorJson(text)
}

async function refusedAsDuplicate(client: Client, name: string, args: Record<string, unknown>, id: number): Promise<void> {
  expect(await refused(client, name, args)).toMatchObject({ code: 'DUPLICATE_SUSPECTED', existingTradeIds: [id] })
}

/** AC1 + AC2 through the tools. */
async function recordT1B1(client: Client): Promise<{ t1: StockTrade; b1: StockTrade }> {
  const t1 = await ok<StockTrade>(client, TRANSFER, transferT1)
  const b1 = await ok<StockTrade>(client, BUY, buyB1)
  return { t1, b1 }
}

/** AC1 + AC2 + AC4 through the tools. */
async function recordT1B1S1(client: Client): Promise<{ t1: StockTrade; b1: StockTrade; s1: StockTrade }> {
  const { t1, b1 } = await recordT1B1(client)
  const s1 = await ok<StockTrade>(client, SELL, { ...sellBase, selectedLots: [{ tradeId: b1.id, shares: 100 }] })
  return { t1, b1, s1 }
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-055 MCP stock tools', () => {
  let mcp: McpHandle

  test.beforeEach(async () => {
    mcp = await startMcp(BACKEND_URL)
  })

  test.afterEach(async () => {
    await mcp?.close()
  })

  test('AC1–AC3: transfer in leaves cash alone, buy takes cash, list_stock_positions shows the position and its lots', async () => {
    await scenarioS()

    // AC1
    const t1 = await ok<StockTrade>(mcp.client, TRANSFER, transferT1)
    expect(t1).toMatchObject({
      accountId: 2, accountName: SMALL, type: 'TRANSFER_IN', symbol: SYM, shares: 300, amount: '4314.00', cashChange: '0.00',
      pricePerShare: '14.3800', tradeDate: '2026-11-05', tradedAtLocal: '2026-11-05T00:00:00',
    })
    await expectSavedAs(t1)
    expect(await restIds(2)).toEqual([t1.id])
    expect(await cash(2)).toBe('10000.00 / 0.00 / 10000.00')

    // AC2
    const b1 = await ok<StockTrade>(mcp.client, BUY, { ...buyB1, note: 'mcp 备注' })
    expect(b1).toMatchObject({
      accountId: 2, accountName: SMALL, type: 'BUY', symbol: SYM, shares: 200, amount: '1500.65', cashChange: '-1500.65',
      pricePerShare: '7.5033', tradedAtLocal: '2026-11-10T10:00:00', tradeDate: null, note: 'mcp 备注',
    })
    await expectSavedAs(b1)
    expect(await restIds(2)).toEqual([t1.id, b1.id])
    expect(await cash(2)).toBe('8499.35 / 0.00 / 8499.35')

    // AC3; another underlying in the same account proves the (case-insensitive) symbol filter
    const other = await ok<StockTrade>(mcp.client, TRANSFER, { ...transferT1, symbol: 'QRTW', shares: 10, amount: '50.00' })
    await expectSavedAs(other)
    expect((await listPositions(mcp.client, { accountId: 2 })).map((p) => p.symbol)).toEqual([SYM, 'QRTW'])

    const filtered = await listPositions(mcp.client, { accountId: 2, symbol: 'qrtv' })
    expect(filtered.map(view)).toEqual([
      {
        symbol: SYM, shares: 500, coveredShares: 0, availableShares: 500, totalCost: '5814.65', averageCost: '11.6293',
        lots: [
          {
            tradeId: t1.id, type: 'TRANSFER_IN', tradedAtLocal: '2026-11-05T00:00:00', tradeDate: '2026-11-05',
            originalShares: 300, remainingShares: 300, originalCost: '4314.00', remainingCost: '4314.00', note: null,
          },
          {
            tradeId: b1.id, type: 'BUY', tradedAtLocal: '2026-11-10T10:00:00', tradeDate: null,
            originalShares: 200, remainingShares: 200, originalCost: '1500.65', remainingCost: '1500.65', note: 'mcp 备注',
          },
        ],
      },
    ])
    // the same values as the endpoint the positions page reads
    expect(filtered.map(view)).toEqual((await restPositions(2)).filter((p) => p.symbol === SYM).map(view))
    // no quotes, market value or unrealized P&L, on rows or lots
    expect(JSON.stringify(filtered)).not.toMatch(/quote|marketValue|unrealized/i)
    // FEAT-059 rule 6: the REST lots got costPerShare, the MCP lots did not (exact field set, `view` above only picks)
    // FEAT-060 (Q327): each MCP lot also passes splitAdjustments through
    for (const l of filtered[0]!.lots) expect(Object.keys(l).sort()).toEqual([...LOT_FIELDS, 'splitAdjustments'].sort())

    // account 1 is empty: an empty array, not an error (accounts are independent, Q53)
    expect(await listPositions(mcp.client, { accountId: 1 })).toEqual([])
    expect(await restIds(1)).toEqual([])
    expect(await cash(1)).toBe('0.00 / 0.00 / 0.00')
  })

  test('AC4: sell 100 from the chosen lot B1 (no shares) → SPECIFIED, cost 750.33, P&L 150.02; lots and cash updated', async () => {
    await scenarioS()
    const { t1, b1, s1 } = await recordT1B1S1(mcp.client)
    expect(s1).toMatchObject({
      accountName: SMALL, type: 'SELL', shares: 100, amount: '900.35', cashChange: '900.35', tradedAtLocal: '2026-11-20T10:00:00',
      lotMode: 'SPECIFIED', soldCost: '750.33', realizedPnl: '150.02',
    })
    expect((s1.soldLots ?? []).map((l) => [l.tradeId, l.type, l.shares, l.cost])).toEqual([[b1.id, 'BUY', 100, '750.33']])
    await expectSavedAs(s1)
    expect(await restIds(2)).toEqual([t1.id, b1.id, s1.id])
    expect(await cash(2)).toBe('9399.70 / 0.00 / 9399.70')

    const expected = [[t1.id, 300, '4314.00'], [b1.id, 100, '750.32']]
    expect((await restPositions(2)).map(remaining)).toEqual([expected])
    expect((await listPositions(mcp.client, { accountId: 2, symbol: SYM })).map(remaining)).toEqual([expected])
  })

  test('AC5: sell 100 without selectedLots → FIFO from T1, cost 1438.00, P&L −537.65', async () => {
    await scenarioS()
    const { t1, b1 } = await recordT1B1(mcp.client)
    const s = await ok<StockTrade>(mcp.client, SELL, { ...sellBase, shares: 100 })
    expect(s).toMatchObject({
      type: 'SELL', shares: 100, cashChange: '900.35', lotMode: 'FIFO', soldCost: '1438.00', realizedPnl: '-537.65',
    })
    expect((s.soldLots ?? []).map((l) => [l.tradeId, l.type, l.shares, l.cost])).toEqual([[t1.id, 'TRANSFER_IN', 100, '1438.00']])
    await expectSavedAs(s)
    expect(await restIds(2)).toEqual([t1.id, b1.id, s.id])
    expect(await cash(2)).toBe('9399.70 / 0.00 / 9399.70')

    const expected = [[t1.id, 200, '2876.00'], [b1.id, 200, '1500.65']]
    expect((await restPositions(2)).map(remaining)).toEqual([expected])
    expect((await listPositions(mcp.client, { accountId: 2, symbol: SYM })).map(remaining)).toEqual([expected])
  })

  test('AC6: backend refusals passed through with HTTP status, code and Chinese message; nothing written', async () => {
    await scenarioS()
    const { b1 } = await recordT1B1S1(mcp.client)
    const at = '2026-11-23T10:00'

    expect(
      await refused(mcp.client, SELL, {
        accountId: 2, symbol: SYM, selectedLots: [{ tradeId: b1.id, shares: 101 }], amount: '900.00', tradedAtLocal: at,
      }),
    ).toMatchObject({
      httpStatus: 422, status: 422, code: 'STOCK_LOTS_INVALID', path: '/api/stock-trades', details: [],
      message: '所选批次（买入 2026-11-10 10:00）只剩 100 股，不能扣 101 股',
    })

    expect(
      await refused(mcp.client, SELL, { accountId: 2, symbol: SYM, shares: 401, amount: '3000.00', tradedAtLocal: at }),
    ).toMatchObject({
      httpStatus: 422, code: 'SHARES_INSUFFICIENT', message: '持股不足：2026-11-23 10:00 卖出 QRTV 401 股，当时持有 400 股',
    })

    expect(
      await refused(mcp.client, BUY, {
        accountId: 1, symbol: SYM, shares: 100, amount: '750.00', tradedAtLocal: '2026-11-10T10:00',
      }),
    ).toMatchObject({
      httpStatus: 422, code: 'CASH_INSUFFICIENT',
      message: '可用现金不足：需要 750.00；2026-11-10 10:00 时可用现金将变为 −750.00',
    })

    const zero = await refused(mcp.client, BUY, { accountId: 2, symbol: SYM, shares: 0, amount: '750.00', tradedAtLocal: at })
    expect(zero).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR' })
    expect(zero['details']).toContainEqual({ field: 'shares', message: '股数必须是正整数' })
  })

  test('AC7: the same buy / sell / transfer again (transfer with another date) refused; next minute and allowDuplicate recorded', async () => {
    await scenarioS()
    // an unrelated record first, so the reported ids are not trivially 1, 2, 3
    const x = await ok<StockTrade>(mcp.client, TRANSFER, { ...transferT1, symbol: 'QRTW', shares: 10, amount: '50.00' })
    const { t1, b1, s1 } = await recordT1B1S1(mcp.client)

    await refusedAsDuplicate(mcp.client, BUY, buyB1, b1.id)
    await refusedAsDuplicate(mcp.client, SELL, { ...sellBase, selectedLots: [{ tradeId: b1.id, shares: 100 }] }, s1.id)
    await refusedAsDuplicate(mcp.client, TRANSFER, { ...transferT1, tradeDate: '2026-11-04' }, t1.id)
    expect(await restIds(2)).toEqual([x.id, t1.id, b1.id, s1.id])
    expect(await cash(2)).toBe('9399.70 / 0.00 / 9399.70')

    const nextMinute = await ok<StockTrade>(mcp.client, BUY, { ...buyB1, tradedAtLocal: '2026-11-10T10:01' })
    await expectSavedAs(nextMinute)
    expect(await cash(2)).toBe('7899.05 / 0.00 / 7899.05')

    const again = await ok<StockTrade>(mcp.client, BUY, { ...buyB1, allowDuplicate: true })
    expect(again).toMatchObject({ shares: 200, amount: '1500.65', tradedAtLocal: '2026-11-10T10:00:00' })
    await expectSavedAs(again)
    expect(await cash(2)).toBe('6398.40 / 0.00 / 6398.40')
    expect(await restIds(2)).toEqual([x.id, t1.id, b1.id, s1.id, nextMinute.id, again.id])
  })

  test('Q304: what is compared — minute, numeric amount, total shares; not lots, seconds, note or symbol case', async () => {
    await scenarioS()
    const { t1, b1, s1 } = await recordT1B1S1(mcp.client)

    await refusedAsDuplicate(mcp.client, BUY, { ...buyB1, tradedAtLocal: '2026-11-10T10:00:45', note: '另一个备注' }, b1.id)
    await refusedAsDuplicate(mcp.client, BUY, { ...buyB1, symbol: 'qrtv' }, b1.id)
    await refusedAsDuplicate(mcp.client, TRANSFER, { ...transferT1, amount: '4314' }, t1.id)
    // sell: the chosen lots are not compared; without shares the lots' total is
    await refusedAsDuplicate(mcp.client, SELL, { ...sellBase, shares: 100 }, s1.id)
    await refusedAsDuplicate(mcp.client, SELL, { ...sellBase, selectedLots: [{ tradeId: t1.id, shares: 100 }] }, s1.id)
    await refusedAsDuplicate(
      mcp.client, SELL,
      { ...sellBase, selectedLots: [{ tradeId: t1.id, shares: 60 }, { tradeId: b1.id, shares: 40 }] }, s1.id,
    )

    // different total, amount, type or account: not duplicates
    const s2 = await ok<StockTrade>(mcp.client, SELL, { ...sellBase, selectedLots: [{ tradeId: t1.id, shares: 99 }] })
    const b2 = await ok<StockTrade>(mcp.client, BUY, { ...buyB1, amount: '1500.66' })
    const b3 = await ok<StockTrade>(mcp.client, BUY, {
      accountId: 2, symbol: SYM, shares: 300, amount: '4314.00', tradedAtLocal: '2026-11-05T00:00',
    })
    const t2 = await ok<StockTrade>(mcp.client, TRANSFER, { ...transferT1, accountId: 1 })
    await expectSavedAs(s2)
    await expectSavedAs(b2)
    await expectSavedAs(b3)
    await expectSavedAs(t2, 1)
    expect(await restIds(2)).toEqual([t1.id, b1.id, s1.id, s2.id, b2.id, b3.id])
    expect(await restIds(1)).toEqual([t2.id])
  })

  test('Q304: allowDuplicate also works for sell and transfer in', async () => {
    await scenarioS()
    const { t1, b1, s1 } = await recordT1B1S1(mcp.client)
    const s2 = await ok<StockTrade>(mcp.client, SELL, {
      ...sellBase, selectedLots: [{ tradeId: b1.id, shares: 100 }], allowDuplicate: true,
    })
    // empties B1: its remaining cost, not another 750.33
    expect(s2).toMatchObject({ soldCost: '750.32', realizedPnl: '150.03' })
    await expectSavedAs(s2)
    const t2 = await ok<StockTrade>(mcp.client, TRANSFER, { ...transferT1, allowDuplicate: true })
    await expectSavedAs(t2)
    expect(await restIds(2)).toEqual([t1.id, b1.id, s1.id, s2.id, t2.id])
    expect(await cash(2)).toBe('10300.05 / 0.00 / 10300.05')
    expect((await restPositions(2)).map(remaining)).toEqual([[[t1.id, 300, '4314.00'], [t2.id, 300, '4314.00']]])
  })

  test('Q304: a transfer is found however old it is, also past the first page of the trade list', async () => {
    await scenarioS()
    const t1 = await ok<StockTrade>(mcp.client, TRANSFER, transferT1)
    // 100 newer transfers (the list is newest first, at most 100 per page): T1 is alone on page 2
    for (let i = 1; i <= 100; i++) {
      await restPost('/api/stock-trades', 2, {
        type: 'TRANSFER_IN', symbol: SYM, shares: i, amount: '10.00', tradeDate: '2026-11-06', note: null,
      })
    }
    const dup = errorJson(await toolError(mcp.client, TRANSFER, { ...transferT1, tradeDate: '2026-11-10' }))
    expect(dup).toMatchObject({ code: 'DUPLICATE_SUSPECTED', existingTradeIds: [t1.id] })
    expect((await restTrades(2)).totalItems).toBe(101)
  })

  test('AC8: the 4 stock tools (of 26 since FEAT-072) and their parameters; no tradedAtLocal on transfer, no tradeDate on buy / sell', async () => {
    const { tools } = await mcp.client.listTools()
    // the parameters of the original 4 are checked in feat-053-mcp.spec.ts, the 2 quote tools in
    // feat-056-mcp-quotes.spec.ts, get_period_pnl in feat-057-mcp-period-pnl.spec.ts, the last 3 in
    // feat-058-mcp-option-events.spec.ts
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'list_accounts', 'list_option_positions', 'record_option_open', 'record_option_close', LIST, BUY, SELL, TRANSFER,
        'refresh_quotes', 'get_unrealized_pnl', 'get_period_pnl',
        'record_option_assignment', 'record_option_exercise', 'record_option_expiration',
        'preview_stock_split', 'record_stock_split', 'record_fractional_cash', 'set_adjusted_option_cash', 'record_cash_income',
        'get_expiration_alerts', 'list_roll_chains', 'get_account_performance', // FEAT-071
        'list_trades', 'list_closed_trades', 'get_cash_ledger', 'get_pnl_by_symbol', // FEAT-072
      ].sort(),
    )
    interface Prop {
      type?: string
      items?: { type?: string; required?: string[]; properties?: Record<string, { type?: string }> }
    }
    const schema = (name: string): { required: string[]; props: Record<string, Prop> } => {
      const s = tools.find((t) => t.name === name)!.inputSchema as { required?: string[]; properties?: Record<string, Prop> }
      return { required: [...(s.required ?? [])].sort(), props: s.properties ?? {} }
    }
    const types = (name: string): Record<string, string | undefined> =>
      Object.fromEntries(Object.entries(schema(name).props).map(([k, v]) => [k, v.type]))

    expect(schema(LIST).required).toEqual(['accountId'])
    expect(types(LIST)).toEqual({ accountId: 'integer', symbol: 'string' })

    const common = {
      accountId: 'integer', symbol: 'string', shares: 'integer', amount: 'string', note: 'string', allowDuplicate: 'boolean',
    }
    expect(types(BUY)).toEqual({ ...common, tradedAtLocal: 'string' })
    expect(schema(BUY).required).toEqual(['accountId', 'amount', 'shares', 'symbol', 'tradedAtLocal'])

    expect(types(TRANSFER)).toEqual({ ...common, tradeDate: 'string' })
    expect(schema(TRANSFER).required).toEqual(['accountId', 'amount', 'shares', 'symbol', 'tradeDate'])

    expect(types(SELL)).toEqual({ ...common, tradedAtLocal: 'string', selectedLots: 'array' })
    expect(schema(SELL).required).toEqual(['accountId', 'amount', 'symbol', 'tradedAtLocal'])
    const item = schema(SELL).props['selectedLots']!.items!
    expect(Object.fromEntries(Object.entries(item.properties ?? {}).map(([k, v]) => [k, v.type]))).toEqual({
      tradeId: 'integer', shares: 'integer',
    })
    expect([...(item.required ?? [])].sort()).toEqual(['shares', 'tradeId'])
  })

  test('AC8: each write tool description carries on its own every point of rule 5 that applies to it', async () => {
    const { tools } = await mcp.client.listTools()
    // key facts, not sentences: [what, pattern]
    const all: [string, RegExp][] = [
      ['bookkeeping only', /记账/],
      ['no real orders', /不下单|不下[^。]{0,6}订单/],
      ['New York time', /美东/],
      ['account id from list_accounts', /list_accounts/],
      ['repeat to the user before writing (Q290)', /复述/],
      // assigned / exercised stock is generated, never entered here
      ['assignment', /被指派/],
      ['exercise', /行权/],
      ['put and call are both named', /put[\s\S]*call|call[\s\S]*put/i],
      ['stock received', /得到|获得/],
      ['stock delivered', /交出|交付/],
      ['generated automatically', /自动生成/],
      ['entering it again counts it twice', /重复(计算|记|录)/],
      // FEAT-058 rule 8 (until then: on the web page)
      ['record the assignment with its own tool', /record_option_assignment/],
      ['record the exercise with its own tool', /record_option_exercise/],
      ['exception: the option predates the system → transfer in', /例外[\s\S]*转入/],
      // look at the positions first
      ['list_stock_positions first', /list_stock_positions/],
      ['lot type of assigned stock', /ASSIGN_BUY/],
      ['lot type of exercised stock', /EXERCISE_BUY/],
      // total, not price per share
      ['total amount', /总额|总成本/],
      ['not the price per share', /(不是|不要填|不能填|不填|而非)[^。]{0,8}每股/],
      ['fees', /手续费/],
      ['positive number', /正数/],
      ['the example total', /1500\.65/],
      ['the example price it must not be', /7\.50/],
      ['confirm the computed total with the user', /确认/],
    ]
    const buyOrTransfer: [string, RegExp][] = [
      ['buy takes cash', /扣[^。]{0,6}现金|现金[^。]{0,6}减少/],
      ['transfer = held before using the system', /使用[^。；]{0,20}(之前|以前)/],
      ['transfer does not touch cash', /不(动|影响|扣)[^。]{0,6}现金/],
      ['ask the user when unsure', /问用户|询问用户|向用户(问|确认)/],
      ['do not guess', /(不要|不能|别|勿)(自己|自行)?猜/],
    ]
    const own: Record<(typeof WRITE_TOOLS)[number], [string, RegExp][]> = {
      [BUY]: [...buyOrTransfer, ['amount = paid', /实付/]],
      [TRANSFER]: [...buyOrTransfer, ['amount = total cost', /总成本/]],
      [SELL]: [
        ['amount = received', /实收/],
        ['after fees', /(扣|减)[^。]{0,6}手续费/],
        ['lots from list_stock_positions by tradeId', /tradeId/],
        ['choose lots with selectedLots', /selectedLots/],
        ['default FIFO', /FIFO/],
      ],
    }
    for (const name of WRITE_TOOLS) {
      const d = tools.find((t) => t.name === name)?.description ?? ''
      for (const [what, pattern] of [...all, ...own[name]]) {
        expect.soft(d, `${name}: ${what}`).toMatch(pattern)
      }
    }
  })

  test('AC8: amount as a number (and other wrong types) refused by the parameters, no request sent', async () => {
    await scenarioS()
    const requests: string[] = []
    const port = await freePort()
    const proxy = await startProxy(port, { onRequest: (r) => requests.push(r) })
    const m = await startMcp(`http://localhost:${port}`)
    try {
      const before = await snapshot()
      const writes: [string, Record<string, unknown>][] = [
        [BUY, buyB1],
        [SELL, { ...sellBase, shares: 100 }],
        [TRANSFER, transferT1],
      ]
      for (const [name, args] of writes) {
        const r = await call(m.client, name, { ...args, amount: 1500.65 })
        expect(r.failed, `${name}: ${r.text}`).toBe(true)
        expect(r.text, name).toContain('金额请用字符串')
        for (const bad of [{ accountId: 'ALL' }, { accountId: undefined }, { shares: 1.5 }]) {
          const b = await call(m.client, name, { ...args, ...bad })
          expect(b.failed, `${name} ${JSON.stringify(bad)}: ${b.text}`).toBe(true)
        }
      }
      // required by the parameters, so a buy can never be sent without its time or a transfer without its date
      expect((await call(m.client, BUY, { ...buyB1, tradedAtLocal: undefined })).failed).toBe(true)
      expect((await call(m.client, TRANSFER, { ...transferT1, tradeDate: undefined })).failed).toBe(true)
      expect((await call(m.client, LIST, { accountId: 'ALL' })).failed).toBe(true)
      expect(requests).toEqual([])
      expect(await snapshot()).toEqual(before)

      // the recorder does see requests: a valid write looks for duplicates, then writes once
      const t1 = await ok<StockTrade>(m.client, TRANSFER, transferT1)
      await expectSavedAs(t1)
      expect(requests[0]).toMatch(/^GET \/api\/stock-trades\?/)
      expect(requests.filter((r) => r.startsWith('POST'))).toEqual(['POST /api/stock-trades'])
    } finally {
      await m.close()
      await closeServer(proxy)
    }
  })

  test('AC9: backend not running → Q286 message with the address, no stack, for all 4 tools; works once it is up, no MCP restart', async () => {
    await scenarioS()
    const port = await freePort()
    const url = `http://localhost:${port}`
    const down = await startMcp(url)
    let proxy: http.Server | undefined
    try {
      const before = await snapshot()
      const calls: [string, Record<string, unknown>][] = [
        [LIST, { accountId: 2 }],
        [BUY, buyB1],
        [SELL, { ...sellBase, shares: 100 }],
        [TRANSFER, transferT1],
        [BUY, { ...buyB1, allowDuplicate: true }], // no duplicate check: the write itself cannot connect
      ]
      for (const [name, args] of calls) {
        const text = await toolError(down.client, name, args)
        expect(text, name).toContain(`Option Manager 后端没有运行（${url} 连不上），请先运行 start.cmd`)
        expect(text, name).not.toMatch(/\n\s+at\s/) // no stack frames
        expect(text, name).not.toMatch(/TypeError|fetch failed|ECONNREFUSED/)
      }
      expect(await snapshot()).toEqual(before)

      // backend becomes reachable at that address (a local pass-through to the e2e backend); same MCP process
      proxy = await startProxy(port)
      const { t1, b1, s1 } = await recordT1B1S1(down.client)
      expect((await listPositions(down.client, { accountId: 2 })).map(remaining)).toEqual([
        [[t1.id, 300, '4314.00'], [b1.id, 100, '750.32']],
      ])
      expect(await restIds(2)).toEqual([t1.id, b1.id, s1.id])
    } finally {
      await down.close()
      if (proxy) await closeServer(proxy)
    }
  })

  test('edge: duplicate check cannot connect → not written; duplicate check refused by the backend → the write reports its own error', async () => {
    await scenarioS()
    const requests: string[] = []
    const port = await freePort()
    let dropGets = true
    const proxy = await startProxy(port, {
      onRequest: (r) => requests.push(r),
      drop: (r) => dropGets && r.startsWith('GET'),
    })
    const m = await startMcp(`http://localhost:${port}`)
    try {
      const before = await snapshot()
      const writes: [string, Record<string, unknown>][] = [[BUY, buyB1], [TRANSFER, transferT1]]
      for (const [name, args] of writes) {
        expect(await toolError(m.client, name, args)).toContain('请先运行 start.cmd')
      }
      expect(requests.length).toBeGreaterThan(0)
      expect(requests.filter((r) => r.startsWith('POST'))).toEqual([])

      dropGets = false
      const bad = errorJson(await toolError(m.client, BUY, { ...buyB1, symbol: 'QR-TV' }))
      expect(bad).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR', path: '/api/stock-trades' })
      expect(bad['details']).toContainEqual({ field: 'symbol', message: '标的只能包含字母、数字和点' })
      expect(requests.filter((r) => r.startsWith('POST'))).toEqual(['POST /api/stock-trades'])
      expect(await snapshot()).toEqual(before)
    } finally {
      await m.close()
      await closeServer(proxy)
    }
  })

  test('edge: duplicate check answered with a 5xx or a malformed response → error, nothing written', async () => {
    await scenarioS()
    const { b1 } = await recordT1B1(mcp.client)
    const requests: string[] = []
    let answer = { status: 500, type: 'application/json', body: '{}' }
    const port = await freePort()
    const proxy = await startProxy(port, {
      onRequest: (r) => requests.push(r),
      reply: (r) => (r.startsWith('GET') ? answer : undefined), // a POST would reach the real backend and be written
    })
    const m = await startMcp(`http://localhost:${port}`)
    try {
      const before = await snapshot()
      const internal = { code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: '/api/stock-trades', details: [] }
      const answers: [typeof answer, string][] = [
        [{ status: 500, type: 'application/json', body: JSON.stringify(internal) }, 'INTERNAL_ERROR'],
        [{ status: 502, type: 'text/html', body: '<html>Bad Gateway</html>' }, '502'],
        [{ status: 200, type: 'application/json', body: '{"unexpected": true}' }, '意外的响应'],
        [{ status: 200, type: 'text/html', body: '<html>another app</html>' }, '意外的响应'],
      ]
      const writes: [string, Record<string, unknown>][] = [
        [BUY, { ...buyB1, tradedAtLocal: '2026-11-12T10:00' }],
        [SELL, { ...sellBase, selectedLots: [{ tradeId: b1.id, shares: 100 }] }],
        [TRANSFER, { ...transferT1, shares: 10 }],
      ]
      for (const [a, expected] of answers) {
        answer = a
        for (const [name, args] of writes) {
          const text = await toolError(m.client, name, args)
          expect(text, name).toContain(expected)
          expect(text, name).not.toMatch(/\n\s+at\s/)
        }
      }
      expect(requests).toHaveLength(answers.length * writes.length) // the checks only
      expect(requests.filter((r) => r.startsWith('POST'))).toEqual([])
      expect(await snapshot()).toEqual(before)
    } finally {
      await m.close()
      await closeServer(proxy)
    }
  })

  test('edge: parameters a write tool does not have are refused, not ignored (lotTradeIds on a sell must not become FIFO)', async () => {
    await scenarioS()
    const { b1 } = await recordT1B1(mcp.client)
    const before = await snapshot()
    const calls: [string, Record<string, unknown>, string][] = [
      [SELL, { ...sellBase, shares: 100, lotTradeIds: [b1.id] }, 'lotTradeIds'],
      [SELL, { ...sellBase, shares: 100, tradeDate: '2026-11-20' }, 'tradeDate'],
      [BUY, { ...buyB1, tradedAtLocal: '2026-11-12T10:00', tradeDate: '2026-11-12' }, 'tradeDate'],
      [TRANSFER, { ...transferT1, shares: 10, tradedAtLocal: '2026-11-05T10:00' }, 'tradedAtLocal'],
    ]
    for (const [name, args, unknown] of calls) {
      const r = await call(mcp.client, name, args)
      expect(r.failed, `${name} with ${unknown}: ${r.text}`).toBe(true)
      expect(r.text, name).toContain(`本工具没有这些参数：${unknown}`)
    }
    expect(await snapshot()).toEqual(before)
  })

  test('edge: lot selection and dates are judged by the backend; selling on the transfer-in day is allowed', async () => {
    await scenarioS()
    const { t1, b1 } = await recordT1B1(mcp.client)
    const sell = { accountId: 2, symbol: SYM, amount: '800.00', tradedAtLocal: '2026-11-23T10:00' }

    const neither = await refused(mcp.client, SELL, sell)
    expect(neither).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR' })
    expect(neither['details']).toContainEqual({ field: 'shares', message: '股数不能为空' })

    const empty = await refused(mcp.client, SELL, { ...sell, selectedLots: [] })
    expect(empty).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR' })
    expect(empty['details']).toContainEqual({ field: 'selectedLots', message: '请至少选择一个批次' })
    // an empty array must not turn into FIFO, even when shares is given
    expect(await refused(mcp.client, SELL, { ...sell, shares: 100, selectedLots: [] })).toMatchObject({
      httpStatus: 400, code: 'VALIDATION_ERROR',
    })

    expect(
      await refused(mcp.client, SELL, { ...sell, selectedLots: [{ tradeId: b1.id, shares: 50 }, { tradeId: b1.id, shares: 50 }] }),
    ).toMatchObject({ httpStatus: 422, code: 'STOCK_LOTS_INVALID', message: '所选批次（买入 2026-11-10 10:00）重复选择' })
    expect(
      await refused(mcp.client, SELL, { ...sell, shares: 300, selectedLots: [{ tradeId: b1.id, shares: 100 }] }),
    ).toMatchObject({ httpStatus: 422, code: 'STOCK_LOTS_INVALID', message: '所选批次合计 100 股，需要 300 股' })
    // B1 did not exist yet when this earlier sell happened
    expect(
      await refused(mcp.client, SELL, {
        ...sell, tradedAtLocal: '2026-11-09T10:00', selectedLots: [{ tradeId: b1.id, shares: 100 }],
      }),
    ).toMatchObject({
      httpStatus: 422, code: 'STOCK_LOTS_INVALID',
      message: '所选批次（买入 2026-11-10 10:00）在成交时间 2026-11-09 10:00 还不存在',
    })

    const negative = await refused(mcp.client, SELL, { ...sell, shares: -100 })
    expect(negative['details']).toContainEqual({ field: 'shares', message: '股数必须是正整数' })
    const futureBuy = await refused(mcp.client, BUY, { ...buyB1, tradedAtLocal: '2026-11-27T15:01' })
    expect(futureBuy['details']).toContainEqual({ field: 'tradedAtLocal', message: '成交时间不能晚于当前时间' })
    const futureTransfer = await refused(mcp.client, TRANSFER, { ...transferT1, shares: 10, tradeDate: '2026-11-28' })
    expect(futureTransfer['details']).toContainEqual({ field: 'tradeDate', message: '日期不能晚于今天' })

    // Q86: the transfer counts from 00:00 of its day
    const sameDay = await ok<StockTrade>(mcp.client, SELL, {
      accountId: 2, symbol: SYM, shares: 100, amount: '1500.00', tradedAtLocal: '2026-11-05T09:30',
    })
    await expectSavedAs(sameDay)
    expect(sameDay).toMatchObject({ lotMode: 'FIFO', soldCost: '1438.00', realizedPnl: '62.00' })
    // one sell over two chosen lots: 2876.00 × 50 ÷ 200 = 719.00, plus all of B1 (1500.65)
    const both = await ok<StockTrade>(mcp.client, SELL, {
      ...sell, selectedLots: [{ tradeId: t1.id, shares: 50 }, { tradeId: b1.id, shares: 200 }],
    })
    await expectSavedAs(both)
    expect(both).toMatchObject({ shares: 250, lotMode: 'SPECIFIED', soldCost: '2219.65', realizedPnl: '-1419.65' })
    expect((await restPositions(2)).map(remaining)).toEqual([[[t1.id, 150, '2157.00']]])
  })

  test('edge: stock covered by a call cannot be sold → COVERAGE_INSUFFICIENT; availableShares shows it beforehand', async () => {
    await scenarioS()
    await ok<StockTrade>(mcp.client, TRANSFER, transferT1)
    await ok(mcp.client, 'record_option_open', {
      accountId: 2, symbol: SYM, expirationDate: '2026-12-18', strike: '16', optionType: 'CALL', action: 'STO', contracts: 2,
      netAmount: '45.00', tradedAtLocal: '2026-11-23T10:00',
    })
    expect((await listPositions(mcp.client, { accountId: 2 }))[0]).toMatchObject({
      shares: 300, coveredShares: 200, availableShares: 100,
    })
    expect(
      await refused(mcp.client, SELL, {
        accountId: 2, symbol: SYM, shares: 101, amount: '1500.00', tradedAtLocal: '2026-11-24T10:00',
      }),
    ).toMatchObject({
      httpStatus: 422, code: 'COVERAGE_INSUFFICIENT',
      message: '卖出 101 股超过可用股数 100 股（持有 300 股，其中 200 股被 call 覆盖），请先平掉对应的 call',
    })
  })

  test('Q305: assigned stock shows as an ASSIGN_BUY lot; a buy with the same numbers is not intercepted', async () => {
    await scenarioS()
    await ok(mcp.client, 'record_option_open', {
      accountId: 2, symbol: SYM, expirationDate: '2026-11-20', strike: '6', optionType: 'PUT', action: 'STO', contracts: 3,
      netAmount: '36.00', tradedAtLocal: '2026-11-10T10:00',
    })
    const asg = await restPost<{ assignment: { stockTradeId: number } }>('/api/option-trades/assignments', 2, {
      symbol: SYM, expirationDate: '2026-11-20', strike: '6', optionType: 'PUT', contracts: 3, assignmentDate: '2026-11-20',
      assignmentFee: '0.00', note: null,
    })
    const a1 = await restGet<StockTrade>(`/api/stock-trades/${asg.assignment.stockTradeId}`, 2)
    expect(a1).toMatchObject({ type: 'ASSIGN_BUY', shares: 300, tradedAtLocal: '2026-11-20T16:00:00' })

    // what the descriptions tell the AI to look for before entering stock
    const positions = await listPositions(mcp.client, { accountId: 2, symbol: SYM })
    expect(positions).toHaveLength(1)
    expect(positions[0]!.lots.map((l) => [l.tradeId, l.type, l.tradedAtLocal, l.remainingShares, l.remainingCost])).toEqual([
      [a1.id, 'ASSIGN_BUY', '2026-11-20T16:00:00', 300, '1800.00'], // FEAT-061: 6 × 300, premium not in the cost
    ])

    // rule 4: only records of the same type are compared (Q305 A: relies on the descriptions)
    const b = await ok<StockTrade>(mcp.client, BUY, {
      accountId: 2, symbol: SYM, shares: 300, amount: a1.amount, tradedAtLocal: '2026-11-20T16:00',
    })
    await expectSavedAs(b)
    expect(await restIds(2)).toEqual([a1.id, b.id])
  })

  test('accounts: positions and records of the two accounts stay separate (Q53); unknown account refused', async () => {
    await scenarioS()
    const t2 = await ok<StockTrade>(mcp.client, TRANSFER, transferT1)
    const t1 = await ok<StockTrade>(mcp.client, TRANSFER, { ...transferT1, accountId: 1, shares: 50, amount: '700.00' })
    expect(t1).toMatchObject({ accountId: 1, accountName: DEFAULT })
    await expectSavedAs(t1, 1)
    expect((await listPositions(mcp.client, { accountId: 1, symbol: SYM })).map(remaining)).toEqual([[[t1.id, 50, '700.00']]])
    expect((await listPositions(mcp.client, { accountId: 2, symbol: SYM })).map(remaining)).toEqual([[[t2.id, 300, '4314.00']]])
    // the other account's lot is refused by the backend
    expect(
      await refused(mcp.client, SELL, {
        accountId: 1, symbol: SYM, selectedLots: [{ tradeId: t2.id, shares: 10 }], amount: '100.00', tradedAtLocal: '2026-11-20T10:00',
      }),
    ).toMatchObject({ httpStatus: 422, code: 'STOCK_LOTS_INVALID', message: `所选批次 #${t2.id} 不是 QRTV 在本账户的股票批次` })
    expect(await refused(mcp.client, TRANSFER, { ...transferT1, accountId: 99 })).toMatchObject({
      httpStatus: 404, code: 'ACCOUNT_NOT_FOUND',
    })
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

/**
 * Pass-through from `port` to this worker's backend. `onRequest` gets "METHOD /path?query" of every request; `drop`
 * cuts the connection instead of forwarding (the client sees a network error); `reply` answers instead of the backend.
 */
async function startProxy(
  port: number,
  opts: {
    onRequest?: (request: string) => void
    drop?: (request: string) => boolean
    reply?: (request: string) => { status: number; type: string; body: string } | undefined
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
