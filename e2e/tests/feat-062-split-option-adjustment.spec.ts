import type { Locator, Page } from '@playwright/test'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant } from '../support/clock'
import { apiTransfer, expect, MINUS, test } from '../support/fixtures'
import { apiTrade } from '../support/trade'

/**
 * FEAT-062 拆股 / 合股时的期权处理 E2E (docs/requirements/FEAT-062-split-option-adjustment.md AC 1–9, contract
 * docs/api/FEAT-062.md). Fixed clock (backend + browser): 2026-12-08 Tue 10:00 New York unless a test moves it. ZEXA /
 * ZEXA1 are fictional tickers, accounts 账户2 / 账户4 are fictional. The DB is reset before each test (ids restart at 1).
 *
 *   Scenario P (account 2): T1 = 转入 ZEXA 100 股 1,000.00 (2026-10-01) = stock #1; C5 = STO ZEXA 2027-01-15 5C 1 张
 *   净额 13.80 (11-25 10:00) = option #1 → 现金 13.80. "记 8 : 1" = 生效日 2026-12-07, 8 : 1, 新代码 ZEXA1 → stock #2,
 *   SPLIT_REMOVE option #2, SPLIT_OPEN option #3, adjusted contract #1.
 *
 * Test ids — existing (frontend-dev FEAT-062 work in progress): 拆股对话框试算区 split-preview-options /
 * split-preview-option-row[data-contract] 内 split-preview-option-old / split-preview-option-carry、新代码输入框
 * split-option-new-symbol、split-option-problem、split-option-error；交易列表 trade-cell-action / trade-cell-split /
 * trade-split-hint. Greeks: position-greeks-iv[data-status]; summary greeks-summary-row[data-symbol] 内
 * greeks-summary-excluded-note.
 * Proposed for the option position row (to be confirmed by frontend-dev, listed in the test report):
 *   position-adjusted-tag（文字 adjustmentLabel）、position-valuation-label（文字 valuationLabel）、
 *   position-deliverable-cash-set（设置交割现金按钮）→ deliverable-cash-modal：deliverable-cash-contract、
 *   deliverable-cash-input、deliverable-cash-submit、deliverable-cash-cancel、deliverable-cash-error.
 */

const NOW = nyInstant('2026-12-08T10:00')
const SYM = 'ZEXA'
const EXP = '2027-01-15'
const C5_OLD = 'ZEXA 2027-01-15 5 C'
const C5_NEW = 'ZEXA1 2027-01-15 5 C'
const R7_OPTION =
  'ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 ZEXA 期权记录；如需更正，请先删除该记录'

// ------------------------------------------------------------------------------------------------ seeding (API)

async function api(method: string, path: string, body?: unknown, expected = 201): Promise<Record<string, unknown>> {
  const r = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  if (r.status !== expected) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? (JSON.parse(text) as Record<string, unknown>) : {}
}

async function transferIn(shares: number, amount: string, date: string): Promise<number> {
  return (await api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol: SYM, shares, amount, tradeDate: date, note: null })).id as number
}

interface Adj {
  expirationDate: string
  strike: string
  optionType: 'CALL' | 'PUT'
  newSymbol: string
}

async function apiSplit(ratioOld: number, ratioNew: number, optionAdjustments: Adj[]): Promise<number> {
  return (await api('POST', '/api/stock-splits', { symbol: SYM, effectiveDate: '2026-12-07', ratioOld, ratioNew, note: null, optionAdjustments })).id as number
}

const ADJ_5C: Adj = { expirationDate: EXP, strike: '5', optionType: 'CALL', newSymbol: 'ZEXA1' }

async function apiClose(action: 'BTC' | 'STC', symbol: string, strike: string, type: 'CALL' | 'PUT', net: string, at: string): Promise<number> {
  return (await api('POST', '/api/option-trades/closes', {
    symbol, expirationDate: EXP, strike, optionType: type, action, contracts: 1, netAmount: net, tradedAtLocal: at, note: null,
  })).id as number
}

async function price(p: string): Promise<void> {
  await api('PUT', `/api/market-data/overrides/underlyings/${SYM}`, { price: p }, 200)
}

async function optionTradeCount(): Promise<number> {
  return (await api('GET', '/api/option-trades?size=100', undefined, 200)).totalItems as number
}

async function stockTradeCount(): Promise<number> {
  return (await api('GET', '/api/stock-trades?size=100', undefined, 200)).totalItems as number
}

async function newAccount(name: string, id: number): Promise<void> {
  setApiAccount(null)
  expect((await api('POST', '/api/accounts', { name, brokerNote: null })).id).toBe(id)
  setApiAccount(id)
}

/** The browser starts on {@code id} (only if nothing was chosen yet). */
async function browserAccount(page: Page, id: number): Promise<void> {
  await page.addInitScript((acc) => {
    if (localStorage.getItem('option-mgr.accountId') === null) localStorage.setItem('option-mgr.accountId', acc)
  }, String(id))
}

/** Scenario P in account 2 (API account left at 2; the browser opens on account 2). */
async function scenarioP(page: Page): Promise<void> {
  await fixNow(page, NOW)
  await newAccount('账户2', 2)
  expect(await transferIn(100, '1000.00', '2026-10-01')).toBe(1)
  expect((await apiTrade({ action: 'STO', symbol: SYM, expiration: EXP, strike: '5', type: 'CALL', netAmount: '13.80', time: '2026-11-25T10:00' })).id).toBe(1)
  await browserAccount(page, 2)
}

/** Scenario P + 记 8 : 1 (ZEXA1) through the API; returns the split id (2). */
async function scenarioPWithSplit(page: Page): Promise<number> {
  await scenarioP(page)
  const id = await apiSplit(8, 1, [ADJ_5C])
  expect(id).toBe(2)
  return id
}

// ------------------------------------------------------------------------------------------------ page helpers

class Ui {
  constructor(readonly page: Page) {}

  id(testId: string): Locator {
    return this.page.getByTestId(testId)
  }

  dialog(testId: string): Locator {
    return this.page.getByTestId(testId).getByRole('dialog')
  }

  stockRow(accountId = 2): Locator {
    return this.page.locator(`[data-testid="stock-position-row"][data-symbol="${SYM}"][data-account-id="${accountId}"]`)
  }

  row(contract: string): Locator {
    return this.page.locator(`[data-testid="position-row"][data-contract="${contract}"]`)
  }

  tradeRow(id: number): Locator {
    return this.page.locator(`[data-testid="trade-row"][data-trade-id="${id}"]`)
  }

  stockTradeRow(id: number): Locator {
    return this.page.locator(`[data-testid="stock-row"][data-stock-trade-id="${id}"]`)
  }

  async openPositions(): Promise<void> {
    await this.page.goto('/positions')
    await expect(this.id('positions-as-of')).toBeVisible()
  }

  async openSplitDialog(): Promise<Locator> {
    await this.stockRow().getByTestId('stock-position-split').click()
    const d = this.dialog('split-modal')
    await expect(d).toBeVisible()
    await d.getByTestId('split-effective-date').fill('2026-12-07')
    await d.getByTestId('split-ratio-old').fill('8')
    await d.getByTestId('split-ratio-new').fill('1')
    return d
  }

  async showGreeks(): Promise<void> {
    const t = this.id('positions-greeks-toggle')
    if ((await t.getAttribute('aria-checked')) !== 'true') await t.click()
    await expect(t).toHaveAttribute('aria-checked', 'true')
  }

  async expectValuation(contract: string, mv: string, pnl: string, label: string | null): Promise<void> {
    const r = this.row(contract)
    await expect(r.getByTestId('position-market-value')).toHaveText(mv)
    await expect(r.getByTestId('position-unrealized-pnl')).toHaveText(pnl)
    if (label === null) await expect(r.getByTestId('position-valuation-label')).toHaveCount(0)
    else await expect(r.getByTestId('position-valuation-label')).toHaveText(label)
  }

  async setDeliverableCash(contract: string, cash: string): Promise<void> {
    await this.row(contract).getByTestId('position-deliverable-cash-set').click()
    const m = this.dialog('deliverable-cash-modal')
    await expect(m).toBeVisible()
    await m.getByTestId('deliverable-cash-input').fill(cash)
    await m.getByTestId('deliverable-cash-submit').click()
  }

  async setMark(contract: string, mark: string): Promise<void> {
    await this.row(contract).getByTestId('position-mark-set').click()
    const modal = this.dialog('manual-quote-modal')
    await expect(modal).toBeVisible()
    await modal.getByTestId('manual-quote-price').fill(mark)
    await modal.getByTestId('manual-quote-submit').click()
    await expect(modal).toHaveCount(0)
  }

  async cashTotal(): Promise<Locator> {
    await this.page.goto('/cash')
    return this.id('cash-summary-total')
  }
}

test.afterEach(() => {
  setApiAccount(1)
})

test.describe('FEAT-062 拆股 / 合股时的期权处理', () => {
  test('AC1 / AC2 持仓页记 8 : 1：试算期权区 ZEXA 5C 空头 1 张、开仓净额 13.80，预填 ZEXA1，结转 13.80、每张交割 12 股 + 现金（未定）、覆盖 12 股，不产生记录；保存后 ZEXA 12 股，ZEXA1 5C 空头（调整后标签、开仓净额 13.80、批次 11-25 10:00），交易列表拆股移除 / 拆股调整开仓，现金 13.80', async ({ page }) => {
    await scenarioP(page)
    const ui = new Ui(page)
    await ui.openPositions()
    await expect(ui.row(C5_OLD)).toBeVisible()
    const d = await ui.openSplitDialog()
    await d.getByTestId('split-preview-button').click()

    await expect(d.getByTestId('split-preview-summary')).toHaveText('调整前 100 股 → 调整后 12 股，零股 0.5000 股（成本 40.00，待现金入账）')
    const opt = d.getByTestId('split-preview-option-row')
    await expect(opt).toHaveCount(1)
    await expect(opt).toHaveAttribute('data-contract', C5_OLD)
    await expect(opt.getByTestId('split-preview-option-old')).toHaveText('ZEXA 2027-01-15 5C 空头 1 张，开仓净额 13.80')
    await expect(opt.getByTestId('split-option-new-symbol')).toHaveValue('ZEXA1')
    await expect(opt).toContainText('请按券商显示的新代码填写')
    await expect(opt.getByTestId('split-preview-option-carry')).toHaveText('结转开仓净额 13.80（每张 13.80）；每张交割 12 股 + 现金（未定）；覆盖 12 股')
    await expect(opt.getByTestId('split-option-problem')).toHaveCount(0)
    expect(await optionTradeCount()).toBe(1) // 试算不产生记录
    expect(await stockTradeCount()).toBe(1)

    await d.getByTestId('split-submit').click()
    await expect(ui.dialog('split-modal')).toHaveCount(0)
    await expect(ui.stockRow().getByTestId('stock-position-shares')).toHaveText('12')
    await expect(ui.row(C5_OLD)).toHaveCount(0)
    const r = ui.row(C5_NEW)
    await expect(r).toBeVisible()
    await expect(r.getByTestId('position-adjusted-tag')).toHaveText('调整后（每张 12 股 + 现金）')
    await expect(r.getByTestId('position-cell-direction')).toContainText('空头')
    await expect(r.getByTestId('position-cell-contracts')).toHaveText('1')
    await expect(r.getByTestId('position-cell-opening-net')).toHaveText('+13.80')
    await expect(r.getByTestId('position-cell-average-net')).toHaveText('+13.80')
    await expect(r.getByTestId('position-assign')).toHaveCount(0)
    await expect(r.getByTestId('position-exercise')).toHaveCount(0)
    await expect(r.getByTestId('position-adjust-expiration')).toHaveCount(0)
    await expect(r.getByTestId('position-close')).toBeVisible()
    await expect(r.getByTestId('position-deliverable-cash-set')).toBeVisible()
    await r.getByTestId('position-expand').click()
    const lots = page.getByTestId('position-lots')
    await expect(lots.getByTestId('lot-cell-time')).toHaveText(/2026-11-25 10:00/)
    await expect(lots.getByTestId('lot-cell-net-amount')).toHaveText('+13.80')

    await page.goto('/trades')
    await expect(ui.tradeRow(3).getByTestId('trade-cell-action')).toHaveText('拆股调整开仓')
    await expect(ui.tradeRow(3).getByTestId('trade-cell-contract')).toContainText('ZEXA1')
    await expect(ui.tradeRow(3).getByTestId('trade-cell-split')).toContainText('合股 8 : 1')
    await expect(ui.tradeRow(2).getByTestId('trade-cell-action')).toHaveText('拆股移除')
    for (const id of [2, 3]) {
      await expect(ui.tradeRow(id).getByTestId('trade-edit')).toHaveCount(0)
      await expect(ui.tradeRow(id).getByTestId('trade-delete')).toHaveCount(0)
      await expect(ui.tradeRow(id).getByTestId('trade-split-hint')).toBeVisible()
    }
    await page.goto('/closed')
    await expect(page.getByTestId('closed-row')).toHaveCount(0) // 拆股移除不进已平仓
    await expect(await ui.cashTotal()).toHaveText('13.80')
  })

  test('AC8 新代码校验：清空 → 请填写 ZEXA 2027-01-15 5C 调整后的代码；ZEXA → 调整后代码不能与标的相同；不产生记录；改为 zexa1 后保存成功', async ({ page }) => {
    await scenarioP(page)
    const ui = new Ui(page)
    await ui.openPositions()
    const d = await ui.openSplitDialog()
    await d.getByTestId('split-preview-button').click()
    const input = d.getByTestId('split-option-new-symbol')
    await expect(input).toHaveValue('ZEXA1')

    await input.fill('')
    await d.getByTestId('split-submit').click()
    await expect(d.getByTestId('split-option-error')).toHaveText('请填写 ZEXA 2027-01-15 5C 调整后的代码')
    await input.fill('ZEXA')
    await d.getByTestId('split-submit').click()
    await expect(d.getByTestId('split-option-error')).toHaveText('调整后代码不能与标的相同')
    expect(await stockTradeCount()).toBe(1)
    expect(await optionTradeCount()).toBe(1)

    await input.fill('zexa1')
    await expect(d.getByTestId('split-option-error')).toHaveCount(0)
    await d.getByTestId('split-submit').click()
    await expect(ui.dialog('split-modal')).toHaveCount(0)
    await expect(ui.row(C5_NEW)).toBeVisible()
  })

  test('新代码已存在：试算行显示「ZEXA1 2027-01-15 5C 已存在」；保存 → 提示同样文案；改为 ZEXA2 → 成功', async ({ page }) => {
    await scenarioP(page)
    await apiTrade({ action: 'BTO', symbol: 'ZEXA1', expiration: EXP, strike: '5', type: 'CALL', netAmount: '1.00', time: '2026-11-26T10:00' })
    await apiClose('STC', 'ZEXA1', '5', 'CALL', '1.00', '2026-11-27T10:00')
    const ui = new Ui(page)
    await ui.openPositions()
    const d = await ui.openSplitDialog()
    await d.getByTestId('split-preview-button').click()
    await expect(d.getByTestId('split-option-problem')).toHaveText('ZEXA1 2027-01-15 5C 已存在')
    await d.getByTestId('split-submit').click()
    await expect(d.getByTestId('split-error')).toHaveText('ZEXA1 2027-01-15 5C 已存在')
    await expect(d.getByTestId('split-error')).toHaveAttribute('data-error-code', 'STOCK_SPLIT_ADJUSTED_CONTRACT_EXISTS')
    expect(await stockTradeCount()).toBe(1)

    await d.getByTestId('split-option-new-symbol').fill('ZEXA2')
    await expect(d.getByTestId('split-option-problem')).toHaveCount(0)
    await d.getByTestId('split-submit').click()
    await expect(ui.dialog('split-modal')).toHaveCount(0)
    await expect(ui.row('ZEXA2 2027-01-15 5 C')).toBeVisible()
  })

  test('AC4 / AC5 现价 40.00 → 市值 0.00、未实现 +13.80（按交割物估值、交割现金未定），Greeks —、组合 Greeks 注明 1 个调整后合约；设交割现金 22.50 → −2.50 / +11.30、按交割物估值、标签带 22.50、审计 — → 22.50；手动 mark 0.10 → −10.00 / +3.80（手动 mark）；清除 → −2.50', async ({ page }) => {
    await scenarioPWithSplit(page)
    await price('40.00')
    const ui = new Ui(page)
    await ui.openPositions()
    await ui.expectValuation(C5_NEW, '0.00', '+13.80', '按交割物估值、交割现金未定')
    await ui.showGreeks()
    const iv = ui.row(C5_NEW).getByTestId('position-greeks-iv')
    await expect(iv).toHaveText('—')
    await expect(iv).toHaveAttribute('data-status', 'NOT_APPLICABLE')
    await expect(ui.row(C5_NEW).getByTestId('position-greeks-delta')).toHaveText('—')
    const g = page.locator(`[data-testid="greeks-summary-row"][data-symbol="${SYM}"]`)
    await expect(g.getByTestId('greeks-summary-excluded-note')).toHaveText('1 个调整后合约不算 Greeks，未计入')

    // 交割现金 22.50
    await ui.setDeliverableCash(C5_NEW, '22.50')
    await expect(ui.dialog('deliverable-cash-modal')).toHaveCount(0)
    await ui.expectValuation(C5_NEW, `${MINUS}2.50`, '+11.30', '按交割物估值')
    await expect(ui.row(C5_NEW).getByTestId('position-adjusted-tag')).toHaveText('调整后（每张 12 股 + 现金 22.50）')

    // 手动 mark 0.10 优先
    await ui.setMark(C5_NEW, '0.10')
    await ui.expectValuation(C5_NEW, `${MINUS}10.00`, '+3.80', '手动 mark')
    await ui.row(C5_NEW).getByTestId('position-mark-clear').click()
    await ui.expectValuation(C5_NEW, `${MINUS}2.50`, '+11.30', '按交割物估值')

    await page.goto('/audit')
    const a = page.getByTestId('audit-row').first()
    await expect(a.getByTestId('audit-cell-summary')).toHaveText('调整后合约 ZEXA1 2027-01-15 5C（合股 8 : 1）')
    await expect(a.getByTestId('audit-cell-changes')).toContainText('每张交割现金：— → 22.50')
  })

  test('AC4 现价 45.00 → 市值 −40.00、未实现 −26.20；ZEXA 无报价 → 无报价', async ({ page }) => {
    await scenarioPWithSplit(page)
    await price('45.00')
    const ui = new Ui(page)
    await ui.openPositions()
    await ui.expectValuation(C5_NEW, `${MINUS}40.00`, `${MINUS}26.20`, '按交割物估值、交割现金未定')
    await api('DELETE', `/api/market-data/overrides/underlyings/${SYM}`, undefined, 204)
    await ui.openPositions()
    await expect(ui.row(C5_NEW).getByTestId('position-unrealized-pnl')).toHaveText('无报价')
    await expect(ui.row(C5_NEW).getByTestId('position-valuation-label')).toHaveCount(0)
  })

  test('交割现金校验：−1 → 每张交割现金不能为负数（对话框内提示，保留输入）；1.005 → 最多 2 位小数', async ({ page }) => {
    await scenarioPWithSplit(page)
    const ui = new Ui(page)
    await ui.openPositions()
    await ui.setDeliverableCash(C5_NEW, '-1')
    const m = ui.dialog('deliverable-cash-modal')
    await expect(m.getByTestId('deliverable-cash-contract')).toContainText('ZEXA1 2027-01-15 5')
    await expect(m).toContainText('每张交割现金不能为负数')
    await m.getByTestId('deliverable-cash-input').fill('1.005')
    await m.getByTestId('deliverable-cash-submit').click()
    await expect(m).toContainText('每张交割现金最多 2 位小数')
    await m.getByTestId('deliverable-cash-cancel').click()
    await expect(m).toHaveCount(0)
    await expect(ui.row(C5_NEW).getByTestId('position-adjusted-tag')).toHaveText('调整后（每张 12 股 + 现金）')
  })

  test('AC6 持仓页 BTC ZEXA1 5C 实付 5.00 → 已实现 +8.80，ZEXA1 行消失，已平仓 +8.80，现金 8.80', async ({ page }) => {
    await scenarioPWithSplit(page)
    const ui = new Ui(page)
    await ui.openPositions()
    await ui.row(C5_NEW).getByTestId('position-close').click()
    const m = page.getByTestId('close-trade-modal')
    await expect(m.getByRole('dialog')).toBeVisible()
    await expect(m.getByTestId('close-trade-lot-row')).toHaveCount(1)
    await expect(m.getByTestId('close-trade-lot-time')).toHaveText(/2026-11-25 10:00/)
    await m.getByTestId('close-trade-net-amount').fill('5.00')
    await m.getByTestId('close-trade-time').fill('2026-12-08T09:45')
    await m.getByTestId('close-trade-submit').click()
    await expect(m.getByTestId('close-trade-confirmation-realized-pnl')).toHaveText('+8.80')
    await m.getByTestId('close-trade-done').click()
    await expect(ui.row(C5_NEW)).toHaveCount(0)
    await page.goto('/closed')
    await expect(page.getByTestId('closed-pnl-total')).toHaveText('+8.80')
    await expect(page.getByTestId('closed-row')).toHaveCount(1)
    await expect(await ui.cashTotal()).toHaveText('8.80')
  })

  test('AC6 时钟 2027-01-15 17:30：作废 ZEXA1 5C → 已实现 +13.80', async ({ page }) => {
    await scenarioPWithSplit(page)
    await fixNow(page, nyInstant('2027-01-15T17:30'))
    const ui = new Ui(page)
    await ui.openPositions()
    await ui.row(C5_NEW).getByTestId('position-expire').click()
    const m = page.getByTestId('expire-modal')
    await expect(m.getByRole('dialog')).toBeVisible()
    await m.getByTestId('expire-submit').click()
    await expect(m.getByTestId('expire-result-pnl')).toHaveText('+13.80')
    await m.getByTestId('expire-done').click()
    await expect(ui.row(C5_NEW)).toHaveCount(0)
  })

  test('AC7 账户 4：put 与多头，记 8 : 1（都为 ZEXA1）→ 5P 空头 +20.00、冻结 500.00，3P 多头 −8.00；现价 40.00 → 5P −20.00 / 0.00，3P 0.00 / −8.00；现金 1,012.00', async ({ page }) => {
    await fixNow(page, NOW)
    await newAccount('账户2', 2)
    await newAccount('账户3', 3)
    await newAccount('账户4', 4)
    await apiTransfer('DEPOSIT', '1000.00', '2026-11-01T09:00')
    await transferIn(16, '160.00', '2026-11-01')
    await apiTrade({ action: 'STO', symbol: SYM, expiration: EXP, strike: '5', type: 'PUT', netAmount: '20.00', time: '2026-11-25T10:00' })
    await apiTrade({ action: 'BTO', symbol: SYM, expiration: EXP, strike: '3', type: 'PUT', netAmount: '8.00', time: '2026-11-25T10:05' })
    await apiSplit(8, 1, [
      { expirationDate: EXP, strike: '5', optionType: 'PUT', newSymbol: 'ZEXA1' },
      { expirationDate: EXP, strike: '3', optionType: 'PUT', newSymbol: 'ZEXA1' },
    ])
    await price('40.00')
    await browserAccount(page, 4)
    const ui = new Ui(page)
    await ui.openPositions()
    await expect(ui.stockRow(4).getByTestId('stock-position-shares')).toHaveText('2')
    const p5 = ui.row('ZEXA1 2027-01-15 5 P')
    const p3 = ui.row('ZEXA1 2027-01-15 3 P')
    await expect(p5.getByTestId('position-cell-opening-net')).toHaveText('+20.00')
    await expect(p5.getByTestId('position-cell-frozen')).toHaveText('500.00')
    await expect(p3.getByTestId('position-cell-opening-net')).toHaveText(`${MINUS}8.00`)
    await ui.expectValuation('ZEXA1 2027-01-15 5 P', `${MINUS}20.00`, '0.00', '按交割物估值、交割现金未定')
    await ui.expectValuation('ZEXA1 2027-01-15 3 P', '0.00', `${MINUS}8.00`, '按交割物估值、交割现金未定')
    await expect(await ui.cashTotal()).toHaveText('1,012.00')
  })

  test('AC9 已记 8 : 1：修改 11-25 的 STO → 显示期权锁定提示；ZEXA1 已平仓时删除合股 → 请先删除平仓；删除平仓后删除合股 → 恢复 ZEXA 100 股、ZEXA 5C 空头', async ({ page }) => {
    const split = await scenarioPWithSplit(page)
    const btc = await apiClose('BTC', 'ZEXA1', '5', 'CALL', '5.00', '2026-12-08T09:45')
    const ui = new Ui(page)

    await page.goto('/trades')
    await ui.tradeRow(1).getByTestId('trade-edit').click()
    const e = page.getByTestId('trade-edit-modal').getByRole('dialog')
    await expect(e).toBeVisible()
    await e.getByTestId('trade-edit-net-amount').fill('14.00')
    await e.getByTestId('trade-edit-submit').click()
    await expect(e).toContainText(R7_OPTION)

    await page.goto('/stocks')
    await ui.stockTradeRow(split).getByTestId('stock-split-delete').click()
    await page.getByTestId('stock-delete-confirm').click()
    await expect(page.getByTestId('stock-delete-error')).toHaveText('请先删除 ZEXA1 2027-01-15 5C 的平仓（2026-12-08 09:45 BTC 1 张）')
    await page.getByTestId('stock-delete-cancel').click()

    await api('DELETE', `/api/option-trades/${btc}`, undefined, 204)
    await page.goto('/stocks')
    await ui.stockTradeRow(split).getByTestId('stock-split-delete').click()
    await page.getByTestId('stock-delete-confirm').click()
    await expect(ui.stockTradeRow(split)).toHaveCount(0)
    await ui.openPositions()
    await expect(ui.stockRow().getByTestId('stock-position-shares')).toHaveText('100')
    await expect(ui.row(C5_OLD)).toBeVisible()
    await expect(ui.row(C5_OLD).getByTestId('position-adjusted-tag')).toHaveCount(0)
    await expect(ui.row(C5_NEW)).toHaveCount(0)
  })

  test('拆股详情（股票交易列表展开合股行）列出期权调整：ZEXA 2027-01-15 5C 空头 1 张 → ZEXA1 2027-01-15 5 C，结转 13.80', async ({ page }) => {
    const split = await scenarioPWithSplit(page)
    const ui = new Ui(page)
    await page.goto('/stocks')
    const row = ui.stockTradeRow(split)
    await expect(row).toBeVisible()
    await row.getByTestId('stock-expand').click()
    const opt = page.getByTestId('stock-split-detail-option-row')
    await expect(opt).toHaveCount(1)
    await expect(opt.getByTestId('stock-split-detail-option-old')).toHaveText('ZEXA 2027-01-15 5C 空头 1 张，开仓净额 13.80')
    await expect(opt.getByTestId('stock-split-detail-option-new')).toHaveText(`→ ${C5_NEW}`)
    await expect(opt.getByTestId('stock-split-detail-option-carry')).toHaveText('结转开仓净额 13.80（每张 13.80）；每张交割 12 股 + 现金（未定）；覆盖 12 股')
  })
})
