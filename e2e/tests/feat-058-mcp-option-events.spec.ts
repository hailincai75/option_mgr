import { existsSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { Page } from '@playwright/test'
import { BACKEND_URL, e2eBackend, setApiAccount } from '../support/backend'
import { fixNow, nyInstant, setBackendNow } from '../support/clock'
import { expect, test } from '../support/fixtures'
import { apiLegacyTrade } from '../support/trade'

/**
 * FEAT-058 MCP 记录被指派、行权、到期作废（docs/requirements/FEAT-058-mcp-option-events.md，Q312 A / Q313 A / Q314 A；
 * REST: docs/api/FEAT-012.md, FEAT-013.md, FEAT-014.md, FEAT-015.md, FEAT-041.md, FEAT-054.md). Acceptance 8 is covered by the
 * unit tests in mcp/test with a short limit; here with the real 15 seconds and a real server. Acceptance 10 is a manual check
 * by the user.
 *
 * Same set-up as feat-055 / feat-057: each test starts the real MCP server (`node <repo>/mcp/dist/index.js`, stdio) with the
 * official SDK client, OPTIONMGR_API_URL pointed at this worker's e2e backend (18080 + slot, never 8080). No quotes are read.
 * A browser is used only for "same result as the web page".
 * Requires `cd mcp && npm install && npm run build` (mcp/dist/index.js) and the backend boot jar.
 *
 * Scenario S: see scenarioS(). Fictional tickers; clock 2026-12-21 (Monday) 10:00 New York; every option expired on
 * 2026-12-18. Recomputed by hand from the records:
 *   cash   30000 − 2800 − 2200 + 240 + 130 + 60 + 45 − 75 − 90 = 25310; frozen 50×300 + 40×100 = 19000; available 6310
 *   FEAT-061: the option side realizes the covered lots' opening net; the stock side has no premium:
 *   50P×3  option +370, cost 15000 (÷300 = 50.0000); 50P×2, fee 5: option +240, cost 10000 + 5 = 10005 (÷200 = 50.0250)
 *   25C    option +60, proceeds 2500; − 2200 (T2) = +300; − 2800 (T1) = −300
 *   60C    option −75, fee 5: cost 6000 + 5 = 6005 (÷100 = 60.0500); 26P option −90, proceeds 2600; − 2200 (T2) = +400
 */

const here = path.dirname(fileURLToPath(import.meta.url))
// E2E_MCP_ENTRY: another build, e.g. while mcp/dist is in use
const MCP_ENTRY = process.env.E2E_MCP_ENTRY ?? path.resolve(here, '../../mcp/dist/index.js')

const EXP = '2026-12-18'
const NOW = '2026-12-21T10:00'
const SMALL = '小账户'

const ASSIGN = 'record_option_assignment'
const EXERCISE = 'record_option_exercise'
const EXPIRE = 'record_option_expiration'
const OPTIONS = 'list_option_positions'
const STOCKS = 'list_stock_positions'

type Json = Record<string, unknown>
type Contract = { symbol: string; expirationDate: string; strike: string; optionType: 'CALL' | 'PUT' }
const contract = (symbol: string, strike: string, optionType: 'CALL' | 'PUT'): Contract => ({
  symbol, expirationDate: EXP, strike, optionType,
})
const label = (c: Contract): string => `${c.symbol} ${c.expirationDate} ${c.strike} ${c.optionType === 'PUT' ? 'P' : 'C'}`
const P50 = contract('QRTV', '50', 'PUT')
const P40 = contract('QRTV', '40', 'PUT')
const C60 = contract('QRTV', '60', 'CALL')
const C25 = contract('IXQZ', '25', 'CALL')
const P26 = contract('IXQZ', '26', 'PUT')

/** Arguments for account 2, recorded on the expiration date, no fee. */
const asg = (c: Contract, contracts: number, more: Json = {}): Json => ({ accountId: 2, ...c, contracts, assignmentDate: EXP, ...more })
const exr = (c: Contract, contracts: number, more: Json = {}): Json => ({ accountId: 2, ...c, contracts, exerciseDate: EXP, ...more })
const expire = (items: [Contract, number][], accountId = 2): Json => ({
  accountId, positions: items.map(([c, contracts]) => ({ ...c, contracts })),
})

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
  const client = new Client({ name: 'feat-058-e2e', version: '0.0.1' })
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

// ------------------------------------------------------------------------------------------------ REST (seed, cross-check)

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

async function restGet<T>(p: string, account = 2): Promise<T> {
  const r = await rest<T>(p, account)
  expect(r.status, `GET ${p}: ${JSON.stringify(r.body)}`).toBe(200)
  return r.body
}

async function deleteTrade(id: number): Promise<void> {
  expect((await rest(`/api/option-trades/${id}`, 2, { method: 'DELETE' })).status).toBe(204)
}

async function newAccount(name: string, deposit: string): Promise<number> {
  const { id } = await restPost<{ id: number }>('/api/accounts', null, { name, brokerNote: null })
  await restPost('/api/cash/transfers', id, {
    type: 'DEPOSIT', amount: deposit, occurredAtLocal: '2026-11-02T10:00', remark: null,
  })
  return id
}

/** Opens a position through REST; returns the trade id. */
async function open(
  c: Contract, action: 'STO' | 'BTO', contracts: number, netAmount: string, tradedAtLocal: string, account = 2,
): Promise<number> {
  const t = await restPost<{ id: number }>('/api/option-trades', account, {
    ...c, action, contracts, netAmount, tradedAtLocal, multiplier: 100, note: null,
  })
  return t.id
}

async function buyStock(symbol: string, shares: number, amount: string, tradedAtLocal: string): Promise<number> {
  const t = await restPost<{ id: number }>('/api/stock-trades', 2, {
    type: 'BUY', symbol, shares, amount, tradedAtLocal, note: null,
  })
  return t.id
}

interface Seed {
  T1: number
  T2: number
  P1: number
  P2: number
}

/** Scenario S of the requirement; `now` = New York local time of the backend clock. */
async function scenarioS(now = NOW): Promise<Seed> {
  await setBackendNow(nyInstant(now))
  expect(await newAccount(SMALL, '30000.00')).toBe(2)
  const T1 = await buyStock('IXQZ', 100, '2800.00', '2026-11-03T10:00')
  const T2 = await buyStock('IXQZ', 100, '2200.00', '2026-11-04T10:00')
  const P1 = await open(P50, 'STO', 2, '240.00', '2026-11-10T10:00')
  const P2 = await open(P50, 'STO', 1, '130.00', '2026-11-11T10:00')
  await open(C25, 'STO', 1, '60.00', '2026-11-12T10:00')
  await open(P40, 'STO', 1, '45.00', '2026-11-13T10:00')
  await open(C60, 'BTO', 1, '75.00', '2026-11-16T10:00')
  await open(P26, 'BTO', 1, '90.00', '2026-11-17T10:00')
  expect(await cash()).toBe('25310.00 / 19000.00 / 6310.00')
  return { T1, T2, P1, P2 }
}

/** "total / frozen / available" */
async function cash(account = 2): Promise<string> {
  const s = await restGet<{ totalCash: string; frozenCash: string; availableCash: string }>('/api/cash/summary', account)
  return `${s.totalCash} / ${s.frozenCash} / ${s.availableCash}`
}

type StockSide = Json & { stockTradeId: number; soldLots: { tradeId: number; shares: number; cost: string }[] | null }
interface Trade {
  id: number
  action: string
  contracts: number
  contractLabel: string
  tradedAtLocal: string
  cashChange: string
  frozenChange: string
  realizedPnl: string
  coveredLots: { tradeId: number }[]
  assignment: StockSide | null
  exercise: StockSide | null
}
interface Batch {
  count: number
  realizedPnlTotal: string
  frozenChangeTotal: string
  expirations: Trade[]
}

/** "action contracts label" of the account's ASG / EXR / EXP records, oldest first. */
async function events(account = 2): Promise<string[]> {
  const { items } = await restGet<{ items: Trade[] }>('/api/option-trades?page=1&size=100', account)
  return items
    .filter((t) => ['ASG', 'EXR', 'EXP'].includes(t.action))
    .sort((a, b) => a.id - b.id)
    .map((t) => `${t.action} ${t.contracts} ${t.contractLabel}`)
}

/** Rule 9: the tool returns the backend's full record, i.e. exactly what the web page reads for the same id. */
async function expectSavedAs(t: Trade, account = 2): Promise<void> {
  expect(t).toEqual(await restGet(`/api/option-trades/${t.id}`, account))
}

/** [tradeId, shares, cost] of the delivered stock lots. */
const soldLots = (o: StockSide | null): unknown[][] => (o?.soldLots ?? []).map((l) => [l.tradeId, l.shares, l.cost])

/** Everything the three tools could change, in the given accounts. */
async function snapshot(accounts: number[]): Promise<Json> {
  const paths = [
    '/api/option-trades?page=1&size=100', '/api/option-positions', '/api/stock-trades?page=1&size=100', '/api/stock-positions',
    '/api/cash/summary', '/api/cash/ledger?page=1&size=100', '/api/closed-trades?page=1&size=100',
  ]
  const out: Json = {}
  for (const a of accounts) for (const p of paths) out[`${a} ${p}`] = await restGet(p, a)
  return out
}

/** Runs a call that must be refused and checks nothing was written. Returns the failure JSON. */
async function refused(client: Client, name: string, args: Json, accounts = [1, 2]): Promise<Json> {
  const before = await snapshot(accounts)
  const text = await toolError(client, name, args)
  expect(await snapshot(accounts), `${name} was refused but changed data`).toEqual(before)
  return errorJson(text)
}

async function refusedAsDuplicate(
  client: Client, name: string, args: Json, existing: { id: number; date: string }, accounts = [1, 2],
): Promise<void> {
  const e = await refused(client, name, args, accounts)
  expect(e).toMatchObject({ code: 'DUPLICATE_SUSPECTED', existingTradeIds: [existing.id] })
  expect(JSON.stringify(e)).toContain(existing.date)
}

/** [contractLabel, code, message] of each item of BATCH_EXPIRATION_REJECTED. */
const failures = (e: Json): unknown[][] => (e['failures'] as Json[]).map((f) => [f['contractLabel'], f['code'], f['message']])

type Row = Json & { contractLabel: string; lots: Json[] }

async function optionRow(client: Client, c: Contract): Promise<Row> {
  const row = (await ok<Row[]>(client, OPTIONS, { accountId: 2, symbol: c.symbol })).find((r) => r.contractLabel === label(c))
  if (!row) throw new Error(`no position ${label(c)}`)
  return row
}

/** Lots left of a stock in account 2, through the MCP tool: [tradeId, type, remainingShares, remainingCost]. */
async function stockLots(client: Client, symbol: string): Promise<unknown[][]> {
  const rows = await ok<{ lots: Json[] }[]>(client, STOCKS, { accountId: 2, symbol })
  return rows.flatMap((p) => p.lots.map((l) => [l['tradeId'], l['type'], l['remainingShares'], l['remainingCost']]))
}

const OLD_FIELDS = [
  'symbol', 'expirationDate', 'strike', 'optionType', 'contractLabel', 'multiplier', 'direction', 'contracts', 'closeAction',
  'closable', 'allowedCloseContracts', 'openingNetTotal', 'frozenCash', 'dte', 'expirationStatus', 'daysPastExpiration',
  'remainingTradingDays', 'expiresOnAdhocClosure',
]
const NEW_FIELDS = [
  'expiryPending', 'expirable', 'expiryContracts', 'assignable', 'assignChoices', 'assignmentDateMax', 'exercisable',
  'exerciseChoices', 'exerciseDateMax',
]
const LOT_FIELDS = [
  'tradeId', 'action', 'tradedAtLocal', 'remainingContracts', 'remainingNetAmount', 'remainingFrozen', 'closeDefault', 'note',
]

/** The listed fields of `o`. A missing field fails here instead of vanishing on both sides of a comparison. */
function pick(o: Json, keys: readonly string[]): Json {
  const missing = keys.filter((k) => !(k in o))
  if (missing.length > 0) throw new Error(`fields missing: ${missing.join(', ')} in ${JSON.stringify(o)}`)
  return Object.fromEntries(keys.map((k) => [k, o[k]]))
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-058 MCP assignment, exercise, expiration', () => {
  let mcp: McpHandle

  test.beforeEach(async () => {
    mcp = await startMcp(BACKEND_URL)
  })

  test.afterEach(async () => {
    await mcp?.close()
  })

  test('AC1: list_option_positions returns what can be recorded, as the backend says it; the old fields are unchanged', async () => {
    const { P1, P2 } = await scenarioS()
    const p50 = await optionRow(mcp.client, P50)
    expect(p50).toMatchObject({
      direction: 'SHORT', contracts: 3, closeAction: 'BTC', closable: false, allowedCloseContracts: [2, 3],
      openingNetTotal: '370.00', frozenCash: '15000.00', expirationStatus: 'EXPIRED', daysPastExpiration: 3,
      expiryPending: false, expirable: true, expiryContracts: 3, assignable: true,
      assignChoices: [{ contracts: 2, shares: 200 }, { contracts: 3, shares: 300 }], assignmentDateMax: EXP,
      exercisable: false, exerciseChoices: [], exerciseDateMax: null,
    })
    expect(p50.lots.map((l) => [l['tradeId'], l['remainingContracts']])).toEqual([[P1, 2], [P2, 1]])
    const one = [{ contracts: 1, shares: 100 }]
    expect(await optionRow(mcp.client, C60)).toMatchObject({
      direction: 'LONG', expirable: true, expiryContracts: 1, assignable: false, assignChoices: [], assignmentDateMax: null,
      exercisable: true, exerciseChoices: one, exerciseDateMax: EXP,
    })
    expect(await optionRow(mcp.client, C25)).toMatchObject({ assignable: true, assignChoices: one, exercisable: false })
    expect(await optionRow(mcp.client, P26)).toMatchObject({ assignable: false, exercisable: true, exerciseChoices: one })

    // all five rows, every field: the values of the endpoint the positions page reads, in its order
    const rows = await ok<Row[]>(mcp.client, OPTIONS, { accountId: 2 })
    expect(rows.map((r) => r.contractLabel)).toEqual([C25, P26, P40, P50, C60].map(label))
    const { positions } = await restGet<{ positions: Row[] }>('/api/option-positions')
    const view = (r: Row): Json => ({ ...pick(r, [...OLD_FIELDS, ...NEW_FIELDS]), lots: r.lots.map((l) => pick(l, LOT_FIELDS)) })
    expect(rows.map(view)).toEqual(positions.map(view))
  })

  test('AC1: on the expiration day — 15:59, 16:00 (pending, assignable today), 17:30 (expirable)', async () => {
    await scenarioS(`${EXP}T15:59`)
    expect(await optionRow(mcp.client, P50)).toMatchObject({
      closable: true, expiryPending: false, expirable: false, assignable: true, assignmentDateMax: '2026-12-17',
    })
    await setBackendNow(nyInstant(`${EXP}T16:00`))
    expect(await optionRow(mcp.client, P50)).toMatchObject({
      closable: false, expiryPending: true, expirable: false, assignable: true, assignmentDateMax: EXP,
    })
    await setBackendNow(nyInstant(`${EXP}T17:30`))
    expect(await optionRow(mcp.client, P50)).toMatchObject({
      closable: false, expiryPending: false, expirable: true, assignable: true, assignmentDateMax: EXP,
    })
  })

  test('AC2: 3 puts assigned → 300 shares for 15000.00, cash −15000.00, 15000.00 released', async () => {
    const { P1, P2 } = await scenarioS()
    const t = await ok<Trade>(mcp.client, ASSIGN, asg(P50, 3, { note: 'mcp 备注' }))
    expect(t).toMatchObject({
      accountId: 2, accountName: SMALL, action: 'ASG', contracts: 3, contractLabel: label(P50), note: 'mcp 备注',
      tradedAtLocal: `${EXP}T16:00:00`, cashChange: '-15000.00', frozenChange: '-15000.00', realizedPnl: '370.00',
      assignment: {
        assignmentDate: EXP, assignmentFee: '0.00', premium: '370.00', shares: 300, stockCost: '15000.00',
        stockCostPerShare: '50.0000', lotMode: null,
      },
    })
    expect(t.coveredLots.map((l) => l.tradeId)).toEqual([P1, P2])
    await expectSavedAs(t)
    expect(await cash()).toBe('10310.00 / 4000.00 / 6310.00')
    expect(await stockLots(mcp.client, 'QRTV')).toEqual([[t.assignment!.stockTradeId, 'ASSIGN_BUY', 300, '15000.00']])
    expect(await events()).toEqual([`ASG 3 ${label(P50)}`])
    expect(await cash(1)).toBe('0.00 / 0.00 / 0.00')
  })

  test('AC2: 2 puts assigned early with a fee → 10005.00; the remaining 1 expired → +130.00', async () => {
    const { P1, P2 } = await scenarioS()
    const t = await ok<Trade>(mcp.client, ASSIGN, asg(P50, 2, { assignmentDate: '2026-12-16', assignmentFee: '5.00' }))
    expect(t).toMatchObject({
      tradedAtLocal: '2026-12-16T16:00:00', cashChange: '-10005.00', frozenChange: '-10000.00', realizedPnl: '240.00',
      assignment: {
        assignmentDate: '2026-12-16', assignmentFee: '5.00', premium: '240.00', shares: 200, stockCost: '10005.00',
        stockCostPerShare: '50.0250',
      },
    })
    expect(t.coveredLots.map((l) => l.tradeId)).toEqual([P1])
    await expectSavedAs(t)
    expect(await cash()).toBe('15305.00 / 9000.00 / 6305.00')

    // what the AI reads before recording the rest
    expect(await optionRow(mcp.client, P50)).toMatchObject({ expiryContracts: 1, assignChoices: [{ contracts: 1, shares: 100 }] })
    const b = await ok<Batch>(mcp.client, EXPIRE, expire([[P50, 1]]))
    expect(b).toMatchObject({ count: 1, realizedPnlTotal: '130.00', frozenChangeTotal: '-5000.00' })
    expect(b.expirations.map((e) => [e.action, e.contracts, e.realizedPnl, e.coveredLots.map((l) => l.tradeId)])).toEqual([
      ['EXP', 1, '130.00', [P2]],
    ])
    await expectSavedAs(b.expirations[0]!)
    expect(await cash()).toBe('15305.00 / 4000.00 / 11305.00')
    expect(await events()).toEqual([`ASG 2 ${label(P50)}`, `EXP 1 ${label(P50)}`])
  })

  test('AC3: call assigned, the chosen lot T2 delivered → proceeds 2500.00, stock P&L 300.00', async () => {
    const { T1, T2 } = await scenarioS()
    const t = await ok<Trade>(mcp.client, ASSIGN, asg(C25, 1, { selectedLots: [{ tradeId: T2, shares: 100 }] }))
    expect(t).toMatchObject({
      action: 'ASG', cashChange: '2500.00', frozenChange: '0.00', realizedPnl: '60.00',
      assignment: {
        premium: '60.00', shares: 100, proceeds: '2500.00', soldCost: '2200.00', stockRealizedPnl: '300.00', lotMode: 'SPECIFIED',
      },
    })
    expect(soldLots(t.assignment)).toEqual([[T2, 100, '2200.00']])
    await expectSavedAs(t)
    expect(await cash()).toBe('27810.00 / 19000.00 / 8810.00')
    expect(await stockLots(mcp.client, 'IXQZ')).toEqual([[T1, 'BUY', 100, '2800.00']])
  })

  test('AC3: call assigned without selectedLots → FIFO, T1 delivered, stock P&L −300.00', async () => {
    const { T1, T2 } = await scenarioS()
    const t = await ok<Trade>(mcp.client, ASSIGN, asg(C25, 1))
    expect(t).toMatchObject({
      cashChange: '2500.00',
      assignment: { proceeds: '2500.00', soldCost: '2800.00', stockRealizedPnl: '-300.00', lotMode: 'FIFO' },
    })
    expect(soldLots(t.assignment)).toEqual([[T1, 100, '2800.00']])
    await expectSavedAs(t)
    expect(await stockLots(mcp.client, 'IXQZ')).toEqual([[T2, 'BUY', 100, '2200.00']])
  })

  test('AC4: call exercised with a fee → 100 shares for 6005.00', async () => {
    await scenarioS()
    const t = await ok<Trade>(mcp.client, EXERCISE, exr(C60, 1, { exerciseFee: '5.00' }))
    expect(t).toMatchObject({
      action: 'EXR', tradedAtLocal: `${EXP}T16:00:00`, cashChange: '-6005.00', frozenChange: '0.00', realizedPnl: '-75.00',
      exercise: {
        exerciseDate: EXP, exerciseFee: '5.00', premium: '75.00', shares: 100, stockCost: '6005.00', stockCostPerShare: '60.0500',
        lotMode: null,
      },
    })
    await expectSavedAs(t)
    expect(await cash()).toBe('19305.00 / 19000.00 / 305.00')
    expect(await stockLots(mcp.client, 'QRTV')).toEqual([[t.exercise!.stockTradeId, 'EXERCISE_BUY', 100, '6005.00']])
  })

  test('AC4: put exercised, the chosen lot T2 delivered → proceeds 2600.00, stock P&L 400.00', async () => {
    const { T1, T2 } = await scenarioS()
    const t = await ok<Trade>(mcp.client, EXERCISE, exr(P26, 1, { selectedLots: [{ tradeId: T2, shares: 100 }] }))
    expect(t).toMatchObject({
      action: 'EXR', cashChange: '2600.00', frozenChange: '0.00', realizedPnl: '-90.00',
      exercise: {
        exerciseFee: '0.00', premium: '90.00', proceeds: '2600.00', soldCost: '2200.00', stockRealizedPnl: '400.00',
        lotMode: 'SPECIFIED',
      },
    })
    expect(soldLots(t.exercise)).toEqual([[T2, 100, '2200.00']])
    await expectSavedAs(t)
    expect(await cash()).toBe('27910.00 / 19000.00 / 8910.00')
    expect(await stockLots(mcp.client, 'IXQZ')).toEqual([[T1, 'BUY', 100, '2800.00']])
  })

  test('AC5: one wrong item → nothing saved, only its reason; two items saved together; again → both refused', async () => {
    await scenarioS()
    const e = await refused(mcp.client, EXPIRE, expire([[P40, 1], [P50, 2]]))
    expect(e).toMatchObject({
      httpStatus: 422, status: 422, code: 'BATCH_EXPIRATION_REJECTED', message: '有 1 个持仓不能作废，整批未保存',
    })
    expect(e['failures']).toEqual([
      { index: 1, ...P50, contractLabel: label(P50), code: 'POSITION_CHANGED', message: '持仓已变化（当前 3 张），请刷新后重试' },
    ])
    expect(await optionRow(mcp.client, P40)).toMatchObject({ contracts: 1 })
    expect(await cash()).toBe('25310.00 / 19000.00 / 6310.00')

    const args = expire([[P40, 1], [C60, 1]])
    const b = await ok<Batch>(mcp.client, EXPIRE, args)
    expect(b).toMatchObject({ count: 2, realizedPnlTotal: '-30.00', frozenChangeTotal: '-4000.00' })
    expect(b.expirations.map((x) => [x.contractLabel, x.realizedPnl, x.cashChange, x.frozenChange, x.tradedAtLocal])).toEqual([
      [label(P40), '45.00', '0.00', '-4000.00', `${EXP}T16:00:00`],
      [label(C60), '-75.00', '0.00', '0.00', `${EXP}T16:00:00`],
    ])
    for (const x of b.expirations) await expectSavedAs(x)
    expect(await cash()).toBe('25310.00 / 15000.00 / 10310.00')

    const again = await refused(mcp.client, EXPIRE, args)
    expect(again).toMatchObject({ httpStatus: 422, code: 'BATCH_EXPIRATION_REJECTED' })
    expect(failures(again)).toEqual(
      [P40, C60].map((c) => [label(c), 'NO_POSITION_TO_EXPIRE', `该合约（${label(c)}）没有持仓，无法作废`]),
    )
    expect(await events()).toEqual([`EXP 1 ${label(P40)}`, `EXP 1 ${label(C60)}`])
  })

  test('AC6: too early on the expiration day — assignment / exercise before 16:00, expiration before 17:30; allowed at the minute', async () => {
    await scenarioS(`${EXP}T15:59`)
    expect(await refused(mcp.client, ASSIGN, asg(P50, 3))).toMatchObject({
      httpStatus: 422, code: 'ASSIGNMENT_DATE_INVALID', message: '指派日期为今天时，美东 16:00 之后才能记录',
    })
    expect(await refused(mcp.client, EXERCISE, exr(C60, 1))).toMatchObject({
      httpStatus: 422, code: 'EXERCISE_DATE_INVALID', message: '行权日期为今天时，美东 16:00 之后才能记录',
    })
    await setBackendNow(nyInstant(`${EXP}T16:00`))
    await expectSavedAs(await ok<Trade>(mcp.client, ASSIGN, asg(P50, 3)))

    await setBackendNow(nyInstant(`${EXP}T17:29`))
    const e = await refused(mcp.client, EXPIRE, expire([[P40, 1]]))
    expect(e).toMatchObject({ httpStatus: 422, code: 'BATCH_EXPIRATION_REJECTED' })
    expect(failures(e)).toEqual([[label(P40), 'EXPIRY_TOO_EARLY', '到期日（2026-12-18）美东 17:30 起才能作废']])
    await setBackendNow(nyInstant(`${EXP}T17:30`))
    expect(await ok<Batch>(mcp.client, EXPIRE, expire([[P40, 1]]))).toMatchObject({ count: 1, realizedPnlTotal: '45.00' })
  })

  test('AC6: date, direction, whole lots and stock lots refused by the backend, passed through, nothing written', async () => {
    const { T2 } = await scenarioS()
    const cases: [string, Json, string, string][] = [
      [ASSIGN, asg(P50, 3, { assignmentDate: '2026-12-19' }), 'ASSIGNMENT_DATE_INVALID', '指派日期不能晚于到期日（2026-12-18）'],
      [EXERCISE, exr(C60, 1, { exerciseDate: '2026-12-19' }), 'EXERCISE_DATE_INVALID', '行权日期不能晚于到期日（2026-12-18）'],
      [ASSIGN, asg(C60, 1), 'ASSIGN_LONG_POSITION', '多头持仓不能被指派（主动行权见 FEAT-014）'],
      [EXERCISE, exr(P50, 3), 'EXERCISE_SHORT_POSITION', '空头持仓不能行权（被行权请用"被指派"）'],
      [ASSIGN, asg(P50, 1), 'CLOSE_NOT_WHOLE_LOTS', '必须一次被指派整笔开仓：最早一笔是 2 张，可为 2 张或 3 张'],
      [ASSIGN, asg(P50, 4), 'CLOSE_EXCEEDS_POSITION', '被指派 4 张超过当时持仓 3 张'],
      [
        ASSIGN, asg(C25, 1, { selectedLots: [{ tradeId: T2, shares: 50 }] }),
        'STOCK_LOTS_INVALID', '所选批次合计 50 股，需要 100 股',
      ],
    ]
    for (const [name, args, code, message] of cases) {
      expect(await refused(mcp.client, name, args), code).toMatchObject({
        httpStatus: 422, status: 422, code, message,
        path: name === ASSIGN ? '/api/option-trades/assignments' : '/api/option-trades/exercises',
      })
    }
    expect(await events()).toEqual([])
    expect(await cash()).toBe('25310.00 / 19000.00 / 6310.00')
  })

  test('AC7: the same assignment again, also with another date → DUPLICATE_SUSPECTED; allowDuplicate records the second lot', async () => {
    await scenarioS()
    expect(await newAccount('第三账户', '10000.00')).toBe(3)
    const P45 = contract('QRTV', '45', 'PUT')
    await open(P45, 'STO', 1, '40.00', '2026-11-10T10:00', 3)
    await open(P45, 'STO', 1, '42.00', '2026-11-11T10:00', 3)
    const args = { accountId: 3, ...P45, contracts: 1, assignmentDate: '2026-12-16' }
    const g1 = await ok<Trade>(mcp.client, ASSIGN, args)
    await expectSavedAs(g1, 3)
    expect(await cash(3)).toBe('5582.00 / 4500.00 / 1082.00')

    const existing = { id: g1.id, date: '2026-12-16' }
    const second = { ...args, assignmentDate: '2026-12-17' }
    await refusedAsDuplicate(mcp.client, ASSIGN, args, existing, [2, 3])
    await refusedAsDuplicate(mcp.client, ASSIGN, second, existing, [2, 3])
    // Q313: fee, note and the way the contract is written do not make it another record
    await refusedAsDuplicate(
      mcp.client, ASSIGN, { ...second, symbol: 'qrtv', strike: '45.00', assignmentFee: '5.00', note: '另一个备注' }, existing, [2, 3],
    )
    expect(await cash(3)).toBe('5582.00 / 4500.00 / 1082.00')

    const g2 = await ok<Trade>(mcp.client, ASSIGN, { ...second, allowDuplicate: true })
    await expectSavedAs(g2, 3)
    expect(g2.assignment).toMatchObject({ assignmentDate: '2026-12-17', premium: '42.00', stockCost: '4500.00' })
    expect(await cash(3)).toBe('1082.00 / 0.00 / 1082.00')
    const [stock] = await ok<Json[]>(mcp.client, STOCKS, { accountId: 3, symbol: 'QRTV' })
    expect(stock).toMatchObject({ shares: 200, totalCost: '9000.00' })
    expect(await events(3)).toEqual([`ASG 1 ${label(P45)}`, `ASG 1 ${label(P45)}`])
    expect(await events(2)).toEqual([])
  })

  test('Q313: also for exercises, and whatever the stock lots; another number of contracts or account, or a deleted record, is no duplicate', async () => {
    const { T1, T2 } = await scenarioS()
    const a = await ok<Trade>(mcp.client, ASSIGN, asg(C25, 1, { selectedLots: [{ tradeId: T2, shares: 100 }] }))
    await refusedAsDuplicate(mcp.client, ASSIGN, asg(C25, 1, { selectedLots: [{ tradeId: T1, shares: 100 }] }), { id: a.id, date: EXP })
    await refusedAsDuplicate(mcp.client, ASSIGN, asg(C25, 1), { id: a.id, date: EXP })
    const x = await ok<Trade>(mcp.client, EXERCISE, exr(C60, 1))
    await refusedAsDuplicate(mcp.client, EXERCISE, exr(C60, 1, { exerciseDate: '2026-12-16', exerciseFee: '5.00' }), { id: x.id, date: EXP })
    // with allowDuplicate the backend still has the last word
    expect(await refused(mcp.client, EXERCISE, exr(C60, 1, { allowDuplicate: true }))).toMatchObject({
      httpStatus: 422, code: 'NO_POSITION_TO_EXERCISE',
    })

    // 50P in two steps, 2 and then 1 contract: no allowDuplicate needed
    await ok<Trade>(mcp.client, ASSIGN, asg(P50, 2))
    const last = await ok<Trade>(mcp.client, ASSIGN, asg(P50, 1))
    // the same contract and number of contracts in another account
    expect(await newAccount('第三账户', '30000.00')).toBe(3)
    await open(P50, 'STO', 1, '130.00', '2026-11-10T10:00', 3)
    await expectSavedAs(await ok<Trade>(mcp.client, ASSIGN, { ...asg(P50, 1), accountId: 3 }), 3)

    // deleted (on the web page) and recorded again
    await deleteTrade(last.id)
    await expectSavedAs(await ok<Trade>(mcp.client, ASSIGN, asg(P50, 1)))
    expect(await events()).toEqual([
      `ASG 1 ${label(C25)}`, `EXR 1 ${label(C60)}`, `ASG 2 ${label(P50)}`, `ASG 1 ${label(P50)}`,
    ])
  })

  test('AC8: not running → Q286; write answered with 500 or cut off → "maybe recorded, check first", sent once; duplicate check 500 → no write', async () => {
    await scenarioS()
    const writes: [string, Json][] = [[ASSIGN, asg(P50, 3)], [EXERCISE, exr(C60, 1)], [EXPIRE, expire([[P40, 1]])]]
    const before = await snapshot([2])
    const requests: string[] = []
    let failing: 'POST' | 'GET' = 'POST'
    let cut = false
    const port = await freePort()
    const url = `http://localhost:${port}`
    const m = await startMcp(url)
    let proxy: http.Server | undefined
    try {
      for (const [name, args] of writes) {
        const text = await toolError(m.client, name, args)
        expect(text, name).toContain(`Option Manager 后端没有运行（${url} 连不上），请先运行 start.cmd`)
        expect(text, name).not.toMatch(/\n\s+at\s|TypeError|fetch failed|ECONNREFUSED/)
      }

      const body = JSON.stringify({ code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: '/', details: [] })
      proxy = await startProxy(port, {
        onRequest: (r) => requests.push(r),
        drop: (r) => cut && r.startsWith(failing),
        reply: (r) => (r.startsWith(failing) ? { status: 500, type: 'application/json', body } : undefined),
      })
      for (cut of [false, true]) {
        for (const [name, args] of writes) {
          requests.length = 0
          const text = await toolError(m.client, name, args)
          for (const part of ['可能已经记入', '不要直接重试', OPTIONS, STOCKS]) expect(text, `${name}, cut ${cut}`).toContain(part)
          expect(requests.filter((r) => r.startsWith('POST')), `${name}, cut ${cut}`).toHaveLength(1)
        }
      }

      failing = 'GET'
      cut = false
      requests.length = 0
      for (const [name, args] of writes.slice(0, 2)) {
        const text = await toolError(m.client, name, args)
        expect(text, name).toContain('INTERNAL_ERROR')
        expect(text, `${name}: no write was sent`).not.toContain('可能已经记入')
      }
      expect(requests.length).toBeGreaterThan(0)
      expect(requests.filter((r) => !r.startsWith('GET'))).toEqual([])
      expect(await snapshot([2])).toEqual(before)
    } finally {
      await m.close()
      if (proxy) await closeServer(proxy)
    }
  })

  test('AC8: no answer for 15 seconds (the real limit) → the writes say "maybe recorded", sent once; the duplicate checks send no write', async () => {
    await scenarioS()
    const before = await snapshot([2])
    /** A server that never answers `method`; every other request gets an empty list. */
    const hanging = async (method: string): Promise<{ url: string; server: http.Server; requests: string[] }> => {
      const requests: string[] = []
      const server = http.createServer((req, res) => {
        requests.push(`${req.method} ${(req.url ?? '').split('?')[0]}`)
        if (req.method === method) return
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ items: [], page: 1, size: 100, totalItems: 0, totalPages: 0 }))
      })
      const port = await freePort()
      await new Promise<void>((r) => server.listen(port, () => r()))
      return { url: `http://localhost:${port}`, server, requests }
    }
    const post = await hanging('POST')
    const get = await hanging('GET')
    const mPost = await startMcp(post.url)
    const mGet = await startMcp(get.url)
    const timed = async (client: Client, name: string, args: Json): Promise<string> => {
      const start = Date.now()
      const text = await toolError(client, name, args)
      const seconds = (Date.now() - start) / 1000
      expect(seconds, name).toBeGreaterThan(14.5)
      expect(seconds, name).toBeLessThan(20)
      expect(text, name).toContain('超时')
      return text
    }
    try {
      const writes: [string, Json][] = [[ASSIGN, asg(P50, 3)], [EXERCISE, exr(C60, 1)], [EXPIRE, expire([[P40, 1]])]]
      const [a, x, e, dupA, dupX] = await Promise.all([
        ...writes.map(([name, args]) => timed(mPost.client, name, args)),
        ...writes.slice(0, 2).map(([name, args]) => timed(mGet.client, name, args)),
      ])
      for (const text of [a, x, e]) {
        for (const part of ['可能已经记入', '不要直接重试', OPTIONS, STOCKS]) expect(text).toContain(part)
      }
      for (const text of [dupA, dupX]) expect(text).not.toContain('可能已经记入')
      expect(post.requests.filter((r) => r.startsWith('POST')).sort()).toEqual([
        'POST /api/option-trades/assignments', 'POST /api/option-trades/exercises', 'POST /api/option-trades/expirations/batch',
      ])
      expect(get.requests).toEqual(['GET /api/option-trades', 'GET /api/option-trades'])
      expect(await snapshot([2])).toEqual(before)
    } finally {
      await mPost.close()
      await mGet.close()
      await closeServer(post.server)
      await closeServer(get.server)
    }
  })

  test('AC9: 26 tools (4 more since FEAT-060, 1 since FEAT-070, 3 since FEAT-071, 4 since FEAT-072); the parameters of the 3 new ones; the old 11 keep theirs', async () => {
    const { tools } = await mcp.client.listTools()
    interface Prop {
      type?: string
      enum?: string[]
      items?: { required?: string[]; properties?: Record<string, Prop> }
    }
    const schema = (name: string): { required: string[]; props: Record<string, Prop> } => {
      const s = tools.find((t) => t.name === name)!.inputSchema as { required?: string[]; properties?: Record<string, Prop> }
      return { required: [...(s.required ?? [])].sort(), props: s.properties ?? {} }
    }
    const types = (props: Record<string, Prop> = {}): Record<string, string | undefined> =>
      Object.fromEntries(Object.entries(props).map(([k, v]) => [k, v.type]))

    // names only: types, required and enums of these are checked in feat-053 / 055 / 056 / 057
    const contractNames = ['symbol', 'expirationDate', 'strike', 'optionType']
    const old: Record<string, string[]> = {
      list_accounts: [],
      list_option_positions: ['accountId', 'symbol'],
      record_option_open: [
        'accountId', ...contractNames, 'action', 'contracts', 'netAmount', 'tradedAtLocal', 'multiplier', 'note', 'allowDuplicate',
      ],
      record_option_close: [
        'accountId', ...contractNames, 'action', 'lotTradeIds', 'contracts', 'netAmount', 'tradedAtLocal', 'note', 'allowDuplicate',
      ],
      list_stock_positions: ['accountId', 'symbol'],
      record_stock_buy: ['accountId', 'symbol', 'shares', 'amount', 'tradedAtLocal', 'note', 'allowDuplicate'],
      record_stock_sell: ['accountId', 'symbol', 'selectedLots', 'shares', 'amount', 'tradedAtLocal', 'note', 'allowDuplicate'],
      record_stock_transfer_in: ['accountId', 'symbol', 'shares', 'amount', 'tradeDate', 'note', 'allowDuplicate'],
      refresh_quotes: [],
      get_unrealized_pnl: ['accountId'],
      get_period_pnl: ['accountId'],
    }
    expect(tools.map((t) => t.name).sort()).toEqual([...Object.keys(old), ASSIGN, EXERCISE, EXPIRE,
      'preview_stock_split', 'record_stock_split', 'record_fractional_cash', 'set_adjusted_option_cash',
      'record_cash_income', 'get_expiration_alerts', 'list_roll_chains', 'get_account_performance',
      'list_trades', 'list_closed_trades', 'get_cash_ledger', 'get_pnl_by_symbol'].sort())
    expect(tools).toHaveLength(26) // FEAT-060 added 4 (feat-060-mcp-stock-split.spec.ts), FEAT-070 one, FEAT-071 three, FEAT-072 four
    for (const [name, params] of Object.entries(old)) {
      expect(Object.keys(schema(name).props).sort(), name).toEqual([...params].sort())
    }

    const contractTypes = { symbol: 'string', expirationDate: 'string', strike: 'string', optionType: 'string' }
    for (const [name, date, fee] of [
      [ASSIGN, 'assignmentDate', 'assignmentFee'],
      [EXERCISE, 'exerciseDate', 'exerciseFee'],
    ] as const) {
      const s = schema(name)
      expect(types(s.props), name).toEqual({
        accountId: 'integer', ...contractTypes, contracts: 'integer', [date]: 'string', [fee]: 'string', selectedLots: 'array',
        note: 'string', allowDuplicate: 'boolean',
      })
      expect(s.required, name).toEqual(['accountId', ...contractNames, 'contracts', date].sort())
      expect([...(s.props['optionType']?.enum ?? [])].sort(), name).toEqual(['CALL', 'PUT'])
      const lot = s.props['selectedLots']?.items
      expect(types(lot?.properties), name).toEqual({ tradeId: 'integer', shares: 'integer' })
      expect([...(lot?.required ?? [])].sort(), name).toEqual(['shares', 'tradeId'])
    }
    const e = schema(EXPIRE)
    expect(types(e.props)).toEqual({ accountId: 'integer', positions: 'array' })
    expect(e.required).toEqual(['accountId', 'positions'])
    const item = e.props['positions']?.items
    expect(types(item?.properties)).toEqual({ ...contractTypes, contracts: 'integer' })
    expect([...(item?.required ?? [])].sort()).toEqual([...contractNames, 'contracts'].sort())
  })

  test('AC9: each new tool description carries on its own every point of rule 8 that applies to it; the old descriptions are updated', async () => {
    const { tools } = await mcp.client.listTools()
    const text = (name: string): string => tools.find((t) => t.name === name)?.description ?? ''
    // key facts, not sentences: [what, pattern]
    const all: [string, RegExp][] = [
      ['bookkeeping only', /记账/],
      ['no real orders', /不下单|不下[^。]{0,6}订单/],
      ['a: the result comes from the user or the broker', /用户[^。]{0,30}券商|券商[^。]{0,30}用户/],
      ['a: never inferred', /不(得|要|能|可)[^。]{0,60}(推断|推测|判断|猜)/],
      ['a: … from quotes', /行情|标的价/],
      ['a: … from the strike', /行权价/],
      ['a: only "it expired" → ask first', /到期了[^。]{0,40}问|问[^。]{0,40}到期了/],
      ['b: the broker may have no result that evening', /当晚/],
      ['b: short in the money → usually assigned', /^(?=[^]*(空头[^。；，]{0,4}实值|实值[^。；，]{0,4}空头))[^]*被指派/],
      ['b: long in the money → usually auto-exercised', /^(?=[^]*(多头[^。；，]{0,4}实值|实值[^。；，]{0,4}多头))[^]*自动行权/],
      ['c: cannot be changed', /不能(修改|改)/],
      ['c: this MCP cannot delete', /(不能|不提供|没有|无法|不支持)[^。；]{0,12}删除/],
      ['c: delete on the web page and record again', /网页[^。]{0,24}删除[^。]{0,8}重/],
      ['d: assignment', /被指派/],
      ['d: exercise', /行权/],
      ['d: expired = no stock delivered', /作废[^。]{0,30}(没有|无)[^。；]{0,10}(股票|交割)|(没有|无)[^。；]{0,10}(股票|交割)[^。]{0,20}作废/],
      ['d: bought back / sold = record_option_close', /record_option_close/],
      ['g: look at the positions first', /list_option_positions/],
      ['g: assignment / exercise first, then expiration', /先[^。；]{0,20}(被指派|行权)[^。；]{0,20}再[^。；]{0,12}作废/],
      ['j: repeat to the user', /复述/],
      ['j: call only after the confirmation', /确认后/],
      ['k: cash change', /cashChange/],
      ['k: frozen change, negative = released', /frozenChange[^。]{0,30}释放/],
    ]
    const withStock: [string, RegExp][] = [
      ['e: stock and cash are generated', /自动生成/],
      ['e: not again with record_stock_buy', /record_stock_buy/],
      ['e: not again with record_stock_sell', /record_stock_sell/],
      ['e: not again with record_stock_transfer_in', /record_stock_transfer_in/],
      ['f: New York date', /美东/],
      ['f: not the date the broker booked it', /入账|交收/],
      ['f: at expiration = the expiration date', /到期日/],
      ['f: seen on the weekend or Monday: still Friday', /周五/],
      ['h: fee left out = 0.00', /(省略|不填|不传)[^。]{0,20}0\.00|0\.00[^。]{0,20}(省略|不填|不传)/],
      ['h: ask when the fee is not known', /【费用】[^【]{0,80}不知道[^。【]{0,8}问/],
      ['i: lots from list_stock_positions', /list_stock_positions/],
      ['i: choose with selectedLots', /selectedLots/],
      ['i: default FIFO', /FIFO/],
      // FEAT-061 rule 8: realizedPnl is the covered lots' opening net; the premium is not in the stock cost / proceeds
      ['k: realizedPnl = covered lots\' opening net', /realizedPnl[^。]{0,30}开仓净额/],
      ['k: premium not in the stock cost or proceeds', /权利金[^。；]{0,4}不计入[^。；]{0,4}股票成本[^。；]{0,4}卖出实收/],
      ['k: stock cost = strike × shares + fee', /股票成本 ?= ?行权价 ?× ?股数 ?\+ ?费用/],
      ['k: proceeds = strike × shares − fee', /卖出实收 ?= ?行权价 ?× ?股数 ?− ?费用/],
      ['k: stock received', /^(?=[^]*shares)(?=[^]*stockCost)(?=[^]*stockCostPerShare)/],
      ['k: stock delivered', /^(?=[^]*proceeds)(?=[^]*soldCost)(?=[^]*stockRealizedPnl)(?=[^]*soldLots)(?=[^]*lotMode)/],
      ['rule 5: duplicates', /DUPLICATE_SUSPECTED/],
      ['rule 5: allowDuplicate', /allowDuplicate/],
    ]
    const own: Record<string, [string, RegExp][]> = {
      [ASSIGN]: [
        ...withStock,
        ['e: put assigned = stock received', /put[^。；]{0,12}(得到|买入|获得)/i],
        ['e: call assigned = stock delivered', /call[^。；]{0,12}(交出|卖出|交付)/i],
        ['g: contracts from assignChoices', /assignChoices/],
        ['h: assignment fee', /指派费/],
      ],
      [EXERCISE]: [
        ...withStock,
        ['e: call exercised = stock received', /call[^。；]{0,12}(得到|买入|获得)/i],
        ['e: put exercised = stock delivered', /put[^。；]{0,12}(交出|卖出|交付)/i],
        ['g: contracts from exerciseChoices', /exerciseChoices/],
        ['h: exercise fee', /行权费/],
      ],
      [EXPIRE]: [
        ['a: looks in the money → check with the broker again', /实值[^。]{0,60}(核对|确认)/],
        ['g: contracts = expiryContracts', /expiryContracts/],
        ['j: several positions one by one', /逐个|逐一|逐项/],
        ['k: P&L per position and totals', /^(?=[^]*realizedPnl\b)(?=[^]*realizedPnlTotal)(?=[^]*frozenChangeTotal)/],
      ],
    }
    for (const name of [ASSIGN, EXERCISE, EXPIRE]) {
      for (const [what, pattern] of [...all, ...own[name]!]) expect.soft(text(name), `${name}: ${what}`).toMatch(pattern)
      // FEAT-061: the old "realizedPnl 0.00 because the premium moved into the stock" wording is gone
      for (const old of [/并入[^。；]{0,4}股票/, /realizedPnl[^。；]{0,6}0\.00/, /权利金已计入/, /期权已实现盈亏记 ?0\.00/]) {
        expect.soft(text(name), `${name}: old wording ${old}`).not.toMatch(old)
      }
      // not a point of rule 8, but the AI has to find the account: said at the parameter
      const props = tools.find((t) => t.name === name)?.inputSchema.properties as Record<string, { description?: string }>
      expect.soft(props['accountId']?.description ?? '', `${name}: accountId`).toContain('list_accounts')
    }

    for (const t of tools) {
      expect.soft(t.description ?? '', t.name).not.toContain('本 MCP 没有这个工具')
      expect.soft(t.description ?? '', t.name).not.toMatch(/网页[^。；]{0,4}记录[^。；]{0,4}(被指派|行权)/)
    }
    for (const name of ['record_stock_buy', 'record_stock_sell', 'record_stock_transfer_in']) {
      expect.soft(text(name), name).toContain(ASSIGN)
      expect.soft(text(name), name).toContain(EXERCISE)
      expect.soft(text(name), `${name}: the exception stays`).toMatch(/例外[\s\S]*转入/)
    }
    expect.soft(text('record_option_close'), 'close: not for assignment, exercise, expiration').toMatch(
      /^(?=[^]*被指派)(?=[^]*行权[^价])(?=[^]*作废)/,
    )
  })

  test('AC9: wrong or unknown parameters refused before any request; an expiration sends one request, no duplicate check', async () => {
    const { T2 } = await scenarioS()
    const requests: string[] = []
    const port = await freePort()
    const proxy = await startProxy(port, { onRequest: (r) => requests.push(r) })
    const m = await startMcp(`http://localhost:${port}`)
    try {
      const before = await snapshot([2])
      /** [tool, arguments, text the failure must contain (null: any)] */
      const bad: [string, Json, string | null][] = [
        [ASSIGN, asg(P50, 3, { assignmentFee: 5 }), '字符串'],
        [EXERCISE, exr(C60, 1, { exerciseFee: 5 }), '字符串'],
        [ASSIGN, asg(C25, 1, { lotTradeIds: [T2] }), 'lotTradeIds'],
        [EXERCISE, exr(P26, 1, { lotTradeIds: [T2] }), 'lotTradeIds'],
        [EXPIRE, { ...expire([[P40, 1]]), note: '备注' }, 'note'],
        [EXPIRE, { ...expire([[P40, 1]]), allowDuplicate: true }, 'allowDuplicate'],
        [ASSIGN, asg(P50, 3, { exerciseDate: '2026-12-16' }), 'exerciseDate'],
        [EXERCISE, exr(C60, 1, { assignmentDate: '2026-12-16' }), 'assignmentDate'],
        // one expiration is for one account: an account inside an item must not be ignored
        [EXPIRE, { accountId: 2, positions: [{ ...P40, contracts: 1, accountId: 3 }] }, 'accountId'],
        [ASSIGN, asg(P50, 3, { assignmentDate: undefined }), null],
        [EXERCISE, exr(C60, 1, { exerciseDate: undefined }), null],
        [ASSIGN, asg(P50, 3, { contracts: 1.5 }), null],
        [ASSIGN, asg(P50, 3, { strike: 50 }), null],
        [ASSIGN, asg(P50, 3, { accountId: 'ALL' }), null],
        [EXERCISE, exr(C60, 1, { accountId: undefined }), null],
        [EXPIRE, { accountId: 'ALL', positions: [{ ...P40, contracts: 1 }] }, null],
        [EXPIRE, { accountId: 2 }, null],
        [EXPIRE, { accountId: 2, positions: [P40] }, null],
      ]
      for (const [name, args, part] of bad) {
        const r = await call(m.client, name, args)
        expect(r.failed, `${name} ${JSON.stringify(args)}: ${r.text}`).toBe(true)
        if (part !== null) expect(r.text, name).toContain(part)
      }
      expect(requests).toEqual([])
      expect(await snapshot([2])).toEqual(before)

      // the recorder does see requests
      await ok<Batch>(m.client, EXPIRE, expire([[P40, 1]]))
      expect(requests).toEqual(['POST /api/option-trades/expirations/batch'])
      requests.length = 0
      await ok<Trade>(m.client, ASSIGN, asg(P50, 3))
      expect(requests[0]).toMatch(/^GET \/api\/option-trades\?/)
      expect(requests.filter((r) => !r.startsWith('GET'))).toEqual(['POST /api/option-trades/assignments'])
      requests.length = 0
      await ok<Trade>(m.client, EXERCISE, exr(C60, 1, { allowDuplicate: true }))
      expect(requests).toEqual(['POST /api/option-trades/exercises'])
    } finally {
      await m.close()
      await closeServer(proxy)
    }
  })

  test('edge: expired by mistake, then assigned / exercised → the backend says to delete the expiration; works after that', async () => {
    await scenarioS()
    const b = await ok<Batch>(mcp.client, EXPIRE, expire([[P50, 3], [C60, 1]]))
    expect(await refused(mcp.client, ASSIGN, asg(P50, 3))).toMatchObject({
      httpStatus: 422, code: 'NO_POSITION_TO_ASSIGN',
      message:
        `2026-12-18 16:00 时该合约（${label(P50)}）没有持仓可被指派` +
        '（已于 2026-12-18 16:00 到期作废；如果实际是被指派，请先删除该到期作废）',
    })
    expect(await refused(mcp.client, EXERCISE, exr(C60, 1))).toMatchObject({
      httpStatus: 422, code: 'NO_POSITION_TO_EXERCISE',
      message:
        `2026-12-18 16:00 时该合约（${label(C60)}）没有持仓可行权` +
        '（已于 2026-12-18 16:00 到期作废；如果实际是行权，请先删除该到期作废）',
    })
    // an earlier date: the later expiration would no longer fit
    expect(await refused(mcp.client, ASSIGN, asg(P50, 2, { assignmentDate: '2026-12-16' }))).toMatchObject({
      httpStatus: 422, code: 'CLOSE_EXCEEDS_POSITION',
      message: `补录后该合约（${label(P50)}）在 2026-12-18 16:00 的到期作废 3 张将超过当时持仓 1 张，请先删除该到期作废`,
    })

    for (const e of b.expirations) await deleteTrade(e.id)
    expect(await ok<Trade>(mcp.client, ASSIGN, asg(P50, 3))).toMatchObject({ assignment: { stockCost: '15000.00' } })
    expect(await ok<Trade>(mcp.client, EXERCISE, exr(C60, 1))).toMatchObject({ exercise: { stockCost: '6000.00' } })
  })

  test('edge: not enough shares → SHARES_INSUFFICIENT / COVERAGE_INSUFFICIENT; received first, then delivered on the same day', async () => {
    await scenarioS()
    // a call sold before shares were required (FEAT-039, e2e-only seed): nothing to deliver
    setApiAccount(2)
    await apiLegacyTrade({ symbol: 'IXQY', expiration: EXP, strike: '9', netAmount: '30.00', time: '2026-11-18T10:00' })
    expect(await refused(mcp.client, ASSIGN, asg(contract('IXQY', '9', 'CALL'), 1))).toMatchObject({
      httpStatus: 422, code: 'SHARES_INSUFFICIENT',
      message: '持股不足：被指派需要 100 股 IXQY，2026-12-18 16:00 时持有 0 股。请先录入股票（转入或更早的买入）',
    })

    // both IXQZ lots covered by calls: the put cannot take them
    await open(contract('IXQZ', '27', 'CALL'), 'STO', 1, '20.00', '2026-11-18T10:00')
    expect(await refused(mcp.client, EXERCISE, exr(P26, 1))).toMatchObject({
      httpStatus: 422, code: 'COVERAGE_INSUFFICIENT',
      message: '行权需要卖出 100 股，超过可用股数 0 股（持有 200 股，其中 200 股被 call 覆盖），请先平掉对应的 call',
    })

    // 50P assigned and 55P exercised on the same day: the receiving record has to come first
    const P55 = contract('QRTV', '55', 'PUT')
    await open(P55, 'BTO', 1, '500.00', '2026-11-18T10:00')
    expect(await refused(mcp.client, EXERCISE, exr(P55, 1))).toMatchObject({
      httpStatus: 422, code: 'SHARES_INSUFFICIENT',
      message: '持股不足：行权需要 100 股 QRTV，2026-12-18 16:00 时持有 0 股。请先录入股票（转入或更早的买入）',
    })
    const a = await ok<Trade>(mcp.client, ASSIGN, asg(P50, 3))
    const x = await ok<Trade>(mcp.client, EXERCISE, exr(P55, 1))
    // proceeds 5500 (FEAT-061: no premium); 15000 × 100 ÷ 300 = 5000.00
    expect(x.exercise).toMatchObject({ proceeds: '5500.00', soldCost: '5000.00', stockRealizedPnl: '500.00', lotMode: 'FIFO' })
    expect(soldLots(x.exercise)).toEqual([[a.assignment!.stockTradeId, 100, '5000.00']])
    await expectSavedAs(x)
  })

  test('edge: selectedLots refused for a put assignment and a call exercise; empty, repeated or foreign lots refused, never FIFO', async () => {
    const { T1, T2 } = await scenarioS()
    const lots = (...items: [number, number][]): Json => ({ selectedLots: items.map(([tradeId, shares]) => ({ tradeId, shares })) })
    const badField = async (name: string, args: Json, message: string): Promise<void> => {
      const e = await refused(mcp.client, name, args)
      expect(e).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR', details: [{ field: 'selectedLots', message }] })
    }
    await badField(ASSIGN, asg(P50, 3, lots([T2, 100])), '被指派 put 是买入股票，不能选择批次')
    await badField(EXERCISE, exr(C60, 1, lots([T2, 100])), '行权 call 是买入股票，不能选择批次')
    await badField(ASSIGN, asg(C25, 1, lots()), '请至少选择一个批次')
    await badField(EXERCISE, exr(P26, 1, lots()), '请至少选择一个批次')

    const badLots = async (name: string, args: Json, message: string): Promise<void> =>
      expect(await refused(mcp.client, name, args)).toMatchObject({ httpStatus: 422, code: 'STOCK_LOTS_INVALID', message })
    await badLots(ASSIGN, asg(C25, 1, lots([T2, 50], [T2, 50])), '所选批次（买入 2026-11-04 10:00）重复选择')
    await badLots(ASSIGN, asg(C25, 1, lots([999, 100])), '所选批次 #999 不是 IXQZ 在本账户的股票批次')
    await badLots(EXERCISE, exr(P26, 1, lots([T2, 101])), '所选批次（买入 2026-11-04 10:00）只剩 100 股，不能扣 101 股')
    const a = await ok<Trade>(mcp.client, ASSIGN, asg(P50, 3)) // a QRTV lot
    const qrtv = a.assignment!.stockTradeId
    await badLots(EXERCISE, exr(P26, 1, lots([qrtv, 100])), `所选批次 #${qrtv} 不是 IXQZ 在本账户的股票批次`)

    // half of each lot: 1400 + 1100 = 2500; 2500 − 2500 = 0.00 (FEAT-061: proceeds 2500)
    const c = await ok<Trade>(mcp.client, ASSIGN, asg(C25, 1, lots([T1, 50], [T2, 50])))
    expect(c.assignment).toMatchObject({ lotMode: 'SPECIFIED', soldCost: '2500.00', stockRealizedPnl: '0.00' })
    expect(soldLots(c.assignment)).toEqual([[T1, 50, '1400.00'], [T2, 50, '1100.00']])
  })

  test('edge: empty or repeated positions → 400 from the backend; invalid contracts, dates, fees; not enough cash', async () => {
    await scenarioS()
    const field = async (name: string, args: Json, f: string, message: string): Promise<void> => {
      const e = await refused(mcp.client, name, args)
      expect(e).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR', details: [{ field: f, message }] })
    }
    await field(EXPIRE, { accountId: 2, positions: [] }, 'items', '请至少选择一个持仓')
    await field(
      EXPIRE, expire([[P40, 1], [{ ...P40, strike: '40.00' }, 1]]), 'items[1]', `同一合约（${label(P40)}）不能出现两次`,
    )
    await field(ASSIGN, asg(P50, -3), 'contracts', '张数必须是正整数')
    await field(EXERCISE, exr(C60, 0), 'contracts', '张数必须是正整数')
    await field(ASSIGN, asg(P50, 3, { assignmentFee: '-5.00' }), 'assignmentFee', '指派费不能为负数')
    await field(EXERCISE, exr(C60, 1, { exerciseFee: '5.001' }), 'exerciseFee', '行权费最多 2 位小数')
    const badDate = await refused(mcp.client, ASSIGN, asg(P50, 3, { assignmentDate: '2026-12-32' }))
    expect(badDate).toMatchObject({ httpStatus: 400, code: 'BAD_REQUEST', details: [{ field: 'assignmentDate' }] })
    expect(await refused(mcp.client, ASSIGN, asg(contract('QRTV', '51', 'PUT'), 1))).toMatchObject({
      httpStatus: 422, code: 'NO_POSITION_TO_ASSIGN',
    })
    expect(await refused(mcp.client, ASSIGN, asg(P50, 3, { accountId: 99 }))).toMatchObject({
      httpStatus: 404, code: 'ACCOUNT_NOT_FOUND',
    })

    // available 6310.00; 60C needs 6000.00 + fee: one cent too much, then exactly enough
    expect(await refused(mcp.client, EXERCISE, exr(C60, 1, { exerciseFee: '310.01' }))).toMatchObject({
      httpStatus: 422, code: 'CASH_INSUFFICIENT',
      message: '可用现金不足：需要 6,310.01；2026-12-18 16:00 时可用现金将变为 −0.01',
    })
    await ok<Trade>(mcp.client, EXERCISE, exr(C60, 1, { exerciseFee: '310.00' }))
    expect(await cash()).toBe('19000.00 / 19000.00 / 0.00')
  })

  test('edge: the same contract in two accounts — recorded only in the given account', async () => {
    await scenarioS()
    expect(await newAccount('第三账户', '10000.00')).toBe(3)
    await open(P40, 'STO', 1, '33.00', '2026-11-13T10:00', 3)
    const two = await snapshot([2])
    const b = await ok<Batch>(mcp.client, EXPIRE, expire([[P40, 1]], 3))
    expect(b).toMatchObject({ count: 1, realizedPnlTotal: '33.00', frozenChangeTotal: '-4000.00' })
    await expectSavedAs(b.expirations[0]!, 3)
    expect(await cash(3)).toBe('10033.00 / 0.00 / 10033.00')
    expect(await snapshot([2])).toEqual(two)
    // 50P exists only in account 2
    expect(failures(await refused(mcp.client, EXPIRE, expire([[P50, 3]], 3), [2, 3]))).toEqual([
      [label(P50), 'NO_POSITION_TO_EXPIRE', `该合约（${label(P50)}）没有持仓，无法作废`],
    ])
  })

  test('same records as the web page: 50P and 25C (lot T2) assigned, 26P exercised, 40P + 60C expired', async ({ page }) => {
    const { T1, T2 } = await scenarioS()
    await fixNow(page, nyInstant(NOW))
    await recordOnWebPage(page, T2)
    const web = await snapshot([1, 2])
    const recorded = [`ASG 3 ${label(P50)}`, `ASG 1 ${label(C25)}`, `EXR 1 ${label(P26)}`, `EXP 1 ${label(P40)}`, `EXP 1 ${label(C60)}`]
    expect(await events()).toEqual(recorded)
    // 25310 − 15000 + 2500 + 2600
    expect(await cash()).toBe('15410.00 / 0.00 / 15410.00')

    // an empty database again (ids restart at 1), the same clock, the same operations through the MCP tools
    await page.goto('about:blank')
    await e2eBackend.reset()
    expect(await scenarioS()).toMatchObject({ T1, T2 })
    await ok<Trade>(mcp.client, ASSIGN, asg(P50, 3))
    await ok<Trade>(mcp.client, ASSIGN, asg(C25, 1, { selectedLots: [{ tradeId: T2, shares: 100 }] }))
    await ok<Trade>(mcp.client, EXERCISE, exr(P26, 1))
    await ok<Batch>(mcp.client, EXPIRE, expire([[C60, 1], [P40, 1]]))
    expect(await events()).toEqual(recorded)
    expect(await snapshot([1, 2])).toEqual(web)
  })
})

// ------------------------------------------------------------------------------------------------ local helpers

/** The five positions of scenario S, recorded with the dialogs of the positions page. */
async function recordOnWebPage(page: Page, lotT2: number): Promise<void> {
  const dialog = (testId: string) => page.getByTestId(testId).getByRole('dialog')
  const row = (c: Contract) => page.locator(`[data-testid="position-row"][data-contract="${label(c)}"]`)
  await page.goto('/positions')
  await expect(page.getByTestId('positions-as-of')).toBeVisible()
  await page.getByTestId('account-switcher').click()
  await page.getByTestId('account-option-2').click()
  await expect(page.getByTestId('account-current')).toHaveText(SMALL)

  // defaults: all 3 contracts, the expiration date, no fee
  const assign = dialog('assign-modal')
  await row(P50).getByTestId('position-assign').click()
  await expect(assign.getByTestId('assign-date')).toHaveValue(EXP)
  await assign.getByTestId('assign-submit').click()
  await expect(assign.getByTestId('assign-result-shares')).toContainText('300')
  await assign.getByTestId('assign-done').click()
  await expect(assign).toBeHidden()

  await row(C25).getByTestId('position-assign').click()
  await assign.getByTestId('assign-lot-mode-specified').check()
  await assign.locator(`[data-testid="assign-lot-row"][data-trade-id="${lotT2}"]`).getByTestId('assign-lot-input').fill('100')
  await assign.getByTestId('assign-submit').click()
  await expect(assign.getByTestId('assign-result-stock-pnl')).toHaveText('+300.00')
  await assign.getByTestId('assign-done').click()
  await expect(assign).toBeHidden()

  const exercise = dialog('exercise-modal')
  await row(P26).getByTestId('position-exercise').click()
  await expect(exercise.getByTestId('exercise-date')).toHaveValue(EXP)
  await exercise.getByTestId('exercise-submit').click()
  await expect(exercise.getByTestId('exercise-result')).toBeVisible()
  await exercise.getByTestId('exercise-done').click()
  await expect(exercise).toBeHidden()

  // 40P and 60C are left, both preselected; the button is only there with the filter 已过期未处理 / 今天到期 (FEAT-015)
  const batch = dialog('batch-expire-modal')
  await page.getByTestId('positions-expiry-filter-expired').click()
  await page.getByTestId('positions-batch-expire').click()
  await expect(batch.getByTestId('batch-expire-selected-count')).toHaveText('已选 2 / 2 个')
  await batch.getByTestId('batch-expire-submit').click()
  await expect(batch.getByTestId('batch-expire-result-count')).toHaveText('作废 2 个')
}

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
