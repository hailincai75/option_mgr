import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { Locator, Page } from '@playwright/test'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant } from '../support/clock'
import { expect, MINUS, test } from '../support/fixtures'

/**
 * FEAT-061 被指派 / 行权时权利金不转入股票成本 (docs/requirements/FEAT-061-premium-not-in-stock-cost.md, Q328–Q332 all A;
 * contract docs/api/FEAT-061.md). Acceptance 1–7 and 9 are checked in full through REST by
 * backend/.../systemtest/Feat061PremiumSystemTest; acceptance 8 (V24 migration) by Feat061PremiumMigrationSystemTest.
 * Here: what the user sees on the pages (assign dialog, closed trades page small text and totals, statistics win / loss)
 * and what another Claude session reads through the MCP server (get_period_pnl, tool descriptions).
 *
 * Scenarios of the requirement, each in its own account (account 1 = the default account, reset per test), fictional
 * ticker ZEXA, multiplier 100, no fees. Clock fixed at 2026-12-08 (Tuesday) 10:00 New York.
 *   P   STO 40P (2026-10-16) +150 on 09-15; assigned 10-16 → option +150, cost 4,000.00 (40.0000);
 *       sell 100 sh for 4,200 on 11-10 → stock +200; total +350
 *   C   transfer in 100 sh @ 3,900; STO 42C (11-20) +80; assigned → option +80, proceeds 4,200.00, stock +300; total +380
 *   LC  BTO 35C (11-20) −260; exercised → option −260, cost 3,500.00
 *   LP  transfer in 100 sh @ 3,900; BTO 38P (11-20) −120; exercised → option −120, proceeds 3,800.00, stock −100
 */

const here = path.dirname(fileURLToPath(import.meta.url))
// E2E_MCP_ENTRY: another build, e.g. while mcp/dist is in use
const MCP_ENTRY = process.env.E2E_MCP_ENTRY ?? path.resolve(here, '../../mcp/dist/index.js')

const SYM = 'ZEXA'
const NOW = nyInstant('2026-12-08T10:00')

/** Old wording that must not appear anywhere any more (rule 7 / 8, acceptance 10). */
const OLD_WORDING = [/期权已实现盈亏记 ?0\.00/, /期权已实现盈亏为 ?0\.00/, /权利金已计入/, /已并入股票/, /并入股票成本/, /权利金计入股票成本/, /从实收中扣除/, /未计入 \d+ 笔（指派转入股票）/]

const NEW_TEXT = {
  assignmentNote:
    '被指派（卖出 put）的期权已实现盈亏为被指派批次的开仓净额（权利金），记在被指派日；股票按行权价 × 股数 + 指派费计成本。',
  callAssignmentNote:
    '被指派（卖出 call）的期权已实现盈亏为被指派批次的开仓净额（权利金）；股票“指派卖出”实收 = 行权价 × 股数 − 指派费，按 FIFO 显示股票盈亏，一次被指派计 2 笔。',
  exerciseNote:
    '行权（多头）的期权已实现盈亏为付出的开仓净额（负数），记在行权日：call 行权的股票成本 = 行权价 × 股数 + 行权费，put 行权的卖出实收 = 行权价 × 股数 − 行权费；put 行权另有“行权卖出”股票行，一次计 2 笔。',
  putExplanation:
    '被指派后按行权价用该批次冻结的现金买入股票；股票成本 = 行权价 × 股数 + 指派费，期权已实现盈亏 = 被指派批次的权利金（开仓净额）。记错可以在交易列表中删除。',
}

// ------------------------------------------------------------------------------------------------ REST seeding

type Json = Record<string, unknown>

async function rest<T>(p: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined) headers.set('Content-Type', 'application/json')
  const r = await fetch(`${BACKEND_URL}${p}`, { ...init, headers })
  const text = await r.text()
  return { status: r.status, body: (text ? JSON.parse(text) : undefined) as T }
}

async function post<T = Json>(p: string, body: Json): Promise<T> {
  const r = await rest<T>(p, { method: 'POST', body: JSON.stringify(body) })
  expect(r.status, `POST ${p}: ${JSON.stringify(r.body)}`).toBe(201)
  return r.body
}

async function getJson<T = Json>(p: string): Promise<T> {
  const r = await rest<T>(p)
  expect(r.status, `GET ${p}: ${JSON.stringify(r.body)}`).toBe(200)
  return r.body
}

async function deposit(amount = '10000.00'): Promise<void> {
  await post('/api/cash/transfers', { type: 'DEPOSIT', amount, occurredAtLocal: '2026-09-01T10:00', remark: null })
}

async function transferIn(shares: number, amount: string, tradeDate: string): Promise<number> {
  return (await post<{ id: number }>('/api/stock-trades', { type: 'TRANSFER_IN', symbol: SYM, shares, amount, tradeDate, note: null })).id
}

async function sell(shares: number, amount: string, tradedAtLocal: string): Promise<number> {
  return (await post<{ id: number }>('/api/stock-trades', { type: 'SELL', symbol: SYM, shares, amount, tradedAtLocal, note: null })).id
}

async function open(action: 'STO' | 'BTO', exp: string, strike: string, optionType: 'CALL' | 'PUT', netAmount: string, tradedAtLocal: string): Promise<number> {
  return (await post<{ id: number }>('/api/option-trades', {
    symbol: SYM, expirationDate: exp, strike, optionType, action, contracts: 1, netAmount, tradedAtLocal, multiplier: 100, note: null,
  })).id
}

async function assign(exp: string, strike: string, optionType: 'CALL' | 'PUT'): Promise<Json> {
  return post('/api/option-trades/assignments', {
    symbol: SYM, expirationDate: exp, strike, optionType, contracts: 1, assignmentDate: exp, assignmentFee: '0.00', note: null,
  })
}

async function exercise(exp: string, strike: string, optionType: 'CALL' | 'PUT'): Promise<Json> {
  return post('/api/option-trades/exercises', {
    symbol: SYM, expirationDate: exp, strike, optionType, contracts: 1, exerciseDate: exp, exerciseFee: '0.00', note: null,
  })
}

/** New account (made the API account); returns its id. */
async function newAccount(name: string): Promise<number> {
  setApiAccount(null)
  const { id } = await post<{ id: number }>('/api/accounts', { name, brokerNote: null })
  setApiAccount(id)
  return id
}

/** Scenario P in the current API account, up to (not including) the assignment. */
async function scenarioPOpen(): Promise<number> {
  await deposit()
  return open('STO', '2026-10-16', '40', 'PUT', '150.00', '2026-09-15T10:00')
}

async function scenarioC(): Promise<void> {
  await deposit()
  await transferIn(100, '3900.00', '2026-10-01')
  await open('STO', '2026-11-20', '42', 'CALL', '80.00', '2026-10-20T10:00')
  await assign('2026-11-20', '42', 'CALL')
}

async function scenarioLC(): Promise<void> {
  await deposit()
  await open('BTO', '2026-11-20', '35', 'CALL', '260.00', '2026-10-01T10:00')
  await exercise('2026-11-20', '35', 'CALL')
}

async function scenarioLP(): Promise<void> {
  await deposit()
  await transferIn(100, '3900.00', '2026-10-01')
  await open('BTO', '2026-11-20', '38', 'PUT', '120.00', '2026-10-01T10:00')
  await exercise('2026-11-20', '38', 'PUT')
}

// ------------------------------------------------------------------------------------------------ page helpers

const id = (page: Page | Locator, testId: string): Locator => page.getByTestId(testId)

async function switchTo(page: Page, accountId: number, name: string): Promise<void> {
  await id(page, 'account-switcher').click()
  await id(page, `account-option-${accountId}`).click()
  await expect(id(page, 'account-current')).toHaveText(name)
}

async function openClosed(page: Page): Promise<void> {
  await page.goto('/closed')
  await expect(id(page, 'closed-count')).toBeVisible()
}

/** Closed rows of one record type ("OPTION" / "STOCK"), as "pnl | small text" (small text "" when none). */
async function closedRows(page: Page, type: 'OPTION' | 'STOCK'): Promise<string[]> {
  const rows = page.locator(`[data-testid="closed-row"][data-record-type="${type}"]`)
  const out: string[] = []
  for (const row of await rows.all()) {
    const pnlCell = id(row, 'closed-cell-pnl')
    const small = row.locator('[data-testid="closed-cell-assignment"], [data-testid="closed-cell-exercise"]')
    const smallText = (await small.count()) > 0 ? (await small.first().innerText()).trim() : ''
    // the pnl cell also contains the small text and its link: take the first line
    const first = (await pnlCell.innerText()).split('\n')[0]!.trim()
    out.push(`${first} | ${smallText}`)
  }
  return out
}

async function expectNoOldWording(page: Page, where: string): Promise<void> {
  const body = await page.locator('body').innerText()
  for (const re of OLD_WORDING) expect.soft(body, `${where}: ${re}`).not.toMatch(re)
}

// ------------------------------------------------------------------------------------------------ MCP

interface McpHandle {
  client: Client
  close: () => Promise<void>
}

async function startMcp(): Promise<McpHandle> {
  if (!existsSync(MCP_ENTRY)) throw new Error(`MCP server not built: ${MCP_ENTRY} (run "cd mcp && npm run build")`)
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [MCP_ENTRY],
    env: { ...getDefaultEnvironment(), OPTIONMGR_API_URL: BACKEND_URL },
    stderr: 'pipe',
  })
  const client = new Client({ name: 'feat-061-e2e', version: '0.0.1' })
  await client.connect(transport)
  return { client, close: async () => void (await client.close().catch(() => undefined)) }
}

async function ok<T>(client: Client, name: string, args: Json): Promise<T> {
  const r = (await client.callTool({ name, arguments: args }, undefined, { timeout: 30_000 })) as {
    content?: { type: string; text?: string }[]
    isError?: boolean
  }
  const text = (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n')
  expect(r.isError === true, `${name} should succeed, got: ${text}`).toBe(false)
  return JSON.parse(text) as T
}

interface Part { closedCount: number; realizedPnl: string }
interface Period { startDate: string; endDate: string; closedCount: number; realizedPnlTotal: string; option: Part; stock: Part }
interface PeriodPnl { asOfDate: string; accounts: { accountId: number; month: Period; quarter: Period; year: Period }[] }

// ================================================================================================ tests

test.describe('FEAT-061 premium not in stock cost', () => {
  test.beforeEach(async ({ page }) => {
    await fixNow(page, NOW)
  })

  test.afterEach(() => {
    setApiAccount(1)
  })

  test('AC1 + AC10: assigning scenario P in the dialog shows option +150.00 and stock cost 4,000.00; new explanation, no old wording', async ({ page }) => {
    await scenarioPOpen()
    await page.goto('/positions')
    await expect(id(page, 'positions-as-of')).toBeVisible()
    const row = page.locator(`[data-testid="position-row"][data-contract="${SYM} 2026-10-16 40 P"]`)
    await id(row, 'position-assign').click()
    const dialog = id(page, 'assign-modal').getByRole('dialog')
    await expect(id(dialog, 'assign-date')).toHaveValue('2026-10-16')
    await expect(id(dialog, 'assign-explanation')).toHaveText(NEW_TEXT.putExplanation)
    await expectNoOldWording(page, 'assign dialog')
    await id(dialog, 'assign-submit').click()
    await expect(id(dialog, 'assign-result-pnl')).toHaveText('+150.00')
    await expect(id(dialog, 'assign-result-stock-cost')).toHaveText('4,000.00')
    await expect(id(dialog, 'assign-result-cost-per-share')).toContainText('40.0000')
    await expect(id(dialog, 'assign-result-cash-change')).toContainText('4,000.00')
    await expectNoOldWording(page, 'assign result')
    await id(dialog, 'assign-done').click()
    await expect(dialog).toBeHidden()

    // the same values through REST
    const cash = await getJson<{ totalCash: string; frozenCash: string }>('/api/cash/summary')
    expect(`${cash.totalCash} / ${cash.frozenCash}`).toBe('6150.00 / 0.00') // deposit 10,000.00 + STO 150.00 − assignment 4,000.00
  })

  test('AC3 + AC10: closed trades page of scenario P: option +150.00 with "得到 100 股 ZEXA，成本 4,000.00", stock sale +200.00, total +350.00', async ({ page }) => {
    await scenarioPOpen()
    await assign('2026-10-16', '40', 'PUT')
    await sell(100, '4200.00', '2026-11-10T10:00')
    await openClosed(page)
    await expect(id(page, 'closed-count')).toContainText('2')
    await expect(id(page, 'closed-pnl-total')).toHaveText('+350.00')
    expect(await closedRows(page, 'OPTION')).toEqual(['+150.00 | 得到 100 股 ZEXA，成本 4,000.00'])
    expect(await closedRows(page, 'STOCK')).toEqual(['+200.00 | '])
    await expect(id(page, 'closed-assignment-note')).toHaveText(NEW_TEXT.assignmentNote)
    await expect(id(page, 'closed-call-assignment-note')).toHaveText(NEW_TEXT.callAssignmentNote)
    await expect(id(page, 'closed-exercise-note')).toHaveText(NEW_TEXT.exerciseNote)
    await expectNoOldWording(page, 'closed page')
  })

  test('AC4: closed trades page of scenario C: option +80.00 with "交出 100 股 ZEXA，实收 4,200.00", stock +300.00, total +380.00, 2 records', async ({ page }) => {
    const acc = await newAccount('C')
    await scenarioC()
    await page.goto('/positions')
    await switchTo(page, acc, 'C')
    await openClosed(page)
    await expect(id(page, 'closed-count')).toContainText('2')
    await expect(id(page, 'closed-pnl-total')).toHaveText('+380.00')
    expect(await closedRows(page, 'OPTION')).toEqual(['+80.00 | 交出 100 股 ZEXA，实收 4,200.00'])
    expect(await closedRows(page, 'STOCK')).toEqual(['+300.00 | '])
    const cash = await getJson<{ totalCash: string }>('/api/cash/summary')
    expect(cash.totalCash).toBe('14280.00') // 10000 + 80 + 4200
  })

  test('AC5 + AC6: closed trades page of scenarios LC / LP: exercises −260.00 (cost 3,500.00) and −120.00 (proceeds 3,800.00, stock −100.00)', async ({ page }) => {
    const lc = await newAccount('LC')
    await scenarioLC()
    const lp = await newAccount('LP')
    await scenarioLP()

    await page.goto('/positions')
    await switchTo(page, lc, 'LC')
    await openClosed(page)
    await expect(id(page, 'closed-pnl-total')).toHaveText(`${MINUS}260.00`)
    expect(await closedRows(page, 'OPTION')).toEqual([`${MINUS}260.00 | 得到 100 股 ZEXA，成本 3,500.00`])
    expect(await closedRows(page, 'STOCK')).toEqual([])
    await expectNoOldWording(page, 'closed page LC')

    await switchTo(page, lp, 'LP')
    await openClosed(page)
    await expect(id(page, 'closed-pnl-total')).toHaveText(`${MINUS}220.00`)
    expect(await closedRows(page, 'OPTION')).toEqual([`${MINUS}120.00 | 交出 100 股 ZEXA，实收 3,800.00`])
    expect(await closedRows(page, 'STOCK')).toEqual([`${MINUS}100.00 | `])

    setApiAccount(lc)
    expect((await getJson<{ totalCash: string }>('/api/cash/summary')).totalCash).toBe('6240.00') // 10000 − 260 − 3500
    setApiAccount(lp)
    expect((await getJson<{ totalCash: string }>('/api/cash/summary')).totalCash).toBe('13680.00') // 10000 − 120 + 3800
  })

  test('AC7: editing the STO of assigned scenario P to 160.00 changes only the option P&L', async ({ page }) => {
    const sto = await scenarioPOpen()
    await assign('2026-10-16', '40', 'PUT')
    await sell(100, '4200.00', '2026-11-10T10:00')
    const r = await rest(`/api/option-trades/${sto}`, {
      method: 'PUT',
      body: JSON.stringify({
        contracts: 1, netAmount: '160.00', tradedAtLocal: '2026-09-15T10:00', multiplier: 100, note: null,
      }),
    })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    await openClosed(page)
    expect(await closedRows(page, 'OPTION')).toEqual(['+160.00 | 得到 100 股 ZEXA，成本 4,000.00'])
    expect(await closedRows(page, 'STOCK')).toEqual(['+200.00 | '])
    await expect(id(page, 'closed-pnl-total')).toHaveText('+360.00')
  })

  test('AC9: statistics win / loss counts the assignment (+150.00) as a win; no "未计入 N 笔（指派转入股票）"', async ({ page }) => {
    await scenarioPOpen()
    await assign('2026-10-16', '40', 'PUT')
    await page.goto('/statistics')
    await expect(id(page, 'statistics-page')).toBeVisible()
    await id(page, 'perf-range-ALL').click()
    await expect(id(page, 'stats-win-loss-included')).toHaveText('1')
    await expect(id(page, 'stats-win-loss-wins')).toHaveText('1')
    await expect(id(page, 'stats-win-loss-losses')).toHaveText('0')
    await expect(id(page, 'stats-win-loss-excluded')).toHaveCount(0)
    await expect(id(page, 'stats-win-loss-win-rate')).toHaveText('100.0%')
    await expect(id(page, 'stats-win-loss-largest-win')).toHaveText('+150.00')
    await expectNoOldWording(page, 'statistics')
  })

  test('AC3 + AC10 (MCP): get_period_pnl year 2026 of scenario P: option 1 / 150.00, stock 1 / 200.00; descriptions use the new rule', async () => {
    await scenarioPOpen()
    await assign('2026-10-16', '40', 'PUT')
    await sell(100, '4200.00', '2026-11-10T10:00')
    const mcp = await startMcp()
    try {
      const r = await ok<PeriodPnl>(mcp.client, 'get_period_pnl', { accountId: 1 })
      expect(r.asOfDate).toBe('2026-12-08')
      const y = r.accounts[0]!.year
      expect([y.startDate, y.endDate, y.closedCount, y.realizedPnlTotal]).toEqual(['2026-01-01', '2026-12-08', 2, '350.00']) // year-to-date: endDate = asOfDate (FEAT-057)
      expect(y.option).toEqual({ closedCount: 1, realizedPnl: '150.00' })
      expect(y.stock).toEqual({ closedCount: 1, realizedPnl: '200.00' })
      // quarter Q4 holds both (10-16 and 11-10); month December holds none
      expect(r.accounts[0]!.quarter.option.realizedPnl).toBe('150.00')
      expect(r.accounts[0]!.month.closedCount).toBe(0)

      const { tools } = await mcp.client.listTools()
      for (const name of ['record_option_assignment', 'record_option_exercise', 'get_period_pnl']) {
        const t = tools.find((x) => x.name === name)
        expect(t, name).toBeDefined()
        const text = `${t!.description ?? ''}\n${JSON.stringify(t!.inputSchema)}`
        for (const re of [...OLD_WORDING, /realizedPnl ?(为|是)? ?0\.00/]) expect.soft(text, `${name}: ${re}`).not.toMatch(re)
      }
      for (const t of tools) {
        expect.soft(t.description ?? '', t.name).not.toMatch(/已并入股票|权利金已计入|并入股票成本/)
      }
    } finally {
      await mcp.close()
    }
  })
})
