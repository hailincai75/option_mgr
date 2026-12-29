import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { gotoTab, navAnalysis, pickCustomRange } from '../support/analysis'
import { BACKEND_URL } from '../support/backend'
import { nyInstant, setBackendNow } from '../support/clock'
import { apiTransfer, expect, test } from '../support/fixtures'
import {
  colorOf, DASH, dialog, expectCells, expectNoReload, go, id, JIA, m, markDocument, NOW, seedH, seedJ, shot, submitEdit, YI,
} from '../support/income'

/**
 * FEAT-070 按标的显示股息，MCP 录入股息和利息 (docs/requirements/FEAT-070-dividends-by-symbol-and-mcp.md, Q369, Q371; contract
 * docs/api/FEAT-070.md). Scenario J: support/income.ts. The MCP tests start the real server (mcp/dist, or E2E_MCP_ENTRY)
 * against this worker's backend. Order of equal amounts, adjusted contracts, cards without a quote and the exact JSON:
 * backend/.../systemtest/Feat070DividendsBySymbolSystemTest; interrupted writes: mcp/test/cashIncome.test.ts.
 */

const here = path.dirname(fileURLToPath(import.meta.url))
// E2E_MCP_ENTRY: another build, e.g. while mcp/dist is in use
const MCP_ENTRY = process.env.E2E_MCP_ENTRY ?? path.resolve(here, '../../mcp/dist/index.js')
const RECORD = 'record_cash_income'
const PERIOD = 'get_period_pnl'

// ------------------------------------------------------------------------------------------------ pages

const HEADERS = ['标的', '笔数', '期权', '股票', '已实现合计', '股息']
const ZEXA = ['ZEXA', '1', '+68.70', DASH, '+68.70', '+45.00']
const QRTV = ['QRTV', '1', DASH, '+30.00', '+30.00', '+12.00']
const MNOX = ['MNOX', '0', DASH, DASH, '0.00', '+8.00']
const NONE = ['未填标的', '0', DASH, DASH, '0.00', '+5.00']

/** The open tab 已实现: header, rows, totals row of 按标的, and which rows link to 已平仓. */
async function expectTable(page: Page, rows: string[][], totals: string[], links: string[]): Promise<void> {
  const card = id(page, 'pnl-by-symbol')
  await expectCells(page, '[data-testid="pnl-symbol-row"]', rows)
  await expect(card.locator('thead th')).toHaveText(HEADERS.slice(0, rows[0]!.length))
  await expect(card.locator('tfoot td')).toHaveText(['合计', ...totals])
  expect((await id(card, 'pnl-symbol-link').allTextContents()).map((t) => t.trim())).toEqual(links)
  const note = id(page, 'pnl-symbol-dividends-note')
  if (rows[0]!.length === HEADERS.length) await expect(note).toHaveText('股息不计入已实现合计。')
  else await expect(note).toHaveCount(0)
}

async function expectCard(page: Page, dividends: string | null, total: string): Promise<void> {
  const cards = id(page, 'underlying-card')
  await expect(cards).toHaveCount(1)
  await expect(id(cards, 'underlying-card-symbol')).toHaveText('ZEXA')
  await expect(id(cards, 'underlying-pnl-realized')).toHaveText('+68.70')
  if (dividends === null) {
    await expect(id(cards, 'underlying-pnl-dividends')).toHaveCount(0)
    await expect(id(cards, 'underlying-pnl')).not.toContainText('股息')
  } else {
    await expect(id(cards, 'underlying-pnl-dividends')).toHaveText(dividends)
  }
  await expect(id(cards, 'underlying-pnl-unrealized')).toHaveText('+100.00')
  await expect(id(cards, 'underlying-pnl-total')).toHaveText(total)
}

const attach = async (name: string, body: Buffer): Promise<void> => {
  await test.info().attach(name, { body, contentType: 'image/png' })
}

test.describe('FEAT-070 按标的显示股息', () => {
  test('AC1 + AC2 + AC3: 已实现 tab 的按标的表：四行、合计、链接、小字；跟随范围；只有股息；没有股息时没有这一列', async ({ page }) => {
    await seedJ()
    let ranking: string[] = []
    page.on('response', async (r) => {
      if (new URL(r.url()).pathname !== '/api/pnl-summary' || !r.ok()) return
      const body = (await r.json().catch(() => null)) as { symbolRanking: { symbol: string }[] } | null
      if (body !== null) ranking = body.symbolRanking.map((x) => x.symbol)
    })
    await go(page, '/pnl-analysis')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+246.90')
    await expect(id(page, 'pnl-combined-dividends')).toHaveText('+70.00')
    await gotoTab(page, 'realized')
    await expect(id(page, 'pnl-total-line')).toHaveText('共 2 笔，已实现盈亏合计 +98.70')
    await expectTable(page, [ZEXA, QRTV, MNOX, NONE], ['2', '+68.70', '+30.00', '+98.70', '+70.00'], ['ZEXA', 'QRTV'])
    expect(await colorOf(id(page, 'pnl-symbol-total-dividends'))).toBe('green')
    await expect(id(page, 'pnl-symbol-unassigned')).toHaveText('未填标的')
    expect(ranking, 'the chart').toEqual(['ZEXA', 'QRTV'])
    const months = await id(page, 'pnl-by-month').locator('thead th').allTextContents()
    expect(months.map((h) => h.trim()).slice(1)).toEqual(['笔数', '期权', '股票', '合计'])
    await shot(page, attach, 'feat070-by-symbol')

    await pickCustomRange(page, '2026-12-24', '2026-12-28')
    await expectTable(page, [[...ZEXA.slice(0, 5), DASH], ['QRTV', '0', DASH, DASH, '0.00', '+12.00'], MNOX, NONE],
      ['1', '+68.70', DASH, '+68.70', '+25.00'], ['ZEXA'])
    await gotoTab(page, 'overview')
    await expect(id(page, 'pnl-dividends-line')).toHaveText('所选范围内的股息 +25.00')
    await gotoTab(page, 'realized')

    await pickCustomRange(page, '2026-12-21', '2026-12-23')
    await expect(id(page, 'pnl-empty')).toHaveText('所选范围内没有平仓记录')
    await expectTable(page, [['ZEXA', '0', DASH, DASH, '0.00', '+45.00']], ['0', DASH, DASH, '0.00', '+45.00'], [])
    await expect(id(page, 'pnl-by-month')).toHaveCount(0)
    for (const chart of ['stats-by-symbol', 'stats-monthly-realized']) await expect(id(page, chart)).toHaveCount(0)

    await pickCustomRange(page, '2026-12-14', '2026-12-18')
    await expectTable(page, [QRTV.slice(0, 5)], ['1', DASH, '+30.00', '+30.00'], ['QRTV'])

    await id(page, 'perf-range-ALL').click()
    await expect(id(page, 'pnl-symbol-row')).toHaveCount(4)
    await id(page, 'pnl-symbol-link').first().click()
    await expect(page).toHaveURL(/\/closed\?.*symbol=ZEXA/)
  })

  test('AC4: 策略页卡片 股息 +45.00、合计 +213.70；把 MNOX 那笔改为 ZEXA → +53.00、+221.70，表里没有 MNOX（不用刷新）', async ({ page }) => {
    await seedJ()
    await go(page, '/strategies')
    await expectCard(page, '+45.00', '+213.70')
    await expect(id(page, 'underlying-hint')).toContainText('合计含股息。')
    await shot(page, attach, 'feat070-card')
    await markDocument(page)
    await navAnalysis(page, 'realized')
    await expect(id(page, 'pnl-symbol-row')).toHaveCount(4)

    await id(page, 'nav-cash').click()
    const row = id(page, 'cash-ledger-row').filter({ has: id(page, 'cash-ledger-type').filter({ hasText: /^股息 MNOX$/ }) })
    await id(row, 'cash-ledger-edit').click()
    const d = dialog(page, 'transfer-edit-modal')
    await expect(id(d, 'transfer-edit-symbol')).toHaveValue('MNOX')
    await id(d, 'transfer-edit-symbol').fill('zexa')
    await submitEdit(d)

    await id(page, 'nav-strategies').click()
    await expectCard(page, '+53.00', '+221.70')
    await navAnalysis(page, 'realized')
    await expectTable(page, [[...ZEXA.slice(0, 5), '+53.00'], QRTV, NONE], ['2', '+68.70', '+30.00', '+98.70', '+70.00'], ['ZEXA', 'QRTV'])
    await expectNoReload(page)
  })

  test('AC5: 全部账户：ZEXA +47.00、合计 +72.00，仍为 2 笔 +98.70；策略页只有测试甲的 ZEXA 卡片', async ({ page }) => {
    await seedJ()
    await go(page, '/pnl-analysis')
    await id(page, 'account-switcher').click()
    await id(page, 'account-option-all').click()
    await expect(id(page, 'perf-account-name')).toHaveText('全部账户')
    await gotoTab(page, 'realized')
    await expectTable(page, [[...ZEXA.slice(0, 5), '+47.00'], QRTV, MNOX, NONE], ['2', '+68.70', '+30.00', '+98.70', '+72.00'],
      ['ZEXA', 'QRTV'])
    await id(page, 'nav-strategies').click()
    await expectCard(page, '+45.00', '+213.70')
    await expect(id(page, 'underlying-card-account')).toHaveText(JIA)
    await expect(id(page, 'underlying-hint')).toContainText('合计含股息。')
  })

  test('AC10: 没有股息的账户：已实现 tab 没有股息列和小字，卡片没有股息、合计 +168.70', async ({ page }) => {
    await seedH('deposit')
    await go(page, '/strategies')
    await expectCard(page, null, '+168.70')
    await navAnalysis(page, 'realized')
    await expectTable(page, [ZEXA.slice(0, 5)], ['1', '+68.70', DASH, '+68.70'], ['ZEXA'])
  })
})

// ------------------------------------------------------------------------------------------------ MCP

interface McpHandle {
  client: Client
  close: () => Promise<void>
}

async function startMcp(): Promise<McpHandle> {
  if (!existsSync(MCP_ENTRY)) throw new Error(`MCP server not built: ${MCP_ENTRY} (run "cd mcp && npm run build")`)
  const transport = new StdioClientTransport({
    command: process.execPath, args: [MCP_ENTRY], env: { ...getDefaultEnvironment(), OPTIONMGR_API_URL: BACKEND_URL }, stderr: 'pipe',
  })
  const client = new Client({ name: 'feat-070-e2e', version: '0.0.1' })
  await client.connect(transport)
  return { client, close: () => client.close().catch(() => undefined) }
}

type Json = Record<string, unknown>

/** A call rejected by the protocol counts as failed too. */
async function call(client: Client, name: string, args: Json): Promise<{ failed: boolean; text: string; data: unknown }> {
  try {
    const r = (await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000 })) as {
      content?: { type: string; text?: string }[]
      isError?: boolean
    }
    const text = (r.content ?? []).map((c) => c.text ?? '').join('\n')
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      data = undefined
    }
    return { failed: r.isError === true, text, data }
  } catch (e) {
    return { failed: true, text: e instanceof Error ? e.message : String(e), data: undefined }
  }
}

async function ok<T = Json>(client: Client, name: string, args: Json): Promise<T> {
  const r = await call(client, name, args)
  expect(r.failed, `${name} should succeed, got: ${r.text}`).toBe(false)
  return r.data as T
}

async function fails(client: Client, args: Json): Promise<{ text: string; data: Json }> {
  const r = await call(client, RECORD, args)
  expect(r.failed, `should fail, got: ${r.text}`).toBe(true)
  return { text: r.text, data: (r.data ?? {}) as Json }
}

/** The complete ledger of an account. */
async function ledger(account: number): Promise<Json[]> {
  const r = await fetch(`${BACKEND_URL}/api/cash/ledger?page=1&size=100`, { headers: { 'X-Account-Id': String(account) } })
  expect(r.status).toBe(200)
  return ((await r.json()) as { items: Json[] }).items
}

const INCOME = { accountId: 1, type: 'DIVIDEND', amount: '20.00', receivedAtLocal: '2026-12-28T09:30', symbol: 'zexa' }

test.describe('FEAT-070 MCP record_cash_income, get_period_pnl', () => {
  let mcp: McpHandle

  test.beforeEach(async () => {
    mcp = await startMcp()
  })

  test.afterEach(async () => {
    await mcp?.close()
  })

  test('AC6 + AC7: 录入 → 页面上的流水、按标的表、累计盈亏；同一天同金额被拦下，QRTV 可以，命中入金时说明，allowDuplicate 可以', async ({ page }) => {
    await seedJ()
    const saved = await ok(mcp.client, RECORD, INCOME)
    expect(saved).toEqual({
      id: 11, type: 'DIVIDEND', symbol: 'ZEXA', amount: '20.00', occurredAt: '2026-12-28T14:30:00Z',
      occurredAtLocal: '2026-12-28T09:30:00', remark: null, ledgerEntryId: 16, createdAt: '2026-12-29T15:05:00Z',
    })
    await go(page, '/cash')
    const row = id(page, 'cash-ledger-row').filter({ hasText: '2026-12-28 09:30' })
    await expect(id(row, 'cash-ledger-type')).toHaveText('股息 ZEXA')
    await expect(id(row, 'cash-ledger-amount')).toHaveText('+20.00')
    await navAnalysis(page, 'overview')
    await expect(id(page, 'perf-net-invested')).toHaveText('10,000.00')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+266.90')
    await gotoTab(page, 'realized')
    await expect(id(page, 'pnl-symbol-row').first().locator('td')).toHaveText([...ZEXA.slice(0, 5), '+65.00'])

    const existing = { id: 11, type: 'DIVIDEND', symbol: 'ZEXA', amount: '20.00', occurredAtLocal: '2026-12-28T09:30:00', note: null }
    const before = await ledger(1)
    for (const args of [
      { ...INCOME, receivedAtLocal: '2026-12-28T15:00' },
      { ...INCOME, symbol: undefined },
      { ...INCOME, amount: '20' },
    ]) {
      expect((await fails(mcp.client, args)).data, JSON.stringify(args)).toEqual({
        code: 'DUPLICATE_SUSPECTED',
        message:
          '疑似重复录入：本账户已有同一天、同金额的记录（资金记录 id 11：2026-12-28T09:30:00 股息 ZEXA 20.00），本次没有录入。' +
          '请先向用户确认；如果确实是另一笔，加参数 allowDuplicate: true 再调用。',
        existingTradeIds: [11],
        existingTrades: [existing],
      })
    }
    expect(await ledger(1)).toEqual(before)
    expect(await ok(mcp.client, RECORD, { ...INCOME, symbol: 'QRTV', note: 'q4' })).toMatchObject({ id: 12, symbol: 'QRTV', remark: 'q4' })
    // another day, another type and another account are no duplicates
    await ok(mcp.client, RECORD, { ...INCOME, receivedAtLocal: '2026-12-27T23:59' })
    await ok(mcp.client, RECORD, { ...INCOME, type: 'INTEREST', symbol: undefined })
    await ok(mcp.client, RECORD, { ...INCOME, accountId: 2 })
    expect(await ledger(1)).toHaveLength(before.length + 3)

    // 乙: the deposit of 2,000.00 on that day
    const yi = await ledger(2)
    const deposit = { accountId: 2, type: 'INTEREST', amount: '2000.00', receivedAtLocal: '2026-12-14T10:00' }
    const dup = (await fails(mcp.client, deposit)).data
    const depositRow = yi.find((e) => e.sourceType === 'DEPOSIT')!
    expect(dup).toMatchObject({
      code: 'DUPLICATE_SUSPECTED', existingTradeIds: [depositRow.sourceId], existingTrades: [{ type: 'DEPOSIT', symbol: null, amount: '2000.00' }],
    })
    expect(String(dup.message)).toMatch(/其中有入金：可能已按入金记录，请到资金页把类型改成股息或利息。$/)
    expect(await ledger(2)).toEqual(yi)
    await ok(mcp.client, RECORD, { ...deposit, allowDuplicate: true })
    expect(await ledger(2)).toHaveLength(yi.length + 1)
  })

  test('当天录入：只给日期时用 09:30；还没到 09:30 时 09:30 被拒（说明原因），当前时间可以；" mnox " → MNOX；当天重复被拦下', async () => {
    await setBackendNow(nyInstant('2026-12-29T08:50'))
    const today = { accountId: 1, type: 'DIVIDEND', amount: '12.34', symbol: ' mnox ' }
    const early = await fails(mcp.client, { ...today, receivedAtLocal: '2026-12-29T09:30' })
    expect(early.data).toMatchObject({ httpStatus: 400, details: [{ field: 'occurredAtLocal', message: '时间不能晚于当前时间' }] })
    expect(await ledger(1)).toEqual([])
    const saved = await ok(mcp.client, RECORD, { ...today, receivedAtLocal: '2026-12-29T08:50' })
    expect(saved).toMatchObject({ symbol: 'MNOX', amount: '12.34', occurredAtLocal: '2026-12-29T08:50:00' })
    await setBackendNow(nyInstant('2026-12-29T14:00'))
    // the same call again, and with the 09:30 of "only a date"
    for (const receivedAtLocal of ['2026-12-29T08:50', '2026-12-29T09:30']) {
      const dup = await fails(mcp.client, { ...today, receivedAtLocal })
      expect(dup.data).toMatchObject({ code: 'DUPLICATE_SUSPECTED', existingTradeIds: [saved.id] })
      expect(String(dup.data.message)).toContain('2026-12-29T08:50:00 股息 MNOX 12.34')
    }
    expect(await ledger(1)).toHaveLength(1)
    const { tools } = await mcp.client.listTools()
    expect(tools.find((t) => t.name === RECORD)!.description).toContain('用户只给日期时填当天 09:30（今天还没到 09:30 就填当前时间），并在复述里说明。')
  })

  test('AC7 边界：同一天的记录在第二页（流水超过 100 行）也查得到；期权、出金、费用同金额不算', async () => {
    await setBackendNow(nyInstant(NOW))
    await apiTransfer('DIVIDEND', '20.00', '2026-12-21T09:30', null, 'ZEXA')
    for (let i = 0; i < 101; i++) await apiTransfer('DEPOSIT', '1.00', '2026-12-22T10:00')
    const dup = (await fails(mcp.client, { ...INCOME, receivedAtLocal: '2026-12-21T16:00' })).data
    expect(dup).toMatchObject({ code: 'DUPLICATE_SUSPECTED', existingTradeIds: [1] })
    await apiTransfer('WITHDRAWAL', '7.00', '2026-12-28T10:00')
    await apiTransfer('FEE', '7.00', '2026-12-28T10:00')
    await ok(mcp.client, RECORD, { ...INCOME, amount: '7.00' })
  })

  test('AC8: 利息带标的、负数、数字金额、时间晚于现在、不存在的账户都失败并说明原因，没有新记录', async () => {
    await seedJ()
    const before = [await ledger(1), await ledger(2)]
    const interest = await fails(mcp.client, { ...INCOME, type: 'INTEREST' })
    expect(interest.data).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR', details: [{ field: 'symbol', message: '只有股息可以填标的' }] })
    const negative = await fails(mcp.client, { ...INCOME, amount: '-1.00' })
    expect(negative.data).toMatchObject({ httpStatus: 400, code: 'VALIDATION_ERROR', details: [{ field: 'amount', message: '金额必须大于 0' }] })
    expect((await fails(mcp.client, { ...INCOME, amount: 20 })).text).toContain('金额请用字符串（如 "120.35"），不要用数字')
    const future = await fails(mcp.client, { ...INCOME, receivedAtLocal: '2026-12-29T10:06' })
    expect(future.data).toMatchObject({ details: [{ field: 'occurredAtLocal', message: '时间不能晚于当前时间' }] })
    const symbol = await fails(mcp.client, { ...INCOME, symbol: 'ZE-XA' })
    expect(symbol.data).toMatchObject({ details: [{ field: 'symbol', message: '标的只能包含字母、数字和点' }] })
    const account = await fails(mcp.client, { ...INCOME, accountId: 999 })
    expect(account.data).toMatchObject({ httpStatus: 404, code: 'ACCOUNT_NOT_FOUND' })
    // refused by the tool itself
    for (const bad of [{ type: 'DEPOSIT' }, { type: 'FEE' }, { receivedAtLocal: undefined }, { accountId: 'ALL' }, { exDate: '2026-12-01' }]) {
      await fails(mcp.client, { ...INCOME, ...bad })
    }
    expect([await ledger(1), await ledger(2)]).toEqual(before)
  })

  test('AC9: get_period_pnl：甲 98.70 / 70.00 / 3.20，乙 0.00 / 2.00 / 1.80，月、季、年相同；没有时 "0.00"', async () => {
    await seedJ()
    const periods = (option: string, stock: string, total: string, count: [number, number], dividends: string, interest: string): Json =>
      Object.fromEntries([['month', '2026-12-01'], ['quarter', '2026-10-01'], ['year', '2026-01-01']].map(([key, startDate]) => [key, {
        startDate, endDate: '2026-12-29', closedCount: count[0] + count[1], realizedPnlTotal: total,
        option: { closedCount: count[0], realizedPnl: option }, stock: { closedCount: count[1], realizedPnl: stock }, dividends, interest,
      }]))
    const r = await ok<{ accounts: Json[] }>(mcp.client, PERIOD, {})
    expect(r.accounts.map(({ unrealized: _u, ...rest }) => rest)).toEqual([
      { accountId: 1, accountName: JIA, ...periods('68.70', '30.00', '98.70', [1, 1], '70.00', '3.20') },
      { accountId: 2, accountName: YI, ...periods('0.00', '0.00', '0.00', [0, 0], '2.00', '1.80') },
    ])
    // on New Year's Day the new month, quarter and year have none
    await setBackendNow(nyInstant('2027-01-01T10:00'))
    const next = await ok<{ accounts: Record<string, Json>[] }>(mcp.client, PERIOD, { accountId: 1 })
    for (const p of ['month', 'quarter', 'year']) {
      expect(next.accounts[0]![p], p).toMatchObject({ startDate: '2027-01-01', dividends: '0.00', interest: '0.00' })
    }
  })

  test('AC10: 26 个工具（FEAT-072 起）；record_cash_income 的参数；说明按规则 8–12，少于 2048 个字符', async () => {
    const { tools } = await mcp.client.listTools()
    expect(tools).toHaveLength(26) // names and parameters of the other 25: feat-053, 055–058, 060, 071, 072
    const tool = (name: string): (typeof tools)[number] => tools.find((t) => t.name === name)!
    const schema = tool(RECORD).inputSchema as { required?: string[]; properties: Record<string, { type?: string; enum?: string[] }> }
    expect(Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, v.type]))).toEqual({
      accountId: 'integer', type: 'string', amount: 'string', receivedAtLocal: 'string', symbol: 'string', note: 'string',
      allowDuplicate: 'boolean',
    })
    expect([...(schema.required ?? [])].sort()).toEqual(['accountId', 'amount', 'receivedAtLocal', 'type'])
    expect([...(schema.properties['type']!.enum ?? [])].sort()).toEqual(['DIVIDEND', 'INTEREST'])
    const d = tool(RECORD).description ?? ''
    expect(d.length).toBeLessThan(2048)
    // key facts, not sentences: [what, pattern]
    const points: [string, RegExp][] = [
      ['bookkeeping only, no broker', /记账[^]*(不连接|不会连接|不向)[^。]{0,8}券商|(不连接|不会连接)[^。]{0,8}券商[^]*记账/],
      ['repeat account, type, symbol, amount and time first', /复述账户、类型、标的、金额、到账时间[^。]*确认后/],
      ['ask once for the symbol', /没说[^。]{0,8}标的[^。]{0,8}问一次/],
      ['stock symbol after a split', /ZEXA1/],
      ['received date, not ex-dividend date', /到账日[^。]{0,6}不是除息日/],
      ['date only: 09:30, or now', /09:30[^。]*当前时间/],
      ['other money on the web page', /预扣税[^。]*利息[^。]*入金[^。]*出金[^。]*费用[^。]*资金页/],
      ['fraction cash has its own tool', /record_fractional_cash/],
      ['duplicates', /DUPLICATE_SUSPECTED[^]*allowDuplicate/],
      ['deposits count as duplicates', /同金额的入金也算/],
      ['timeout: call again without allowDuplicate', /(超时|5xx)[^]*可能已经记入[^。]*再调一次[^。]*不加 allowDuplicate/],
      ['cannot edit or delete', /不能修改或删除/],
    ]
    for (const [what, pattern] of points) expect.soft(d, what).toMatch(pattern)
    expect.soft(tool(PERIOD).description ?? '').toContain('已实现盈亏不含股息、利息，它们单独列出（dividends、interest），不要加进已实现。')
    expect.soft(tool('record_stock_split').description ?? '').toContain('也不要用入金或股息记零股现金')
    expect.soft(tool('record_fractional_cash').description ?? '').toContain('不要用入金、股息或 record_stock_sell 记零股现金')
  })
})
