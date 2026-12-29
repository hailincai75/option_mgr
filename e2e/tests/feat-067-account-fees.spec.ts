import type { Locator, Page } from '@playwright/test'
import { gotoTab, navAnalysis, pickCustomRange } from '../support/analysis'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant, setBackendNow } from '../support/clock'
import { apiTransfer, expect, MINUS, test } from '../support/fixtures'
import { dialogSettled } from '../support/income'

/**
 * FEAT-067 账户费用计入盈亏 (docs/requirements/FEAT-067-account-fees-as-loss.md, Q360–Q362; contract docs/api/FEAT-067.md)
 * as the user sees it: 资金, 审计, 账户表现, 盈亏汇总 and 首页. AC 6 (trade figures unchanged), the exact JSON and the
 * date / cash / upgrade boundaries are in backend/.../systemtest/Feat067*SystemTest.
 *
 * Scenario F (fictional tickers and accounts, December = EST, now = 12-16 17:00 unless noted):
 *   测试甲  12-14 deposit 10,000.00 (#1), BUY 100 ZEXA 5,000.00, STO ZEXA 2027-01-15 55C 149.35; 12-15 withdraw 1,000.00 (#2);
 *           12-15 11:00 X = withdraw 25.00 "合股手续费" (#3); 12-16 BTC 55C 80.65. Closes 50.50 / 1.50, 49.00 / 1.60, 51.00.
 *   测试乙  12-14 deposit 2,000.00; 12-16 fee 10.00.
 *   测试丙  12-14 deposit 2,000.00, BUY 100 MNOX 1,000.00; 12-16 8 : 1, 11:00 fee 15.00; 12-18 fraction cash 41.00.
 *   测试丁  12-14 deposit 5,000.00, STO QRTV 2027-01-15 40P 119.35.
 *
 * Test ids (contract): cash-transfer-type-fee, transfer-edit-type-fee, perf-breakdown-source-row-account-fees,
 * pnl-account-fees, dashboard-account-fees-total, dashboard-account-fees-month. FEAT-069: 账户表现 and 盈亏汇总 are the
 * tabs 总览 and 已实现 of 盈亏分析; the fee is a row of the table "累计盈亏的组成" (pnl-combined-before-fees /
 * -account-fees / -total), and with another range than 全部 also the line pnl-account-fees-line.
 */

const JIA = '测试甲'
const YI = '测试乙'
const DASH = '—'
const NOW = '2026-12-16T17:00'
const REMARK = '合股手续费'
const X_TIME = '2026-12-15T11:00'
const FEE_HINT =
  '券商收取的、不属于某笔交易的费用，例如公司行动手续费。算作亏损，不减少净投入。交易手续费已含在交易净额里，不要在这里重复记录。'
const LEDGER_HINT = /以前按出金记录的费用、按入金记录的股息和利息，点["“]修改["”]改成对应类型即可。/

const m = (v: string): string => `${MINUS}${v}`
const id = (scope: Page | Locator, testId: string): Locator => scope.getByTestId(testId)
const custom = (from: string, to: string): string => `?range=CUSTOM&startDate=${from}&endDate=${to}`

// ------------------------------------------------------------------------------------------------ REST seeding

async function api(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const r = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? (JSON.parse(text) as Record<string, unknown>) : {}
}

/** The 16:20 record of `day` for one symbol; fake CBOE, options quoted mark ± 0.05. */
async function close(day: string, symbol: string, price: number, marks: Record<string, number> = {}): Promise<void> {
  const options = Object.entries(marks).map(([option, mark]) => ({
    option, bid: +(mark - 0.05).toFixed(2), ask: +(mark + 0.05).toFixed(2),
  }))
  const body = {
    timestamp: `${day} 16:15:00`,
    data: { symbol, current_price: price, bid: null, ask: null, prev_day_close: 50, options },
  }
  await api('PUT', '/api/test-support/market-data/sources', {
    finnhubKeyPresent: true, cboe: { [symbol]: { httpStatus: 200, body } }, finnhub: {},
  })
  await setBackendNow(nyInstant(`${day}T16:20`))
  const t = await api('POST', '/api/test-support/market-data/tick')
  if (t.ran !== true || t.trigger !== 'CLOSE') throw new Error(`close ${day} did not run: ${JSON.stringify(t)}`)
}

const buy = (symbol: string, amount: string): Promise<unknown> =>
  api('POST', '/api/stock-trades', { type: 'BUY', symbol, shares: 100, amount, tradedAtLocal: '2026-12-14T09:40', note: null })

const sto = (symbol: string, strike: string, optionType: 'CALL' | 'PUT', netAmount: string): Promise<unknown> =>
  api('POST', '/api/option-trades', {
    symbol, expirationDate: '2027-01-15', strike, optionType, action: 'STO', contracts: 1, netAmount,
    tradedAtLocal: '2026-12-14T10:00', multiplier: 100, note: null,
  })

const OCC = 'ZEXA270115C00055000'

/** 测试甲 (account 1), X as `typeOfX`; `withYi` adds 测试乙 (account 2). */
async function seedJia(typeOfX: 'WITHDRAWAL' | 'FEE', { withYi = false }: { withYi?: boolean } = {}): Promise<void> {
  await setBackendNow(nyInstant('2026-12-14T10:05'))
  await api('PUT', '/api/accounts/1', { name: JIA, brokerNote: null })
  await apiTransfer('DEPOSIT', '10000.00', '2026-12-14T09:35')
  await buy('ZEXA', '5000.00')
  await sto('ZEXA', '55', 'CALL', '149.35')
  await close('2026-12-14', 'ZEXA', 50.5, { [OCC]: 1.5 })
  await setBackendNow(nyInstant('2026-12-15T12:00'))
  await apiTransfer('WITHDRAWAL', '1000.00', '2026-12-15T10:00')
  await apiTransfer(typeOfX, '25.00', X_TIME, REMARK)
  await close('2026-12-15', 'ZEXA', 49, { [OCC]: 1.6 })
  await setBackendNow(nyInstant('2026-12-16T12:05'))
  await api('POST', '/api/option-trades/closes', {
    symbol: 'ZEXA', expirationDate: '2027-01-15', strike: '55', optionType: 'CALL', action: 'BTC', contracts: 1, netAmount: '80.65',
    tradedAtLocal: '2026-12-16T11:00', note: null,
  })
  if (withYi) {
    await api('POST', '/api/accounts', { name: YI, brokerNote: null })
    setApiAccount(2)
    await apiTransfer('DEPOSIT', '2000.00', '2026-12-14T09:40')
    await apiTransfer('FEE', '10.00', '2026-12-16T12:00')
    setApiAccount(1)
  }
  await close('2026-12-16', 'ZEXA', 51)
  await setBackendNow(nyInstant(NOW))
}

/** 测试丙 as account 1. */
async function seedBing(): Promise<void> {
  await setBackendNow(nyInstant('2026-12-14T10:05'))
  await apiTransfer('DEPOSIT', '2000.00', '2026-12-14T09:35')
  await buy('MNOX', '1000.00')
  await close('2026-12-15', 'MNOX', 10.5)
  await setBackendNow(nyInstant('2026-12-16T11:05'))
  const split = await api('POST', '/api/stock-splits', {
    symbol: 'MNOX', effectiveDate: '2026-12-16', ratioOld: 8, ratioNew: 1, note: null, optionAdjustments: [],
  })
  await apiTransfer('FEE', '15.00', '2026-12-16T11:00')
  await close('2026-12-16', 'MNOX', 82)
  await close('2026-12-18', 'MNOX', 83)
  await setBackendNow(nyInstant('2026-12-18T16:30'))
  await api('POST', `/api/stock-splits/${String(split.id)}/fraction-cash`, { amount: '41.00', receivedDate: '2026-12-18', note: null })
}

// ------------------------------------------------------------------------------------------------ page helpers

async function go(page: Page, path: string, now = NOW): Promise<void> {
  await fixNow(page, nyInstant(now))
  await page.goto(path)
}

/** The visible dialog of an antd modal (its test id is on a zero-size root). */
const dialog = (page: Page, testId: string): Locator => id(page, testId).getByRole('dialog')

const ledgerRow = (page: Page, remark: string): Locator =>
  id(page, 'cash-ledger-row').filter({ has: id(page, 'cash-ledger-note').filter({ hasText: new RegExp(`^${remark}$`) }) })

async function openEditX(page: Page): Promise<Locator> {
  await id(ledgerRow(page, REMARK), 'cash-ledger-edit').click()
  const d = dialog(page, 'transfer-edit-modal')
  await expect(d).toBeVisible()
  return d
}

async function submitEdit(d: Locator): Promise<void> {
  await id(d, 'transfer-edit-submit').click()
  await expect(d).toBeHidden()
}

async function colorOf(l: Locator): Promise<'green' | 'red' | 'other'> {
  const [r = 0, g = 0] = (await l.evaluate((e) => getComputedStyle(e).color)).match(/\d+/g)?.map(Number) ?? []
  return g > r + 40 ? 'green' : r > g + 40 ? 'red' : 'other'
}

/** Marks the document; {@link expectNoReload} fails if it was loaded again since. */
async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __noReload: boolean }).__noReload = true
  })
}

async function expectNoReload(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
}

const labels = (page: Page): Locator => page.locator('[data-testid^="perf-breakdown-source-row-"] td:first-child')
const feeRow = (page: Page): Locator => id(page, 'perf-breakdown-source-row-account-fees')

/** Cards 净投入 / 累计盈亏 / 区间盈亏 and the open table "来自哪里" with the fee (null = no such row). */
async function expectPerformance(
  page: Page,
  e: { net: string; cumulative: string; range: string; stock: string; option: string; fee: string | null },
): Promise<void> {
  await expect(id(page, 'perf-net-invested')).toHaveText(e.net)
  await expect(id(page, 'perf-cumulative-pnl')).toHaveText(e.cumulative)
  await expect(id(page, 'perf-range-pnl')).toHaveText(e.range)
  await expect(labels(page)).toHaveText(e.fee === null ? ['股票', '期权', '合计'] : ['股票', '期权', '费用', '合计'])
  const pnl = (key: string): Locator => id(id(page, `perf-breakdown-source-row-${key}`), 'perf-breakdown-pnl')
  await expect(pnl('stock')).toHaveText(e.stock)
  await expect(pnl('option')).toHaveText(e.option)
  await expect(pnl('total')).toHaveText(e.range)
  if (e.fee !== null) await expect(feeRow(page).locator('td')).toHaveText(['费用', DASH, DASH, e.fee])
}

const AS_FEE = { net: '9,000.00', cumulative: '+143.70', range: '+94.35', stock: '+50.00', option: '+69.35', fee: m('25.00') }
const AS_WITHDRAWAL = { net: '8,975.00', cumulative: '+168.70', range: '+119.35', stock: '+50.00', option: '+69.35', fee: null }

const ALL_FEE_ROWS = ['期权', '股票', '扣除费用前', '费用', '合计']

/**
 * 盈亏分析: 已实现 has the totals and no fee; 总览 has the composition since the first record (`before` / `fees` / `total`,
 * `fees` null = no fee rows) and `rangeFees`, the line of a range other than 全部 (null = no line). Ends on 总览.
 */
async function expectPnl(
  page: Page,
  e: { count: string; realized: string; before: string; fees: string | null; total: string; rangeFees?: string | null },
): Promise<void> {
  await gotoTab(page, 'realized')
  await expect(id(page, 'pnl-total-count')).toHaveText(e.count)
  await expect(id(page, 'pnl-total')).toHaveText(e.realized)
  await expect(id(page, 'pnl-account-fees')).toHaveCount(0)
  await expect(id(page, 'pnl-composition-table')).toHaveCount(0)

  await gotoTab(page, 'overview')
  await expect(id(page, 'pnl-combined-total')).toHaveText(e.total)
  await expect(id(page, 'perf-cumulative-pnl')).toHaveText(e.total)
  const rowLabels = page.locator('[data-testid^="pnl-composition-row-"] td:first-child')
  if (e.fees === null) {
    expect(e.before, 'without fees the total is the only sum').toBe(e.total)
    await expect(rowLabels).toHaveText(['期权', '股票', '合计'])
  } else {
    await expect(rowLabels).toHaveText(ALL_FEE_ROWS)
    await expect(id(page, 'pnl-combined-before-fees')).toHaveText(e.before)
    await expect(id(page, 'pnl-composition-row-account-fees').locator('td')).toHaveText(['费用', DASH, DASH, e.fees])
  }
  const rangeFees = e.rangeFees ?? null
  if (rangeFees === null) {
    await expect(id(page, 'pnl-account-fees-line')).toHaveCount(0)
  } else {
    await expect(id(page, 'pnl-account-fees-line')).toHaveText(`所选范围内的账户费用 ${rangeFees}`)
    await expect(id(page, 'pnl-account-fees')).toHaveText(rangeFees)
  }
}

async function expectHome(page: Page, fees: [total: string, month: string] | null): Promise<void> {
  const card = id(page, 'dashboard-pnl-card')
  await expect(id(card, 'dashboard-realized-total')).toHaveText('+68.70')
  await expect(id(card, 'dashboard-realized-count')).toHaveText('1')
  await expect(id(card, 'dashboard-month-total')).toHaveText('+68.70')
  await expect(id(card, 'dashboard-month-count')).toHaveText('1')
  if (fees === null) {
    await expect(id(page, 'dashboard-account-fees-total')).toHaveCount(0)
    await expect(id(page, 'dashboard-account-fees-month')).toHaveCount(0)
    await expect(card).not.toContainText('账户费用')
  } else {
    await expect(id(card, 'dashboard-account-fees-total')).toHaveText(fees[0])
    await expect(id(card, 'dashboard-account-fees-month')).toHaveText(fees[1])
    await expect(card).toContainText(`账户费用 总计 ${fees[0]}，本月 ${fees[1]}`)
  }
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-067 账户费用：资金页和审计', () => {
  test('AC1: 把出金改为费用：流水、总现金、审计；再次打开修改窗口仍是费用，只改备注不会变成入金', async ({ page, cash }) => {
    await seedJia('WITHDRAWAL')
    await go(page, '/cash')
    await cash.expectSummary('4,043.70', '0.00', '4,043.70')
    await expect(id(page, 'cash-ledger')).toContainText(LEDGER_HINT)
    const row = ledgerRow(page, REMARK)
    await expect(id(row, 'cash-ledger-type')).toHaveText('出金')

    let d = await openEditX(page)
    await expect(d).toContainText('修改出金 #3')
    await expect(id(d, 'transfer-edit-type-withdrawal')).toBeChecked()
    await expect(d).not.toContainText(FEE_HINT)
    await id(d, 'transfer-edit-type-fee').check()
    await expect(d).toContainText(FEE_HINT)
    await submitEdit(d)

    await expect(id(row, 'cash-ledger-type')).toHaveText('费用')
    await expect(id(row, 'cash-ledger-amount')).toHaveText(m('25.00'))
    expect(await colorOf(id(row, 'cash-ledger-amount'))).toBe('red')
    await expect(id(row, 'cash-ledger-time')).toHaveText('2026-12-15 11:00')
    await expect(id(row, 'cash-ledger-balance')).toHaveText('4,124.35')
    await cash.expectSummary('4,043.70', '0.00', '4,043.70')
    // the withdrawal of 1,000.00 is untouched
    const others = await cash.rows()
    expect(others.filter((r) => r.type === '出金').map((r) => r.amount)).toEqual([m('1,000.00')])

    d = await openEditX(page)
    await expect(d).toContainText('修改费用 #3')
    await expect(id(d, 'transfer-edit-type-fee')).toBeChecked()
    await expect(d).toContainText(FEE_HINT)
    await expect(id(d, 'transfer-edit-amount')).toHaveValue('25.00')
    await expect(id(d, 'transfer-edit-time')).toHaveValue(X_TIME)
    await expect(id(d, 'transfer-edit-remark')).toHaveValue(REMARK)
    await id(d, 'transfer-edit-remark').fill('8 并 1 手续费')
    await submitEdit(d)
    const renamed = ledgerRow(page, '8 并 1 手续费')
    await expect(id(renamed, 'cash-ledger-type')).toHaveText('费用')
    await expect(id(renamed, 'cash-ledger-amount')).toHaveText(m('25.00'))

    await id(renamed, 'cash-ledger-history').click()
    const audits = id(page, 'audit-row')
    await expect(audits).toHaveCount(2)
    await expect(id(audits.nth(0), 'audit-cell-object')).toHaveText('费用 #3')
    await expect(id(audits.nth(0), 'audit-cell-summary')).toHaveText('费用 25.00')
    await expect(id(audits.nth(0), 'audit-cell-changes')).toHaveText(`备注：${REMARK} → 8 并 1 手续费`)
    await expect(id(audits.nth(1), 'audit-cell-operation')).toHaveText('修改')
    await expect(id(audits.nth(1), 'audit-cell-object')).toHaveText('出金 #3')
    await expect(id(audits.nth(1), 'audit-cell-changes')).toHaveText('类型：出金 → 费用')
    await id(audits.nth(1), 'audit-expand').click()
    await expect(id(page, 'audit-detail')).toContainText('费用')
    await expect(id(page, 'audit-detail')).not.toContainText('入金')
  })

  test('录入费用：标题、选中费用才显示说明；保存提示"费用已保存"；流水第一行 −25.00；删除时窗口写费用', async ({ page, cash }) => {
    await setBackendNow(nyInstant('2026-12-14T10:05'))
    await apiTransfer('DEPOSIT', '1000.00', '2026-12-14T09:35')
    await go(page, '/cash')
    const card = id(page, 'cash-transfer-card')
    await expect(card).toContainText('入金 / 出金 / 股息 / 利息 / 费用')
    await expect(card).not.toContainText(FEE_HINT)
    await cash.chooseType('FEE')
    await expect(card).toContainText(FEE_HINT)
    await cash.chooseType('WITHDRAWAL')
    await expect(card).not.toContainText(FEE_HINT)
    await cash.save({ type: 'FEE', amount: '25.00', time: X_TIME, remark: REMARK })
    await cash.expectRows([
      { time: '2026-12-15 11:00', type: '费用', amount: m('25.00'), balance: '975.00', frozen: DASH, note: REMARK },
      { type: '入金', amount: '+1,000.00', balance: '1,000.00' },
    ])
    await cash.expectSummary('975.00', '0.00', '975.00')

    await id(ledgerRow(page, REMARK), 'cash-ledger-delete').click()
    const d = dialog(page, 'transfer-delete-modal')
    await expect(d).toContainText('删除费用 #2')
    await expect(id(d, 'transfer-delete-summary')).toHaveText(`费用 ${m('25.00')}，2026-12-15 11:00`)
    await dialogSettled(d)
    await id(d, 'transfer-delete-confirm').click()
    await expect(d).toBeHidden()
    await cash.expectSummary('1,000.00', '0.00', '1,000.00')
    await id(page, 'nav-audit').click()
    await id(page, 'audit-filter-type-transfer').check()
    await id(page, 'audit-filter-submit').click()
    await expect(id(page, 'audit-row')).toHaveCount(1)
    await expect(id(page, 'audit-cell-operation')).toHaveText('删除')
    await expect(id(page, 'audit-cell-object')).toHaveText('费用 #2')
  })

  test('AC9: 现金不足：录入 1,119.36 被拒，提示原文、已填内容保留；改为 1,119.35 成功，可用 0.00；修改费用同样被拒并保留内容', async ({ page, cash }) => {
    await setBackendNow(nyInstant('2026-12-14T10:05'))
    await apiTransfer('DEPOSIT', '5000.00', '2026-12-14T09:35')
    await sto('QRTV', '40', 'PUT', '119.35')
    await go(page, '/cash')
    await cash.expectSummary('5,119.35', '4,000.00', '1,119.35')
    await cash.fill({ type: 'FEE', amount: '1119.36', time: '2026-12-14T11:00', remark: REMARK })
    await cash.submit.click()
    await expect(cash.submitError).toHaveText('可用现金不足：需要 1,119.36，可用 1,119.35')
    await expect(cash.typeFee).toBeChecked()
    await expect(cash.amount).toHaveValue('1119.36')
    await expect(cash.time).toHaveValue('2026-12-14T11:00')
    await expect(cash.remark).toHaveValue(REMARK)
    await expect(cash.ledgerRows).toHaveCount(2)
    await cash.save({ type: 'FEE', amount: '1119.35' })
    await cash.expectSummary('4,000.00', '4,000.00', '0.00')

    const d = await openEditX(page)
    await id(d, 'transfer-edit-amount').fill('1119.36')
    await id(d, 'transfer-edit-submit').click()
    await expect(id(d, 'transfer-edit-error')).toHaveText(`可用现金不足：修改后 2026-12-14 11:00 时可用现金将变为 ${m('0.01')}`)
    await expect(id(d, 'transfer-edit-type-fee')).toBeChecked()
    await expect(id(d, 'transfer-edit-amount')).toHaveValue('1119.36')
    await id(d, 'transfer-edit-cancel').click()
    await cash.expectSummary('4,000.00', '4,000.00', '0.00')
  })

  test('非法输入和后端报错：0、负数、3 位小数不能提交；保存时 500 显示错误并保留已填内容，恢复后可保存', async ({ page, cash }) => {
    await setBackendNow(nyInstant('2026-12-14T10:05'))
    await apiTransfer('DEPOSIT', '1000.00', '2026-12-14T09:35')
    await go(page, '/cash')
    for (const bad of ['0', '-25', '25.001']) {
      await cash.fill({ type: 'FEE', amount: bad, time: X_TIME, remark: REMARK })
      await cash.submit.click()
      await expect(cash.fieldError(cash.amount).first()).toBeVisible()
    }
    await expect(cash.ledgerRows).toHaveCount(1)

    const url = (u: URL): boolean => u.pathname === '/api/cash/transfers'
    await page.route(url, (r) =>
      r.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: '/api/cash/transfers',
          timestamp: '2026-12-16T22:00:00Z', details: [],
        }),
      }),
    )
    await cash.fill({ amount: '25.00' })
    await cash.submit.click()
    await expect(cash.submitError).toBeVisible()
    await expect(cash.typeFee).toBeChecked()
    await expect(cash.amount).toHaveValue('25.00')
    await expect(cash.remark).toHaveValue(REMARK)
    await page.unroute(url)
    await cash.save({ type: 'FEE' })
    await expect(id(ledgerRow(page, REMARK), 'cash-ledger-type')).toHaveText('费用')
  })
})

test.describe('FEAT-067 账户费用：账户表现、盈亏汇总、首页', () => {
  test('AC2 + AC3: 拆分表费用行：12-14 ~ 12-16 有（红色、前两列 —），12-15 ~ 12-16 没有；合计行前两列只含股票 + 期权', async ({ page }) => {
    await seedJia('FEE')
    await go(page, `/performance${custom('2026-12-14', '2026-12-16')}`)
    await id(page, 'perf-range-pnl').click()
    await expectPerformance(page, AS_FEE)
    expect(await colorOf(id(feeRow(page), 'perf-breakdown-pnl'))).toBe('red')
    const total = id(page, 'perf-breakdown-source-row-total')
    await expect(id(total, 'perf-breakdown-realized')).toHaveText('+68.70')
    await expect(id(total, 'perf-breakdown-unrealized')).toHaveText('+50.65')
    for (const [key, cells] of [
      ['total', ['总值', '10,049.35', '9,143.70', m('905.65')]],
      ['net-invested', ['净投入', '10,000.00', '9,000.00', m('1,000.00')]],
      ['pnl', ['累计盈亏', '+49.35', '+143.70', '+94.35']],
    ] as const) {
      await expect(id(page, `perf-breakdown-value-row-${key}`).locator('td')).toHaveText([...cells])
    }
    await expect(id(page, 'perf-note')).toContainText('入金、出金和股票转入不算盈利；股息、利息计入盈利；账户费用计入亏损。')
    await id(page, 'perf-range-pnl-help').hover()
    await expect(id(page, 'perf-range-pnl-help-text')).toContainText('账户费用不减少净投入，算作亏损。')
    await page.mouse.move(0, 0)
    await test.info().attach('AC2-breakdown', { body: await id(page, 'performance-page').screenshot(), contentType: 'image/png' })

    // the fee is on the first day of this range
    await id(page, 'perf-range-CUSTOM').click()
    await id(page, 'perf-start-date').fill('2026-12-15')
    await id(page, 'perf-end-date').fill('2026-12-16')
    await id(page, 'perf-custom-submit').click()
    await expectPerformance(page, { ...AS_FEE, range: '+279.35', stock: '+200.00', option: '+79.35', fee: null })
  })

  test('AC8: 与待入账零股同在：顺序 股票、期权、费用、待入账零股、合计；跨过整个拆股时只剩费用', async ({ page }) => {
    await seedBing()
    await go(page, `/performance${custom('2026-12-15', '2026-12-16')}`, '2026-12-18T16:45')
    await id(page, 'perf-range-pnl').click()
    await expect(id(page, 'perf-range-pnl')).toHaveText(m('81.00'))
    await expect(labels(page)).toHaveText(['股票', '期权', '费用', '待入账零股', '合计'])
    await expect(feeRow(page).locator('td')).toHaveText(['费用', DASH, DASH, m('15.00')])
    await expect(id(page, 'perf-breakdown-source-row-pending-fraction').locator('td')).toHaveText(['待入账零股', DASH, DASH, m('40.00')])
    await go(page, `/performance${custom('2026-12-15', '2026-12-18')}`, '2026-12-18T16:45')
    await id(page, 'perf-range-pnl').click()
    await expectPerformance(page, {
      net: '2,000.00', cumulative: '+22.00', range: m('28.00'), stock: m('13.00'), option: '0.00', fee: m('15.00'),
    })
  })

  test('AC5: 盈亏分析：组成表的费用行和合计 +143.70 = 累计盈亏；选日期后组成不变（FEAT-069），范围内有费用时另有一行；首页一行小字', async ({ page }) => {
    await seedJia('FEE')
    await go(page, '/pnl-summary')
    const all = { count: '1', realized: '+68.70', before: '+168.70', fees: m('25.00'), total: '+143.70' }
    await expectPnl(page, all)
    expect(await colorOf(id(page, 'pnl-combined-account-fees'))).toBe('red')
    // the tables stay trades only
    await gotoTab(page, 'realized')
    await expect(id(page, 'pnl-symbol-row')).toHaveCount(1)
    await expect(id(page, 'pnl-symbol-total-pnl')).toHaveText('+68.70')
    await expect(id(page, 'pnl-month-total-pnl')).toHaveText('+68.70')
    await expect(id(page, 'pnl-by-symbol')).not.toContainText('25.00')

    await pickCustomRange(page, '2026-12-15', '2026-12-15')
    await expect(id(page, 'pnl-empty')).toHaveText('所选范围内没有平仓记录')
    await expectPnl(page, { ...all, count: '0', realized: '0.00', rangeFees: m('25.00') })
    expect(await colorOf(id(page, 'pnl-account-fees'))).toBe('red')
    await pickCustomRange(page, '2026-12-16', '2026-12-16')
    await expectPnl(page, all)
    await id(page, 'perf-range-ALL').click()
    await expectPnl(page, all)

    await id(page, 'nav-home').click()
    await expectHome(page, [m('25.00'), m('25.00')])
    expect(await colorOf(id(page, 'dashboard-account-fees-total'))).toBe('red')
  })

  test('首页：以前有费用、本月没有 → 本月 0.00', async ({ page }) => {
    await setBackendNow(nyInstant('2026-12-01T09:00'))
    await apiTransfer('DEPOSIT', '1000.00', '2026-11-02T10:00')
    await apiTransfer('FEE', '3.00', '2026-11-30T23:59')
    await go(page, '/', '2026-12-01T10:00')
    await expect(id(page, 'dashboard-account-fees-total')).toHaveText(m('3.00'))
    await expect(id(page, 'dashboard-account-fees-month')).toHaveText('0.00')
    expect(await colorOf(id(page, 'dashboard-account-fees-month'))).toBe('other')
  })

  test('AC10: X 仍是出金：流水是出金；账户表现、盈亏汇总、首页都没有费用行，数字同"出金"列', async ({ page }) => {
    await seedJia('WITHDRAWAL')
    await go(page, `/performance${custom('2026-12-14', '2026-12-16')}`)
    await id(page, 'perf-range-pnl').click()
    await expectPerformance(page, AS_WITHDRAWAL)
    await navAnalysis(page, 'realized')
    await expectPnl(page, { count: '1', realized: '+68.70', before: '+168.70', fees: null, total: '+168.70' })
    await id(page, 'nav-home').click()
    await expectHome(page, null)
    await id(page, 'nav-cash').click()
    await expect(id(ledgerRow(page, REMARK), 'cash-ledger-type')).toHaveText('出金')
  })

  test('AC1 + AC4: 改类型、改金额、改日期、删除后，已打开过的首页、盈亏汇总、账户表现不用刷新就更新', async ({ page, cash }) => {
    await seedJia('WITHDRAWAL')
    await go(page, '/')
    await markDocument(page)
    await expectHome(page, null)
    const visit = async (e: { performance: Parameters<typeof expectPerformance>[1]; before: string; total: string }): Promise<void> => {
      const fee = e.performance.fee
      await navAnalysis(page, 'realized')
      await expectPnl(page, { count: '1', realized: '+68.70', before: e.before, fees: fee, total: e.total })
      await id(page, 'nav-pnl-analysis').click() // default range 全部 = 12-14 ~ 12-16
      await expect(id(page, 'perf-cards')).toBeVisible()
      await id(page, 'perf-range-pnl').click()
      await expectPerformance(page, e.performance)
      await id(page, 'nav-home').click()
      await expectHome(page, fee === null ? null : [fee, fee])
      await id(page, 'nav-cash').click()
      await expect(id(page, 'cash-ledger-row').first()).toBeVisible()
    }
    await visit({ performance: AS_WITHDRAWAL, before: '+168.70', total: '+168.70' })

    let d = await openEditX(page)
    await id(d, 'transfer-edit-type-fee').check()
    await submitEdit(d)
    await visit({ performance: AS_FEE, before: '+168.70', total: '+143.70' })

    d = await openEditX(page)
    await id(d, 'transfer-edit-amount').fill('30.00')
    await submitEdit(d)
    await cash.expectSummary('4,038.70', '0.00', '4,038.70')
    await visit({
      performance: { ...AS_FEE, cumulative: '+138.70', range: '+89.35', fee: m('30.00') }, before: '+168.70', total: '+138.70',
    })

    d = await openEditX(page)
    await id(d, 'transfer-edit-amount').fill('25.00')
    await id(d, 'transfer-edit-time').fill('2026-12-16T12:00')
    await submitEdit(d)
    await expect(id(ledgerRow(page, REMARK), 'cash-ledger-time')).toHaveText('2026-12-16 12:00')
    await visit({ performance: AS_FEE, before: '+168.70', total: '+143.70' })

    await id(ledgerRow(page, REMARK), 'cash-ledger-delete').click()
    const del = dialog(page, 'transfer-delete-modal')
    await dialogSettled(del)
    await id(del, 'transfer-delete-confirm').click()
    await expect(del).toBeHidden()
    await cash.expectSummary('4,068.70', '0.00', '4,068.70')
    await visit({ performance: { ...AS_WITHDRAWAL, net: '9,000.00' }, before: '+168.70', total: '+168.70' })
    await expectNoReload(page)
  })

  test('AC7: 全部账户：费用 −35.00、+84.35、扣除费用后合计 +133.70；首页；合并流水两笔费用都显示"费用"', async ({ page }) => {
    await seedJia('FEE', { withYi: true })
    await go(page, `/performance${custom('2026-12-14', '2026-12-16')}`)
    await id(page, 'account-switcher').click()
    await id(page, 'account-option-all').click()
    await expect(id(page, 'perf-account-name')).toHaveText('全部账户')
    await id(page, 'perf-range-pnl').click()
    await expect(id(page, 'perf-total-value')).toHaveText('11,133.70')
    await expectPerformance(page, {
      net: '11,000.00', cumulative: '+133.70', range: '+84.35', stock: '+50.00', option: '+69.35', fee: m('35.00'),
    })
    await navAnalysis(page, 'realized')
    await expectPnl(page, { count: '1', realized: '+68.70', before: '+168.70', fees: m('35.00'), total: '+133.70' })
    await id(page, 'nav-home').click()
    await expectHome(page, [m('35.00'), m('35.00')])
    await id(page, 'nav-cash').click()
    const fees = id(page, 'cash-ledger-row').filter({ has: id(page, 'cash-ledger-type').filter({ hasText: /^费用$/ }) })
    await expect(id(fees, 'cash-ledger-amount')).toHaveText([m('10.00'), m('25.00')])
    await expect(id(fees, 'cash-ledger-account')).toHaveText([YI, JIA])
    await expect(id(page, 'cash-ledger-edit')).toHaveCount(0)
  })
})
