import type { Locator, Page } from '@playwright/test'
import { gotoTab, navAnalysis, pickCustomRange } from '../support/analysis'
import { nyInstant, setBackendNow } from '../support/clock'
import { apiTransfer, expect, test } from '../support/fixtures'
import {
  colorOf, DASH, dialog, dialogSettled, expectComposition, expectNoReload, go, id, JIA, m, markDocument, seedH, seedJ, shot, submitEdit,
  X_REMARK, X_TIME, YI,
} from '../support/income'

/**
 * FEAT-068 股息、利息计入盈利 (docs/requirements/FEAT-068-dividends-interest-as-profit.md, Q368–Q371; contract
 * docs/api/FEAT-068.md) as the user sees it: 资金, 审计, 盈亏分析 and 首页. Scenario H: support/income.ts. Exact JSON,
 * AC 6 for every endpoint, date / cash / upgrade boundaries: backend/.../systemtest/Feat068*SystemTest.
 */

const DIVIDEND_HINT = '股票分红。填实际到账的日期和金额。算作盈利，不增加净投入，也不改变股票成本。'
const INTEREST_HINT = /券商付给你的利息。算作盈利，不增加净投入。你付给券商的利息请记成["“]费用["”]。/
const LEDGER_HINT = /以前按出金记录的费用、按入金记录的股息和利息，点["“]修改["”]改成对应类型即可。/

const OPTION = ['期权', '+68.70', '0.00', '+68.70']
const STOCK = ['股票', '0.00', '+100.00', '+100.00']
const INTEREST = ['利息', DASH, DASH, '+3.20']
const FEE = ['费用', DASH, DASH, m('25.00')]
const composition = (dividends: string | null, before: string, total: string): string[][] => [
  OPTION, STOCK, ...(dividends === null ? [] : [['股息', DASH, DASH, dividends]]), INTEREST,
  ['扣除费用前', '+68.70', '+100.00', before], FEE, ['合计', '+68.70', '+100.00', total],
]
const AS_DIVIDEND = composition('+45.00', '+216.90', '+191.90')
const AS_DEPOSIT = composition(null, '+171.90', '+146.90')

const ledgerRow = (page: Page, note: string): Locator =>
  id(page, 'cash-ledger-row').filter({ has: id(page, 'cash-ledger-note').filter({ hasText: new RegExp(`^${note}$`) }) })

const openRow = (page: Page, note: string): Promise<void> => id(ledgerRow(page, note), 'cash-ledger-edit').click()

async function openEditX(page: Page): Promise<Locator> {
  await openRow(page, X_REMARK)
  const d = dialog(page, 'transfer-edit-modal')
  await expect(d).toBeVisible()
  return d
}

async function expectCards(page: Page, net: string, cumulative: string, range: string): Promise<void> {
  await expect(id(page, 'perf-net-invested')).toHaveText(net)
  await expect(id(page, 'perf-cumulative-pnl')).toHaveText(cumulative)
  await expect(id(page, 'perf-range-pnl')).toHaveText(range)
}

/** The open table "来自哪里": [label, 区间盈亏] per row. */
async function expectSources(page: Page, rows: [string, string][]): Promise<void> {
  if ((await id(page, 'perf-breakdown-source-table').count()) === 0) await id(page, 'perf-range-pnl').click()
  const trs = page.locator('[data-testid^="perf-breakdown-source-row-"]')
  await expect(trs.locator('td:first-child')).toHaveText(rows.map((r) => r[0]))
  await expect(id(trs, 'perf-breakdown-pnl')).toHaveText(rows.map((r) => r[1]))
}

/** The line under the cards for a range other than 全部 (null = not there). */
async function expectRangeLines(page: Page, dividends: string | null, interest: string | null): Promise<void> {
  for (const [key, label, value] of [['dividends', '股息', dividends], ['interest', '利息', interest]] as const) {
    if (value === null) await expect(id(page, `pnl-${key}-line`)).toHaveCount(0)
    else await expect(id(page, `pnl-${key}-line`)).toHaveText(`所选范围内的${label} ${value}`)
  }
}

/** "total month" of the small lines of 首页, null = no such line. */
async function expectHome(page: Page, dividends: string | null, interest: string | null): Promise<void> {
  const card = id(page, 'dashboard-pnl-card')
  await expect(id(card, 'dashboard-realized-total')).toHaveText('+68.70')
  await expect(id(card, 'dashboard-month-total')).toHaveText('+68.70')
  for (const [key, label, value] of [['dividends', '股息', dividends], ['interest', '利息', interest]] as const) {
    if (value === null) {
      await expect(id(card, `dashboard-${key}`)).toHaveCount(0)
    } else {
      const [total, month] = value.split(' ')
      await expect(id(card, `dashboard-${key}-total`)).toHaveText(total!)
      await expect(id(card, `dashboard-${key}-month`)).toHaveText(month!)
      await expect(id(card, `dashboard-${key}`)).toHaveText(`${label} 总计 ${total}，本月 ${month}`)
    }
  }
}

const attach = async (name: string, body: Buffer): Promise<void> => {
  await test.info().attach(name, { body, contentType: 'image/png' })
}

test.describe('FEAT-068 股息、利息：资金页和审计', () => {
  test('AC1: 把入金改为股息 ZEXA：流水、总现金、审计；再次打开仍是股息和 ZEXA；曲线卡片改为净投入 10,000.00、+191.90', async ({ page, cash }) => {
    await seedH('deposit')
    await go(page, '/pnl-analysis')
    await expectCards(page, '10,045.00', '+146.90', '+137.55') // 全部 starts at the close of 12-14: +9.35
    await expectComposition(page, AS_DEPOSIT)
    await id(page, 'nav-cash').click()
    await cash.expectSummary('5,091.90', '0.00', '5,091.90')
    await expect(id(page, 'cash-ledger')).toContainText(LEDGER_HINT)
    const row = ledgerRow(page, X_REMARK)
    await expect(id(row, 'cash-ledger-type')).toHaveText('入金')

    let d = await openEditX(page)
    await expect(d).toContainText('修改入金 #2')
    await expect(id(d, 'transfer-edit-symbol')).toHaveCount(0)
    await id(d, 'transfer-edit-type-dividend').check()
    await expect(id(d, 'transfer-edit-dividend-hint')).toHaveText(DIVIDEND_HINT)
    await expect(id(d, 'transfer-edit-symbol')).toHaveValue('')
    await id(d, 'transfer-edit-symbol').fill('ZEXA')
    await submitEdit(d)

    await expect(id(row, 'cash-ledger-type')).toHaveText('股息 ZEXA')
    await expect(id(row, 'cash-ledger-amount')).toHaveText('+45.00')
    await expect(id(row, 'cash-ledger-time')).toHaveText('2026-12-21 11:00')
    await expect(id(row, 'cash-ledger-balance')).toHaveText('5,194.35')
    await cash.expectSummary('5,091.90', '0.00', '5,091.90')

    d = await openEditX(page)
    await expect(d).toContainText('修改股息 #2')
    await expect(id(d, 'transfer-edit-type-dividend')).toBeChecked()
    await expect(id(d, 'transfer-edit-symbol')).toHaveValue('ZEXA')
    await expect(id(d, 'transfer-edit-amount')).toHaveValue('45.00')
    await expect(id(d, 'transfer-edit-time')).toHaveValue(X_TIME)
    await expect(id(d, 'transfer-edit-remark')).toHaveValue(X_REMARK)
    await id(d, 'transfer-edit-cancel').click()
    await expect(d).toBeHidden()

    await id(row, 'cash-ledger-history').click()
    const audits = id(page, 'audit-row')
    await expect(audits).toHaveCount(1)
    await expect(id(audits, 'audit-cell-operation')).toHaveText('修改')
    await expect(id(audits, 'audit-cell-object')).toHaveText('入金 #2')
    await expect(id(audits, 'audit-cell-changes')).toContainText('类型：入金 → 股息')
    await expect(id(audits, 'audit-cell-changes')).toContainText('标的：— → ZEXA')

    await id(page, 'nav-pnl-analysis').click()
    await expectCards(page, '10,000.00', '+191.90', '+182.55')
    await expectComposition(page, AS_DIVIDEND)
  })

  test('AC2: 录入：标题；股息有标的和说明，利息有说明没有标的；" zexa " → ZEXA；ZE-XA 字段下报错不保存；留空能保存', async ({ page, cash }) => {
    await seedH('dividend')
    await go(page, '/cash')
    const card = id(page, 'cash-transfer-card')
    await expect(card).toContainText('入金 / 出金 / 股息 / 利息 / 费用')
    for (const type of ['DEPOSIT', 'WITHDRAWAL', 'FEE'] as const) {
      await cash.chooseType(type)
      await expect(cash.symbol).toHaveCount(0)
      await expect(card).not.toContainText('不增加净投入')
    }
    await cash.chooseType('INTEREST')
    await expect(id(card, 'cash-transfer-interest-hint')).toHaveText(INTEREST_HINT)
    await expect(cash.symbol).toHaveCount(0)
    await cash.chooseType('DIVIDEND')
    await expect(id(card, 'cash-transfer-dividend-hint')).toHaveText(DIVIDEND_HINT)
    await expect(card).toContainText('标的（选填）')

    await cash.save({ type: 'DIVIDEND', symbol: ' zexa ', amount: '6.00', time: '2026-12-28T12:00', remark: 'q4' })
    const row = ledgerRow(page, 'q4')
    await expect(id(row, 'cash-ledger-type')).toHaveText('股息 ZEXA')
    await expect(id(row, 'cash-ledger-amount')).toHaveText('+6.00')
    expect(await colorOf(id(row, 'cash-ledger-amount'))).toBe('green')
    await cash.expectSummary('5,097.90', '0.00', '5,097.90')

    const before = await cash.ledgerRows.count()
    await cash.fill({ type: 'DIVIDEND', symbol: 'ZE-XA', amount: '6.00', time: '2026-12-28T12:00', remark: 'bad' })
    await cash.submit.click()
    await expect(cash.fieldError(cash.symbol)).toHaveText('标的只能包含字母、数字和点')
    await cash.symbol.fill('ABCDEFGHIJK')
    await expect(cash.fieldError(cash.symbol).filter({ hasText: '标的最多 10 个字符' })).toBeVisible() // the old one fades out
    await expect(cash.ledgerRows).toHaveCount(before)
    await cash.save({ type: 'DIVIDEND', symbol: '', remark: 'none' })
    await expect(id(ledgerRow(page, 'none'), 'cash-ledger-type')).toHaveText('股息')
    await cash.save({ type: 'INTEREST', amount: '1.00', time: '2026-12-28T13:00', remark: 'int' })
    await expect(id(ledgerRow(page, 'int'), 'cash-ledger-type')).toHaveText('利息')
    await cash.expectSummary('5,104.90', '0.00', '5,104.90')

    await navAnalysis(page, 'overview')
    await expect(id(page, 'perf-net-invested')).toHaveText('10,000.00')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+204.90') // 191.90 + 6.00 + 6.00 + 1.00
  })

  test('填了标的再改选利息：能保存，不带标的；非法金额不能提交；后端 500 时保留已填内容', async ({ page, cash }) => {
    await setBackendNow(nyInstant('2026-12-28T10:05'))
    await apiTransfer('DEPOSIT', '1000.00', '2026-12-14T09:35')
    await go(page, '/cash')
    for (const bad of ['0', '-45', '45.001']) {
      await cash.fill({ type: 'DIVIDEND', symbol: 'ZEXA', amount: bad, time: X_TIME, remark: X_REMARK })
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
          timestamp: '2026-12-28T15:05:00Z', details: [],
        }),
      }),
    )
    await cash.fill({ amount: '45.00' })
    await cash.submit.click()
    await expect(cash.submitError).toBeVisible()
    await expect(cash.typeDividend).toBeChecked()
    await expect(cash.symbol).toHaveValue('ZEXA')
    await expect(cash.amount).toHaveValue('45.00')
    await page.unroute(url)
    await cash.save({ type: 'INTEREST' })
    await expect(id(ledgerRow(page, X_REMARK), 'cash-ledger-type')).toHaveText('利息')
  })

  test('AC9: 删除股息、改为 29.99 被拒并显示原文，记录不变；改为 30.00 成功，总现金 0.00', async ({ page, cash }) => {
    await setBackendNow(nyInstant('2026-12-28T10:05'))
    await apiTransfer('DEPOSIT', '1000.00', '2026-12-14T10:00')
    await apiTransfer('DIVIDEND', '50.00', '2026-12-21T10:00', X_REMARK)
    await apiTransfer('WITHDRAWAL', '1030.00', '2026-12-22T10:00')
    await go(page, '/cash')
    await cash.expectSummary('20.00', '0.00', '20.00')
    await id(ledgerRow(page, X_REMARK), 'cash-ledger-delete').click()
    const del = dialog(page, 'transfer-delete-modal')
    await expect(id(del, 'transfer-delete-summary')).toHaveText('股息 +50.00，2026-12-21 10:00')
    await dialogSettled(del)
    await id(del, 'transfer-delete-confirm').click()
    await expect(del).toContainText(`可用现金不足：删除后 2026-12-22 10:00 时可用现金将变为 ${m('30.00')}`)
    await del.getByRole('button', { name: /取\s*消/ }).click()
    await expect(del).toBeHidden()
    const d = await openEditX(page)
    await id(d, 'transfer-edit-amount').fill('29.99')
    await id(d, 'transfer-edit-submit').click()
    await expect(id(d, 'transfer-edit-error')).toHaveText(`可用现金不足：修改后 2026-12-22 10:00 时可用现金将变为 ${m('0.01')}`)
    await id(d, 'transfer-edit-amount').fill('30.00')
    await submitEdit(d)
    await cash.expectSummary('0.00', '0.00', '0.00')
  })
})

test.describe('FEAT-068 股息、利息：盈亏分析和首页', () => {
  test('AC3 + AC4 + AC5: 组成表；12-18 ~ 12-28 拆分 +182.55；12-21 ~ 12-28 没有股息行、有范围内股息；说明文字；已实现不变', async ({ page }) => {
    await seedH('dividend')
    await go(page, '/pnl-analysis')
    await expectCards(page, '10,000.00', '+191.90', '+182.55')
    await expectComposition(page, AS_DIVIDEND)
    expect(await colorOf(id(page, 'pnl-combined-dividends'))).toBe('green')
    await expectRangeLines(page, null, null) // 全部: only in the table
    await expect(id(page, 'perf-note')).toContainText('入金、出金和股票转入不算盈利；股息、利息计入盈利；账户费用计入亏损。')
    await id(page, 'perf-range-pnl-help').hover()
    await expect(id(page, 'perf-range-pnl-help-text')).toContainText('股息、利息不增加净投入，算作盈利。')
    await page.mouse.move(0, 0)
    await shot(page, attach, 'feat068-overview')

    await pickCustomRange(page, '2026-12-18', '2026-12-28')
    await expectCards(page, '10,000.00', '+191.90', '+182.55')
    await expectSources(page, [
      ['股票', '+100.00'], ['期权', '+59.35'], ['股息', '+45.00'], ['利息', '+3.20'], ['费用', m('25.00')], ['合计', '+182.55'],
    ])
    await expect(id(page, 'perf-breakdown-source-row-dividends').locator('td')).toHaveText(['股息', DASH, DASH, '+45.00'])
    await expect(id(page, 'perf-breakdown-value-row-net-invested').locator('td')).toHaveText(['净投入', '10,000.00', '10,000.00', '0.00'])
    await expectRangeLines(page, '+45.00', '+3.20')
    await shot(page, attach, 'feat068-breakdown')

    await pickCustomRange(page, '2026-12-21', '2026-12-28')
    await expect(id(page, 'perf-range-pnl')).toHaveText('+167.55')
    await expectSources(page, [
      ['股票', '+150.00'], ['期权', '+39.35'], ['利息', '+3.20'], ['费用', m('25.00')], ['合计', '+167.55'],
    ])
    await expectRangeLines(page, '+45.00', '+3.20')
    await expectComposition(page, AS_DIVIDEND)

    await gotoTab(page, 'realized')
    await expect(id(page, 'pnl-total-count')).toHaveText('1')
    await expect(id(page, 'pnl-total')).toHaveText('+68.70')
    await expect(id(page, 'pnl-note')).toContainText('账户费用、股息和利息（见总览）')
  })

  test('AC5 + AC7 + AC8: 改日期、改金额、改回入金、删除后，盈亏分析和首页不用刷新就更新', async ({ page, cash }) => {
    await seedH('dividend')
    await go(page, '/')
    await markDocument(page)
    await expectHome(page, '+45.00 +45.00', '+3.20 +3.20')
    const visit = async (net: string, cumulative: string, range: string, rows: string[][], dividends: string | null): Promise<void> => {
      await navAnalysis(page, 'overview')
      await expectCards(page, net, cumulative, range)
      await expectComposition(page, rows)
      await id(page, 'nav-home').click()
      await expectHome(page, dividends === null ? null : `${dividends} ${dividends}`, '+3.20 +3.20')
      await id(page, 'nav-cash').click()
      await expect(cash.ledgerRows.first()).toBeVisible()
    }
    await id(page, 'nav-cash').click()
    let d = await openEditX(page)
    await id(d, 'transfer-edit-time').fill('2026-12-22T12:00')
    await submitEdit(d)
    await navAnalysis(page, 'overview')
    await pickCustomRange(page, '2026-12-21', '2026-12-28')
    await expect(id(page, 'perf-range-pnl')).toHaveText('+212.55')
    await expectSources(page, [
      ['股票', '+150.00'], ['期权', '+39.35'], ['股息', '+45.00'], ['利息', '+3.20'], ['费用', m('25.00')], ['合计', '+212.55'],
    ])
    await id(page, 'nav-cash').click()

    d = await openEditX(page)
    await id(d, 'transfer-edit-amount').fill('40.00')
    await id(d, 'transfer-edit-time').fill(X_TIME)
    await submitEdit(d)
    await visit('10,000.00', '+186.90', '+177.55', composition('+40.00', '+211.90', '+186.90'), '+40.00')

    d = await openEditX(page)
    await id(d, 'transfer-edit-amount').fill('45.00')
    await id(d, 'transfer-edit-type-deposit').check()
    await expect(id(d, 'transfer-edit-symbol')).toHaveCount(0)
    await submitEdit(d)
    await expect(id(ledgerRow(page, X_REMARK), 'cash-ledger-type')).toHaveText('入金')
    await visit('10,045.00', '+146.90', '+137.55', AS_DEPOSIT, null)

    await id(ledgerRow(page, X_REMARK), 'cash-ledger-delete').click()
    const del = dialog(page, 'transfer-delete-modal')
    await dialogSettled(del)
    await id(del, 'transfer-delete-confirm').click()
    await expect(del).toBeHidden()
    await cash.expectSummary('5,046.90', '0.00', '5,046.90')
    await visit('10,000.00', '+146.90', '+137.55', AS_DEPOSIT, null)
    await expectNoReload(page)
  })

  test('AC6: X 是入金和股息时，持仓页、已平仓页、已实现和交易分析 tab 的文字全部相同', async ({ page }) => {
    await seedH('deposit')
    await go(page, '/positions')
    const read = async (): Promise<string[]> => {
      const out: string[] = []
      await id(page, 'nav-home').click()
      await id(page, 'nav-positions').click()
      await expect(id(page, 'stock-position-row')).toHaveCount(1)
      await expect(id(page, 'stock-position-row')).toContainText('5,000.00')
      await expect(id(page, 'stock-position-row')).toContainText('+100.00')
      out.push(await id(page, 'stock-position-row').innerText())
      await id(page, 'nav-closed').click()
      await expect(id(page, 'closed-row')).toHaveCount(1)
      await expect(id(page, 'closed-row')).toContainText('+68.70')
      out.push(await id(page, 'closed-row').innerText())
      await navAnalysis(page, 'realized')
      await expect(id(page, 'pnl-total')).toHaveText('+68.70')
      out.push(await id(page, 'pnl-total-line').innerText(), await id(page, 'pnl-month-row').innerText())
      await gotoTab(page, 'trades')
      await expect(id(page, 'stats-win-loss-included')).toHaveText('1')
      out.push(await id(page, 'statistics-page').innerText())
      return out
    }
    const before = await read()
    await id(page, 'nav-cash').click()
    const d = await openEditX(page)
    await id(d, 'transfer-edit-type-dividend').check()
    await id(d, 'transfer-edit-symbol').fill('ZEXA')
    await submitEdit(d)
    expect(await read()).toEqual(before)
  })

  test('AC7: 全部账户：+193.70，利息 +5.00；首页；流水显示"股息 ZEXA"和账户、只读、没有流水上方的说明', async ({ page }) => {
    await seedH('dividend', { withYi: true })
    await go(page, '/pnl-analysis')
    await id(page, 'account-switcher').click()
    await id(page, 'account-option-all').click()
    await expect(id(page, 'perf-account-name')).toHaveText('全部账户')
    await expect(id(page, 'perf-total-value')).toHaveText('12,193.70')
    await expect(id(page, 'perf-net-invested')).toHaveText('12,000.00')
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+193.70')
    await expectComposition(page, [
      OPTION, STOCK, ['股息', DASH, DASH, '+45.00'], ['利息', DASH, DASH, '+5.00'], ['扣除费用前', '+68.70', '+100.00', '+218.70'], FEE,
      ['合计', '+68.70', '+100.00', '+193.70'],
    ])
    await id(page, 'nav-home').click()
    await expectHome(page, '+45.00 +45.00', '+5.00 +5.00')
    await expect(id(page, 'dashboard-account-fees-total')).toHaveText(m('25.00'))
    await id(page, 'nav-cash').click()
    const income = id(page, 'cash-ledger-row').filter({ has: id(page, 'cash-ledger-type').filter({ hasText: /^(股息|利息)/ }) })
    await expect(id(income, 'cash-ledger-type')).toHaveText(['利息', '利息', '股息 ZEXA'])
    expect((await id(income, 'cash-ledger-account').allTextContents()).map((t) => t.trim()).sort()).toEqual([JIA, JIA, YI].sort())
    await expect(id(page, 'cash-ledger-edit')).toHaveCount(0)
    await expect(id(page, 'cash-ledger')).not.toContainText('改成对应类型')
  })

  test('AC10 和首页本月：没有股息、利息时没有新增的行；只有以前的 → 本月 0.00', async ({ page }) => {
    await setBackendNow(nyInstant('2026-12-01T09:00'))
    await apiTransfer('DEPOSIT', '1000.00', '2026-11-02T10:00')
    await go(page, '/', '2026-12-01T10:00')
    await expect(id(page, 'dashboard-realized-total')).toHaveText('0.00')
    for (const key of ['dividends', 'interest']) await expect(id(page, `dashboard-${key}`)).toHaveCount(0)
    await navAnalysis(page, 'overview')
    await expectComposition(page, [['期权', '0.00', '0.00', '0.00'], ['股票', '0.00', '0.00', '0.00'], ['合计', '0.00', '0.00', '0.00']])
    await apiTransfer('DIVIDEND', '3.00', '2026-11-30T23:59')
    await page.goto('/')
    await expect(id(page, 'dashboard-dividends')).toHaveText('股息 总计 +3.00，本月 0.00')
    expect(await colorOf(id(page, 'dashboard-dividends-month'))).toBe('other')
    await expect(id(page, 'dashboard-interest')).toHaveCount(0)
  })
})

for (const width of [1280, 375]) {
  test.describe(`FEAT-068 / FEAT-070 宽度 ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('资金页、修改窗口、总览、已实现、首页、策略卡片：不撑宽页面，新的行和字段都在屏幕内', async ({ page, cash }) => {
      await seedJ()
      const inside = async (what: Locator, where: string): Promise<void> => {
        const box = (await what.boundingBox())!
        expect(box.x, where).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width, where).toBeLessThanOrEqual(width + 1)
      }
      const noPageScroll = async (where: string): Promise<void> => {
        const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth] as const)
        expect.soft(scroll, `${where}: page width`).toBeLessThanOrEqual(client)
      }
      await go(page, '/pnl-analysis')
      await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+246.90')
      await inside(id(page, 'pnl-combined-dividends'), 'composition 股息')
      await noPageScroll('总览')
      await shot(page, attach, `${width}-overview`)
      await pickCustomRange(page, '2026-12-18', '2026-12-28')
      await id(page, 'perf-range-pnl').click()
      await expect(id(page, 'perf-breakdown-source-row-dividends')).toBeVisible()
      await inside(id(page, 'pnl-interest-line'), 'range line')
      await noPageScroll('区间拆分')
      await shot(page, attach, `${width}-breakdown`)
      await id(page, 'perf-range-ALL').click()
      await gotoTab(page, 'realized')
      await expect(id(page, 'pnl-symbol-row')).toHaveCount(4)
      const dividends = id(page, 'pnl-symbol-total-dividends')
      await dividends.scrollIntoViewIfNeeded()
      await inside(dividends, '股息 column can be reached')
      await noPageScroll('已实现')
      await shot(page, attach, `${width}-realized`)

      await page.goto('/')
      await expect(id(page, 'dashboard-dividends')).toBeVisible()
      await inside(id(page, 'dashboard-dividends'), 'home')
      await noPageScroll('首页')
      await shot(page, attach, `${width}-home`)
      await page.goto('/strategies')
      await expect(id(page, 'underlying-pnl-dividends')).toHaveText('+45.00')
      await inside(id(page, 'underlying-pnl-dividends'), 'card 股息')
      await inside(id(page, 'underlying-pnl-total'), 'card 合计')
      await noPageScroll('策略')
      await shot(page, attach, `${width}-strategies`)

      await page.goto('/cash')
      await cash.chooseType('DIVIDEND')
      await inside(cash.symbol, 'symbol field')
      await inside(cash.typeFee, 'last type')
      await noPageScroll('资金页')
      await shot(page, attach, `${width}-cash`)
      await openRow(page, X_REMARK)
      const d = dialog(page, 'transfer-edit-modal')
      await expect(id(d, 'transfer-edit-symbol')).toHaveValue('ZEXA')
      await page.waitForTimeout(500) // opening animation
      for (const f of ['symbol', 'type-fee', 'submit']) await inside(id(d, `transfer-edit-${f}`), `dialog ${f}`)
      await shot(page, attach, `${width}-edit`)
    })
  })
}
