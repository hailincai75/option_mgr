import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { Locator, Page } from '@playwright/test'
import { BACKEND_URL, e2eBackend } from '../support/backend'
import { fixNow, nyInstant, setBackendNow } from '../support/clock'
import { expect, test } from '../support/fixtures'

/**
 * FEAT-060 MCP 记录拆股 / 合股、零股入账、设置交割现金 (docs/requirements/FEAT-060-mcp-stock-split.md, contract
 * docs/api/FEAT-060.md; REST: docs/api/FEAT-028.md, FEAT-062.md). Acceptance 1–4 against the real e2e backend through the
 * real MCP server, with the web-page comparison; acceptance 5 / 6 also passed through once against the real backend (the
 * full matrix of 5–9 is in the MCP unit tests, mcp/test). Acceptance 10 is a manual check by the user.
 *
 * Same set-up as feat-055 / feat-058: each test starts `node <repo>/mcp/dist/index.js` (stdio) with the official SDK client,
 * OPTIONMGR_API_URL = this worker's e2e backend (18080 + slot, never 8080). No quotes are read.
 * Requires `cd mcp && npm install && npm run build` and the backend boot jar.
 *
 * Scenario S (FEAT-028, account 2, clock 2026-12-08 10:00 New York): deposit 5,000.00; T1 转入 ZEXA 100 股 1,000.00
 * (2026-10-01) = stock #1; T2 买入 34 股 272.00 (11-10 10:00) = #2; S1 卖出 10 股 120.00 (11-20 10:00) = #3
 * → 124 股、1,172.00、现金 4,848.00. "8 : 1" = 生效日 2026-12-07 → stock #4.
 * Scenario P (FEAT-062, account 2): T1 转入 ZEXA 100 股 1,000.00 = stock #1; STO ZEXA 2027-01-15 5C 1 张 13.80
 * (11-25 10:00) = option #1 → 现金 13.80. "8 : 1" with ZEXA1 → stock #2, SPLIT_REMOVE #2, SPLIT_OPEN #3, adjusted contract #1.
 * ZEXA / ZEXA1 are fictional tickers, 账户2 a fictional account.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
// E2E_MCP_ENTRY: another build, e.g. while mcp/dist is in use
const MCP_ENTRY = process.env.E2E_MCP_ENTRY ?? path.resolve(here, '../../mcp/dist/index.js')

const SYM = 'ZEXA'
const EXP = '2027-01-15'
const NOW = '2026-12-08T10:00'
const ACC = '账户2'

const PREVIEW = 'preview_stock_split'
const SPLIT = 'record_stock_split'
const FRACTION = 'record_fractional_cash'
const CASH = 'set_adjusted_option_cash'
const OPTIONS = 'list_option_positions'
const STOCKS = 'list_stock_positions'

type Json = Record<string, unknown>

const splitArgs = (more: Json = {}): Json => ({
  accountId: 2, symbol: SYM, effectiveDate: '2026-12-07', ratioOld: 8, ratioNew: 1, ...more,
})
const ADJ_5C = { expirationDate: EXP, strike: '5', optionType: 'CALL', newSymbol: 'ZEXA1' }
const CASH_5C = { accountId: 2, symbol: 'ZEXA1', expirationDate: EXP, strike: '5', optionType: 'CALL' }

// ------------------------------------------------------------------------------------------------ MCP client

interface ToolOutcome {
  failed: boolean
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
  const client = new Client({ name: 'feat-060-e2e', version: '0.0.1' })
  try {
    await client.connect(transport)
  } catch (e) {
    await new Promise((r) => setTimeout(r, 300))
    throw new Error(`MCP server did not start: ${e instanceof Error ? e.message : String(e)}\nstderr: ${err}`)
  }
  return {
    client,
    close: async () => {
      await client.close().catch(() => undefined)
    },
  }
}

async function call(client: Client, name: string, args: Json): Promise<ToolOutcome> {
  try {
    const r = (await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000 })) as {
      content?: { type: string; text?: string }[]
      isError?: boolean
      structuredContent?: unknown
    }
    const text = (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n')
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

async function ok<T>(client: Client, name: string, args: Json): Promise<T> {
  const r = await call(client, name, args)
  expect(r.failed, `${name} should succeed, got: ${r.text}`).toBe(false)
  expect(r.data, `${name} should return JSON, got: ${r.text}`).toBeDefined()
  return r.data as T
}

/** A failure the tool returned as an MCP error result (not thrown); returns the parsed JSON. */
async function toolErrorJson(client: Client, name: string, args: Json): Promise<Json> {
  const r = await call(client, name, args)
  expect(r.failed, `${name} should fail, got: ${r.text}`).toBe(true)
  expect(r.thrown, `${name} should return an MCP error result, not throw: ${r.text}`).toBe(false)
  try {
    return JSON.parse(r.text) as Json
  } catch {
    throw new Error(`failure text is not JSON: ${r.text}`)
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

async function stock(type: 'BUY' | 'SELL' | 'TRANSFER_IN', shares: number, amount: string, at: string): Promise<number> {
  const when = type === 'TRANSFER_IN' ? { tradeDate: at } : { tradedAtLocal: at }
  return (await restPost<{ id: number }>('/api/stock-trades', 2, { type, symbol: SYM, shares, amount, ...when, note: null })).id
}

async function account2(deposit: string | null): Promise<void> {
  expect((await restPost<{ id: number }>('/api/accounts', null, { name: ACC, brokerNote: null })).id).toBe(2)
  if (deposit !== null) {
    await restPost('/api/cash/transfers', 2, { type: 'DEPOSIT', amount: deposit, occurredAtLocal: '2026-10-01T00:00', remark: null })
  }
}

/** FEAT-028 scenario S (backend clock only). */
async function scenarioS(now = NOW): Promise<void> {
  await setBackendNow(nyInstant(now))
  await account2('5000.00')
  expect(await stock('TRANSFER_IN', 100, '1000.00', '2026-10-01')).toBe(1)
  expect(await stock('BUY', 34, '272.00', '2026-11-10T10:00')).toBe(2)
  expect(await stock('SELL', 10, '120.00', '2026-11-20T10:00')).toBe(3)
  expect(await cash()).toBe('4848.00 / 0.00 / 4848.00')
}

/** FEAT-062 scenario P (backend clock only). */
async function scenarioP(): Promise<void> {
  await setBackendNow(nyInstant(NOW))
  await account2(null)
  expect(await stock('TRANSFER_IN', 100, '1000.00', '2026-10-01')).toBe(1)
  const t = await restPost<{ id: number }>('/api/option-trades', 2, {
    symbol: SYM, expirationDate: EXP, strike: '5', optionType: 'CALL', action: 'STO', contracts: 1, netAmount: '13.80',
    tradedAtLocal: '2026-11-25T10:00', multiplier: 100, note: null,
  })
  expect(t.id).toBe(1)
  expect(await cash()).toBe('13.80 / 0.00 / 13.80')
}

async function cash(account = 2): Promise<string> {
  const s = await restGet<{ totalCash: string; frozenCash: string; availableCash: string }>('/api/cash/summary', account)
  return `${s.totalCash} / ${s.frozenCash} / ${s.availableCash}`
}

/** Everything a split / fraction cash / deliverable cash could change, in accounts 1 and 2. */
async function snapshot(): Promise<Json> {
  const paths = [
    '/api/stock-trades?page=1&size=100', '/api/stock-positions', '/api/option-trades?page=1&size=100', '/api/option-positions',
    '/api/cash/summary', '/api/cash/ledger?page=1&size=100', '/api/closed-trades?page=1&size=100', '/api/audit-log?page=1&size=100',
  ]
  const out: Json = {}
  for (const a of [1, 2]) for (const p of paths) out[`${a} ${p}`] = await restGet(p, a)
  return out
}

type Lot = Json & { tradeId: number; remainingShares: number; splitAdjustments: Json[] }
type StockRow = Json & { symbol: string; shares: number; lots: Lot[]; pendingFractions: Json[] }
type OptionRow = Json & { contractLabel: string; lots: Json[] }

async function zexa(client: Client): Promise<StockRow | undefined> {
  return (await ok<StockRow[]>(client, STOCKS, { accountId: 2 })).find((r) => r.symbol === SYM)
}

// ------------------------------------------------------------------------------------------------ web page

async function openPositions(page: Page): Promise<void> {
  await page.goto('/positions')
  await expect(page.getByTestId('positions-as-of')).toBeVisible()
  if ((await page.getByTestId('account-current').textContent()) !== ACC) {
    await page.getByTestId('account-switcher').click()
    await page.getByTestId('account-option-2').click()
    await expect(page.getByTestId('account-current')).toHaveText(ACC)
  }
}

function stockRow(page: Page): Locator {
  return page.locator(`[data-testid="stock-position-row"][data-symbol="${SYM}"][data-account-id="2"]`)
}

/** 拆股 / 合股 dialog of the positions page: 2026-12-07 8 : 1, preview, keep the prefilled new symbols, save. */
async function splitOnWebPage(page: Page): Promise<void> {
  await openPositions(page)
  await stockRow(page).getByTestId('stock-position-split').click()
  const d = page.getByTestId('split-modal').getByRole('dialog')
  await expect(d).toBeVisible()
  await d.getByTestId('split-effective-date').fill('2026-12-07')
  await d.getByTestId('split-ratio-old').fill('8')
  await d.getByTestId('split-ratio-new').fill('1')
  await d.getByTestId('split-preview-button').click()
  await expect(d.getByTestId('split-preview-summary')).toBeVisible()
  await d.getByTestId('split-submit').click()
  await expect(d).toHaveCount(0)
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-060 MCP stock split, fractional cash, deliverable cash', () => {
  let mcp: McpHandle

  test.beforeEach(async () => {
    mcp = await startMcp(BACKEND_URL)
  })

  test.afterEach(async () => {
    await mcp?.close()
  })

  test('AC1: preview_stock_split → 124 → 15, fraction 0.5000 cost 39.13, T1 90 → 11, T2 34 → 4; exactly the backend preview; nothing written', async () => {
    await scenarioS()
    const before = await snapshot()
    const p = await ok<Json>(mcp.client, PREVIEW, splitArgs())
    expect(p).toMatchObject({
      symbol: SYM, kind: 'REVERSE_SPLIT', ratioLabel: '合股 8 : 1', sharesBefore: 124, sharesAfter: 15,
      costBefore: '1172.00', costAfter: '1132.87', averageCostAfter: '75.5247',
      fraction: { fractionalShares: '0.5000', cost: '39.13', sourceLot: { tradeId: 1 } }, options: [],
    })
    expect((p['lots'] as Json[]).map((l) => [l['tradeId'], l['sharesBefore'], l['sharesAfter'], l['costAfter']])).toEqual([
      [1, 90, 11, '860.87'], [2, 34, 4, '272.00'],
    ])
    // the web page reads the same endpoint
    const web = await rest<Json>('/api/stock-splits/preview', 2, {
      method: 'POST', body: JSON.stringify({ symbol: SYM, effectiveDate: '2026-12-07', ratioOld: 8, ratioNew: 1, note: null }),
    })
    expect(web.status).toBe(200)
    expect(p).toEqual(web.body)
    expect(await snapshot(), 'preview writes nothing').toEqual(before)
  })

  test('AC2: record_stock_split → 15 shares 1132.87, lots with 8 : 1 adjustments, pending fraction 0.5000 / 39.13, cash 4848.00', async () => {
    await scenarioS()
    const r = await ok<Json & { id: number; split: Json }>(mcp.client, SPLIT, splitArgs())
    expect(r.id).toBe(4)
    expect(r).toMatchObject({ type: 'SPLIT', symbol: SYM, split: { fraction: { status: 'PENDING', fractionalShares: '0.5000' } } })
    expect(r).toEqual(await restGet(`/api/stock-trades/${r.id}`))

    const z = (await zexa(mcp.client))!
    expect(z).toMatchObject({ shares: 15, totalCost: '1132.87', averageCost: '75.5247', pendingFractionalShares: '0.5000' })
    expect(z.pendingFractions).toEqual([expect.objectContaining({
      splitTradeId: 4, effectiveDate: '2026-12-07', ratioOld: 8, ratioNew: 1, ratioLabel: '合股 8 : 1', fractionalShares: '0.5000', cost: '39.13',
    })])
    expect(z.lots.map((l) => [l.tradeId, l.remainingShares, l['remainingCost']])).toEqual([[1, 11, '860.87'], [2, 4, '272.00']])
    expect(z.lots.map((l) => l.splitAdjustments)).toEqual([
      [{ splitTradeId: 4, effectiveDate: '2026-12-07', ratioOld: 8, ratioNew: 1, ratioLabel: '合股 8 : 1', sharesBefore: 90, sharesAfter: 11, costBefore: '900.00', costAfter: '860.87' }],
      [{ splitTradeId: 4, effectiveDate: '2026-12-07', ratioOld: 8, ratioNew: 1, ratioLabel: '合股 8 : 1', sharesBefore: 34, sharesAfter: 4, costBefore: '272.00', costAfter: '272.00' }],
    ])
    expect(await cash()).toBe('4848.00 / 0.00 / 4848.00')

    // MCP output = the backend's position (fields passed through unchanged)
    const { positions } = await restGet<{ positions: StockRow[] }>('/api/stock-positions')
    const b = positions.find((p) => p.symbol === SYM)!
    for (const k of ['shares', 'coveredShares', 'availableShares', 'totalCost', 'averageCost', 'pendingFractionalShares', 'pendingFractions']) {
      expect(z[k], k).toEqual(b[k])
    }
  })

  test('AC3: record_fractional_cash 46.00 on 2026-12-10 (clock 12-11) → realized 6.87, cash +46.00, fraction gone, cash 4894.00; again → 该零股已经入账, nothing written', async () => {
    await scenarioS()
    await ok(mcp.client, SPLIT, splitArgs())
    await setBackendNow(nyInstant('2026-12-11T10:00'))
    const f = await ok<Json & { id: number }>(mcp.client, FRACTION, { accountId: 2, fractionId: 4, amount: '46.00', cashDate: '2026-12-10' })
    expect(f).toMatchObject({ type: 'FRACTION_CASH', realizedPnl: '6.87', cashChange: '46.00', amount: '46.00', splitTradeId: 4 })
    expect(f).toEqual(await restGet(`/api/stock-trades/${f.id}`))
    const z = (await zexa(mcp.client))!
    expect(z.pendingFractions).toEqual([])
    expect(z.pendingFractionalShares).toBeNull()
    expect(z.shares).toBe(15)
    expect(await cash()).toBe('4894.00 / 0.00 / 4894.00')

    const before = await snapshot()
    const e = await toolErrorJson(mcp.client, FRACTION, { accountId: 2, fractionId: 4, amount: '46.00', cashDate: '2026-12-10' })
    expect(e).toMatchObject({ httpStatus: 422, code: 'STOCK_SPLIT_FRACTION_ALREADY_SETTLED', message: '该零股已经入账' })
    expect(await snapshot(), 'refused, nothing written').toEqual(before)
  })

  test('AC4: with an open short call — preview lists ZEXA 5C; record with ZEXA1 → removed (realized 0.00), carried 13.80; ZEXA1 5C short, 12 shares per contract, cash pending; ZEXA 12 covered 12; set 22.50 → no longer pending', async () => {
    await scenarioP()
    const p = await ok<{ options: Json[] }>(mcp.client, PREVIEW, splitArgs())
    expect(p.options).toHaveLength(1)
    expect(p.options[0]).toMatchObject({
      contractLabel: 'ZEXA 2027-01-15 5 C', direction: 'SHORT', contracts: 1, openingNetTotal: '13.80', averageNetPerContract: '13.80',
      newSymbolDefault: 'ZEXA1', deliverableSharesPerContract: 12, coveredShares: 12,
    })

    const r = await ok<{ id: number; split: { options: Json[] } }>(mcp.client, SPLIT, splitArgs({ adjustedOptions: [ADJ_5C] }))
    expect(r.split.options).toEqual([{
      symbol: 'ZEXA', expirationDate: EXP, strike: '5', optionType: 'CALL', contractLabel: 'ZEXA 2027-01-15 5 C',
      direction: 'SHORT', contracts: 1, multiplier: 100, openingNetTotal: '13.80', averageNetPerContract: '13.80', frozenCash: '0.00',
      lots: [{ tradeId: 1, action: 'STO', tradedAt: '2026-11-25T15:00:00Z', tradedAtLocal: '2026-11-25T10:00:00', contracts: 1, netAmount: '13.80', frozen: '0.00', adjustedTradeId: 3 }],
      newSymbol: 'ZEXA1', newSymbolDefault: 'ZEXA1', newSymbolProblem: null, newContractLabel: 'ZEXA1 2027-01-15 5 C',
      deliverableSymbol: 'ZEXA', deliverableSharesPerContract: 12, deliverableCashPerContract: null, coveredShares: 12,
      adjustedContractId: 1, removeTradeId: 2,
    }])
    // removal not counted (contract "已确认做法 2": checked on the SPLIT_REMOVE record)
    expect(await restGet(`/api/option-trades/2`)).toMatchObject({ action: 'SPLIT_REMOVE', realizedPnl: '0.00' })
    expect(await restGet(`/api/option-trades/3`)).toMatchObject({ action: 'SPLIT_OPEN', netAmount: '13.80' })

    const rows = await ok<OptionRow[]>(mcp.client, OPTIONS, { accountId: 2 })
    expect(rows.map((x) => x.contractLabel)).toEqual(['ZEXA1 2027-01-15 5 C'])
    expect(rows[0]).toMatchObject({
      symbol: 'ZEXA1', direction: 'SHORT', contracts: 1, openingNetTotal: '13.80', averageNetPerContract: '13.80',
      adjusted: true, adjustedContractId: 1, adjustmentLabel: '调整后（每张 12 股 + 现金）', deliverableSymbol: 'ZEXA',
      deliverableSharesPerContract: 12, deliverableCashPerContract: null, deliverableCashPending: true,
      splitRatioLabel: '合股 8 : 1', splitEffectiveDate: '2026-12-07', assignable: false, exercisable: false,
    })
    expect(rows[0]?.lots).toEqual([expect.objectContaining({
      tradeId: 3, action: 'SPLIT_OPEN', tradedAtLocal: '2026-11-25T10:00:00', remainingNetAmount: '13.80', carriedFrom: { tradeId: 1, action: 'STO' },
    })])
    // symbol filter also matches the deliverable symbol (contract "已确认做法 1")
    expect((await ok<OptionRow[]>(mcp.client, OPTIONS, { accountId: 2, symbol: 'zexa' })).map((x) => x.contractLabel))
      .toEqual(['ZEXA1 2027-01-15 5 C'])
    expect(await zexa(mcp.client)).toMatchObject({ shares: 12, coveredShares: 12, availableShares: 0 })

    const c = await ok<Json>(mcp.client, CASH, { ...CASH_5C, cashPerContract: '22.50' })
    expect(c).toMatchObject({
      id: 1, contractLabel: 'ZEXA1 2027-01-15 5 C', deliverableCashPerContract: '22.50', deliverableCashPending: false,
      adjustmentLabel: '调整后（每张 12 股 + 现金 22.50）',
    })
    expect((await ok<OptionRow[]>(mcp.client, OPTIONS, { accountId: 2 }))[0]).toMatchObject({
      deliverableCashPerContract: '22.50', deliverableCashPending: false,
    })
  })

  test('AC5 (real backend): rejections passed through with httpStatus / code / reason, nothing written', async () => {
    await scenarioP()
    const before = await snapshot()
    const future = await toolErrorJson(mcp.client, SPLIT, splitArgs({ effectiveDate: '2026-12-09' }))
    expect(future).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR' })
    expect(JSON.stringify(future)).toContain('生效日不能晚于今天（2026-12-08）')
    expect(await toolErrorJson(mcp.client, SPLIT, splitArgs())).toMatchObject({
      httpStatus: 422, code: 'STOCK_SPLIT_OPTION_SYMBOL_REQUIRED', message: '请填写 ZEXA 2027-01-15 5C 调整后的代码',
    })
    const bad = await toolErrorJson(mcp.client, SPLIT, splitArgs({ adjustedOptions: [{ ...ADJ_5C, newSymbol: 'ZEXA' }] }))
    expect(bad).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR' })
    expect(JSON.stringify(bad)).toContain('调整后代码不能与标的相同')
    expect(await snapshot()).toEqual(before)

    // fraction cash dated before the effective date (scenario S)
    await e2eBackend.reset()
    await scenarioS()
    await ok(mcp.client, SPLIT, splitArgs())
    const before2 = await snapshot()
    const early = await toolErrorJson(mcp.client, FRACTION, { accountId: 2, fractionId: 4, amount: '46.00', cashDate: '2026-12-06' })
    expect(early).toMatchObject({ httpStatus: 400 })
    expect(JSON.stringify(early)).toContain('零股到账日期不能早于生效日（2026-12-07）')
    expect(await snapshot()).toEqual(before2)
  })

  test('AC6 (real backend): same ratio again with another date → DUPLICATE_SUSPECTED (id 4, 2026-12-07), nothing written; allowDuplicate → 15 → 1 + 0.8750; 1 : 2 is no duplicate', async () => {
    await scenarioS()
    await ok(mcp.client, SPLIT, splitArgs())
    const before = await snapshot()
    const e = await toolErrorJson(mcp.client, SPLIT, splitArgs({ effectiveDate: '2026-12-08' }))
    expect(e).toMatchObject({
      code: 'DUPLICATE_SUSPECTED', existingTradeIds: [4],
      existingTrades: [{ id: 4, symbol: SYM, effectiveDate: '2026-12-07', ratioOld: 8, ratioNew: 1, ratioLabel: '合股 8 : 1' }],
    })
    expect(await snapshot()).toEqual(before)
    expect((await zexa(mcp.client))!.shares).toBe(15)

    await ok(mcp.client, SPLIT, splitArgs({ effectiveDate: '2026-12-08', allowDuplicate: true }))
    expect(await zexa(mcp.client)).toMatchObject({ shares: 1 })
    expect(((await zexa(mcp.client))!.pendingFractions).map((f) => f['fractionalShares'])).toContain('0.8750')

    await e2eBackend.reset()
    await scenarioS()
    await ok(mcp.client, SPLIT, splitArgs())
    const forward = await ok<Json & { split: Json }>(mcp.client, SPLIT, splitArgs({ effectiveDate: '2026-12-08', ratioOld: 1, ratioNew: 2 }))
    expect(forward.split).toMatchObject({ ratioLabel: '拆股 1 : 2', sharesAfter: 30 })
  })

  test('AC9 (smoke): 19 tools (since FEAT-070), the 4 new ones present', async () => {
    const { tools } = await mcp.client.listTools()
    expect(tools).toHaveLength(19)
    for (const n of [PREVIEW, SPLIT, FRACTION, CASH]) expect(tools.map((t) => t.name)).toContain(n)
  })

  test('same records as the web page: 8 : 1 and fraction cash 46.00 (scenario S)', async ({ page }) => {
    await scenarioS()
    await fixNow(page, nyInstant(NOW))
    await splitOnWebPage(page)
    await fixNow(page, nyInstant('2026-12-11T10:00'))
    await openPositions(page)
    const btn = stockRow(page).getByTestId('stock-position-expand')
    if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click()
    await stockRow(page).locator('xpath=following-sibling::tr[1]').getByTestId('stock-fraction-settle').click()
    const m = page.getByTestId('fraction-cash-modal').getByRole('dialog')
    await m.getByTestId('fraction-cash-amount').fill('46.00')
    await m.getByTestId('fraction-cash-date').fill('2026-12-10')
    await m.getByTestId('fraction-cash-submit').click()
    await expect(m).toHaveCount(0)
    const web = await snapshot()
    expect(await cash()).toBe('4894.00 / 0.00 / 4894.00')

    await page.goto('about:blank')
    await e2eBackend.reset()
    await scenarioS()
    await ok(mcp.client, SPLIT, splitArgs())
    await setBackendNow(nyInstant('2026-12-11T10:00'))
    await ok(mcp.client, FRACTION, { accountId: 2, fractionId: 4, amount: '46.00', cashDate: '2026-12-10' })
    expect(await snapshot()).toEqual(web)
  })

  test('same records as the web page: 8 : 1 with ZEXA1 and deliverable cash 22.50 (scenario P)', async ({ page }) => {
    await scenarioP()
    await fixNow(page, nyInstant(NOW))
    await splitOnWebPage(page) // the prefilled new symbol ZEXA1 is kept
    await openPositions(page)
    const row = page.locator('[data-testid="position-row"][data-contract="ZEXA1 2027-01-15 5 C"]')
    await row.getByTestId('position-deliverable-cash-set').click()
    const m = page.getByTestId('deliverable-cash-modal').getByRole('dialog')
    await m.getByTestId('deliverable-cash-input').fill('22.50')
    await m.getByTestId('deliverable-cash-submit').click()
    await expect(m).toHaveCount(0)
    const web = await snapshot()

    await page.goto('about:blank')
    await e2eBackend.reset()
    await scenarioP()
    await ok(mcp.client, SPLIT, splitArgs({ adjustedOptions: [ADJ_5C] }))
    await ok(mcp.client, CASH, { ...CASH_5C, cashPerContract: '22.50' })
    expect(await snapshot()).toEqual(web)
  })
})
