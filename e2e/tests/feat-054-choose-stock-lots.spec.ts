import type { Locator, Page } from '@playwright/test'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant } from '../support/clock'
import { apiTransfer, CashPage, expect, MINUS, test } from '../support/fixtures'
import { apiTrade } from '../support/trade'

/**
 * FEAT-054 股票按批次选择 E2E (docs/requirements/FEAT-054-choose-stock-lots.md, contract docs/api/FEAT-054.md).
 * Fixed clock: backend + browser at 2026-11-25 17:00 New York (requirement: "当前时间不早于 2026-11-25 17:00").
 * Fictional ticker QRTV, fictional accounts 甲 (id 1, the default account renamed) / 乙 (id 2). The DB is reset before
 * each test, so ids restart at 1.
 *
 *   Scenario Q0 (甲): deposit 10,000.00 (11-01 10:00); T1 = 转入 300 QRTV 4,314.00 (2026-11-05) = stock #1;
 *     STO 3 QRTV 2026-11-20 6 P 36.00 (11-10 10:00) = option #1; put 被指派 3 张 2026-11-20 = option #2 →
 *     A1 = 指派买入 300 股 1,800.00 (FEAT-061: 6 × 300, premium not in the cost) = stock #2 → 8,236.00 / 0.00 / 8,236.00
 *   Scenario Q = Q0 + STO 3 QRTV 2026-12-18 7 C 45.00 (11-23 10:00) = option #3 → 8,281.00; QRTV 600 / 300 / 300
 *
 * Test ids: docs/architecture.md "FEAT-054 testid". Prefix <p> = stock-entry / stock-edit / assign / exercise:
 * <p>-lots (data-lot-mode), <p>-lot-mode-fifo / -specified, <p>-lot-row (data-trade-id) with <p>-lot-source /
 * -lot-time / -lot-shares / -lot-cost / -lot-cost-per-share / -lot-fifo-default / -lot-input; dialogs
 * <p>-lots-required / <p>-lots-total; sale form / edit dialog read-only shares stock-entry-shares-total /
 * stock-edit-shares-total. Saved mode: stock-entry-confirmation-lot-mode, stock-sold-lot-mode, closed-sold-lot-mode,
 * assign-result-sold-lot-mode, exercise-result-sold-lot-mode ("FIFO" / "指定"). Existing FEAT-011 / 013 / 014 / 040 /
 * 041 ids otherwise (sold-lot-row, stock-lot-row, closed-sold-lot-row, trade-delete-error, audit-*).
 */

type Prefix = 'stock-entry' | 'stock-edit' | 'assign' | 'exercise'

const JIA = '甲'
const NOW_UTC = nyInstant('2026-11-25T17:00')
const C7 = 'QRTV 2026-12-18 7 C'
const P8 = 'QRTV 2026-12-18 8 P'

/** "source time shares cost perShare [FIFO 默认]" (requirement AC 1: 来源、时间、剩余股数、剩余成本、每股成本). */
const T1_ROW = '转入 2026-11-05 300 股 4,314.00 14.3800 FIFO 默认'
const A1_ROW = '指派买入 2026-11-20 16:00 300 股 1,800.00 6.0000'

// ------------------------------------------------------------------------------------------------ seeding (API)

async function api(method: string, path: string, body?: unknown, expected = 201): Promise<Record<string, unknown>> {
  const r = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (r.status !== expected) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  const text = await r.text()
  return text ? (JSON.parse(text) as Record<string, unknown>) : {}
}

async function renameAccount(id: number, name: string): Promise<void> {
  await api('PUT', `/api/accounts/${id}`, { name, brokerNote: null }, 200)
}

async function createAccount(name: string): Promise<number> {
  return (await api('POST', '/api/accounts', { name, brokerNote: null })).id as number
}

async function apiTransferIn(shares: number, amount: string, tradeDate: string): Promise<number> {
  return (await api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol: 'QRTV', shares, amount, tradeDate, note: null })).id as number
}

async function apiSell(t: { shares?: number; lots?: [number, number][]; amount: string; time: string }): Promise<number> {
  return (
    await api('POST', '/api/stock-trades', {
      type: 'SELL',
      symbol: 'QRTV',
      ...(t.shares === undefined ? {} : { shares: t.shares }),
      ...(t.lots === undefined ? {} : { selectedLots: t.lots.map(([tradeId, shares]) => ({ tradeId, shares })) }),
      amount: t.amount,
      tradedAtLocal: t.time,
      note: null,
    })
  ).id as number
}

async function scenarioQ0(page: Page): Promise<void> {
  await fixNow(page, NOW_UTC)
  setApiAccount(1)
  await renameAccount(1, JIA)
  await apiTransfer('DEPOSIT', '10000.00', '2026-11-01T10:00')
  expect(await apiTransferIn(300, '4314.00', '2026-11-05')).toBe(1)
  await apiTrade({ action: 'STO', symbol: 'QRTV', expiration: '2026-11-20', strike: '6', type: 'PUT', contracts: 3, netAmount: '36.00', time: '2026-11-10T10:00' })
  const asg = await api('POST', '/api/option-trades/assignments', {
    symbol: 'QRTV', expirationDate: '2026-11-20', strike: '6', optionType: 'PUT', contracts: 3, assignmentDate: '2026-11-20', assignmentFee: '0.00', note: null,
  })
  expect((asg.assignment as { stockTradeId: number }).stockTradeId).toBe(2)
}

async function scenarioQ(page: Page): Promise<void> {
  await scenarioQ0(page)
  await apiTrade({ action: 'STO', symbol: 'QRTV', expiration: '2026-12-18', strike: '7', type: 'CALL', contracts: 3, netAmount: '45.00', time: '2026-11-23T10:00' })
}

// ------------------------------------------------------------------------------------------------ page helpers

class Ui {
  constructor(readonly page: Page) {}

  id(testId: string): Locator {
    return this.page.getByTestId(testId)
  }

  /** antd puts the modal testid on a zero-size root; the visible part is the dialog inside it. */
  dialog(testId: string): Locator {
    return this.page.getByTestId(testId).getByRole('dialog')
  }

  stockPosRow(symbol: string): Locator {
    return this.page.locator(`[data-testid="stock-position-row"][data-symbol="${symbol}"]`)
  }

  posRow(contract: string): Locator {
    return this.page.locator(`[data-testid="position-row"][data-contract="${contract}"]`)
  }

  stockRow(id: number): Locator {
    return this.page.locator(`[data-testid="stock-row"][data-stock-trade-id="${id}"]`)
  }

  closedStockRow(id: number): Locator {
    return this.page.locator(`[data-testid="closed-row"][data-record-type="STOCK"][data-trade-id="${id}"]`)
  }

  async openPositions(): Promise<void> {
    await this.page.goto('/positions')
    await expect(this.id('positions-as-of')).toBeVisible()
  }

  lots(scope: Locator, p: Prefix): Locator {
    return scope.getByTestId(`${p}-lots`)
  }

  /** "source time shares cost perShare [FIFO 默认]" per lot row of the area. */
  async choiceRows(scope: Locator, p: Prefix): Promise<string[]> {
    const cells = ['lot-source', 'lot-time', 'lot-shares', 'lot-cost', 'lot-cost-per-share', 'lot-fifo-default'].map((c) => `${p}-${c}`)
    return this.lots(scope, p).getByTestId(`${p}-lot-row`).evaluateAll(
      (rs, ids) =>
        rs.map((r) =>
          ids
            .map((id) => r.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? '')
            .filter((t) => t !== '')
            .join(' '),
        ),
      cells,
    )
  }

  choiceInput(scope: Locator, p: Prefix, tradeId: number): Locator {
    return this.lots(scope, p).locator(`[data-testid="${p}-lot-row"][data-trade-id="${tradeId}"]`).getByTestId(`${p}-lot-input`)
  }

  /** Switch to 指定批次 and fill {tradeId: shares} (other inputs cleared). */
  async specify(scope: Locator, p: Prefix, lots: Record<number, string>): Promise<void> {
    const area = this.lots(scope, p)
    await area.getByTestId(`${p}-lot-mode-specified`).check()
    await expect(area).toHaveAttribute('data-lot-mode', 'SPECIFIED')
    const inputs = area.getByTestId(`${p}-lot-input`)
    await expect(inputs.first()).toBeVisible()
    for (const input of await inputs.all()) await input.fill('')
    for (const [id, n] of Object.entries(lots)) await this.choiceInput(scope, p, Number(id)).fill(n)
  }

  /** "source | time | shares | cost" per sold-lot row of `scope` (FEAT-011 format; source carries "#id"). */
  async soldLots(scope: Locator): Promise<string[]> {
    return scope.getByTestId('sold-lot-row').evaluateAll((rs) =>
      rs.map((r) =>
        ['sold-lot-source', 'sold-lot-time', 'sold-lot-shares', 'sold-lot-cost']
          .map((id) => r.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? '')
          .join(' | '),
      ),
    )
  }

  /** "source | time | original | remaining | remainingCost" of the expanded QRTV position lots (FEAT-011 format). */
  async positionLots(): Promise<string[]> {
    await this.stockPosRow('QRTV').getByTestId('stock-position-expand').click()
    const lots = this.id('stock-positions').getByTestId('stock-lot-row')
    await expect(lots.first()).toBeVisible()
    return lots.evaluateAll((rs) =>
      rs.map((r) =>
        ['stock-lot-source', 'stock-lot-time', 'stock-lot-original-shares', 'stock-lot-remaining-shares', 'stock-lot-remaining-cost']
          .map((id) => r.querySelector(`[data-testid="${id}"]`)?.textContent?.trim() ?? '')
          .join(' | '),
      ),
    )
  }

  async openSellFromPositions(): Promise<Locator> {
    await this.openPositions()
    await this.stockPosRow('QRTV').getByTestId('stock-position-sell').click()
    await expect(this.page).toHaveURL(/\/stocks\/new\?.*type=SELL/)
    const form = this.id('stock-entry-form')
    await expect(form).toBeVisible()
    await expect(this.id('stock-entry-symbol')).toHaveValue('QRTV')
    return form
  }

  async openStockEntrySell(): Promise<Locator> {
    await this.page.goto('/stocks/new')
    const form = this.id('stock-entry-form')
    await expect(form).toBeVisible()
    await this.id('stock-entry-type-sell').check()
    await this.id('stock-entry-symbol').fill('QRTV')
    return form
  }

  async switchToAll(): Promise<void> {
    await this.id('account-switcher').click()
    await this.id('account-option-all').click()
    await expect(this.id('account-switcher')).toHaveAttribute('data-all-accounts', 'true')
  }
}

// ================================================================================================ tests

test.describe('FEAT-054 股票按批次选择', () => {
  test('AC1 持仓页 QRTV「卖出」、时间 2026-11-24 10:00：扣除批次区默认「按 FIFO（默认）」；2 行 T1（FIFO 默认）/ A1；FIFO 模式只读、股数照常输入；改时间重新取', async ({ page }) => {
    await scenarioQ(page)
    const ui = new Ui(page)
    const form = await ui.openSellFromPositions()
    await ui.id('stock-entry-time').fill('2026-11-24T10:00')
    const lots = ui.lots(form, 'stock-entry')
    await expect(lots).toBeVisible()
    await expect(lots).toHaveAttribute('data-lot-mode', 'FIFO')
    await expect(lots.getByTestId('stock-entry-lot-mode-fifo')).toBeChecked()
    await expect(lots.getByTestId('stock-entry-lot-mode-specified')).not.toBeChecked()
    await expect(lots.getByTestId('stock-entry-lot-row')).toHaveCount(2)
    await expect.poll(() => ui.choiceRows(form, 'stock-entry')).toEqual([T1_ROW, A1_ROW])
    await expect(lots.locator('[data-testid="stock-entry-lot-row"][data-trade-id="1"]')).toHaveAttribute('data-fifo-default', 'true')
    await expect(lots.locator('[data-testid="stock-entry-lot-row"][data-trade-id="2"]')).toHaveAttribute('data-fifo-default', 'false')
    // FIFO: read-only list, the shares input stays
    await expect(lots.getByTestId('stock-entry-lot-input')).toHaveCount(0)
    await expect(ui.id('stock-entry-shares')).toBeEditable()

    // time changed → list fetched again (before 16:00 on 11-20 A1 does not exist yet)
    await ui.id('stock-entry-time').fill('2026-11-20T10:00')
    await expect.poll(() => ui.choiceRows(form, 'stock-entry')).toEqual([T1_ROW])
  })

  test('AC2 指定批次：A1 填 100、实收 700.00 → 被卖出批次 指派买入 100 股 600.00（指定）、+100.00；现金 8,981.00；持仓批次 T1 300 4,314.00、A1 200 1,200.00；合计 0 时提交不可用', async ({ page }) => {
    await scenarioQ(page)
    const ui = new Ui(page)
    const form = await ui.openSellFromPositions()
    await ui.id('stock-entry-time').fill('2026-11-24T10:00')
    await expect.poll(() => ui.choiceRows(form, 'stock-entry')).toEqual([T1_ROW, A1_ROW])
    const lots = ui.lots(form, 'stock-entry')
    await lots.getByTestId('stock-entry-lot-mode-specified').check()
    await expect(lots.getByTestId('stock-entry-lot-input')).toHaveCount(2)
    // the shares input becomes the read-only total; nothing filled → total 0 → submit disabled
    await expect(ui.id('stock-entry-shares')).toHaveCount(0)
    await expect(ui.id('stock-entry-shares-total')).toHaveText('合计 0 股')
    await expect(ui.id('stock-entry-submit')).toBeDisabled()

    await ui.choiceInput(form, 'stock-entry', 2).fill('100')
    await expect(ui.id('stock-entry-shares-total')).toHaveText('合计 100 股')
    await ui.id('stock-entry-amount').fill('700.00')
    await expect(ui.id('stock-entry-submit')).toBeEnabled()
    await ui.id('stock-entry-submit').click()

    await expect(ui.id('stock-entry-confirmation-type')).toHaveText('卖出')
    await expect(ui.id('stock-entry-confirmation-shares')).toContainText('100')
    await expect.poll(() => ui.soldLots(ui.id('stock-entry-confirmation-sold-lots'))).toEqual(['指派买入 #2 | 2026-11-20 16:00 | 100 股 | 600.00'])
    await expect(ui.id('stock-entry-confirmation-lot-mode')).toHaveText('指定')
    await expect(ui.id('stock-entry-confirmation-sold-cost')).toHaveText('600.00')
    await expect(ui.id('stock-entry-confirmation-realized-pnl')).toHaveText('+100.00')
    await expect(ui.id('cash-summary-total')).toHaveText('8,981.00')

    await ui.id('nav-positions').click()
    await expect.poll(() => ui.positionLots()).toEqual([
      '转入 #1 | 2026-11-05 | 300 | 300 | 4,314.00',
      '指派买入 #2 | 2026-11-20 16:00 | 300 | 200 | 1,200.00',
    ])
    await ui.id('nav-cash').click()
    await new CashPage(page).expectSummary('8,981.00', '0.00', '8,981.00')
  })

  test('AC3 不改默认（录入股票交易页 FIFO 卖出 100 股）：被卖出批次 转入 100 股 1,438.00（FIFO）、−738.00', async ({ page }) => {
    await scenarioQ(page)
    const ui = new Ui(page)
    const form = await ui.openStockEntrySell()
    await ui.id('stock-entry-time').fill('2026-11-24T10:00')
    await expect(ui.lots(form, 'stock-entry').getByTestId('stock-entry-lot-mode-fifo')).toBeChecked()
    await expect.poll(() => ui.choiceRows(form, 'stock-entry')).toEqual([T1_ROW, A1_ROW])
    await ui.id('stock-entry-shares').fill('100')
    await ui.id('stock-entry-amount').fill('700.00')
    await ui.id('stock-entry-submit').click()
    await expect.poll(() => ui.soldLots(ui.id('stock-entry-confirmation-sold-lots'))).toEqual(['转入 #1 | 2026-11-05 | 100 股 | 1,438.00'])
    await expect(ui.id('stock-entry-confirmation-lot-mode')).toHaveText('FIFO')
    await expect(ui.id('stock-entry-confirmation-realized-pnl')).toHaveText(`${MINUS}738.00`)

    await ui.id('nav-positions').click()
    await expect.poll(() => ui.positionLots()).toEqual([
      '转入 #1 | 2026-11-05 | 300 | 200 | 2,876.00',
      '指派买入 #2 | 2026-11-20 16:00 | 300 | 300 | 1,800.00',
    ])
  })

  test('AC4 7 C 被指派对话框：需要 300 股；指定 A1 300、日期 2026-11-25、费用 0.00 → 实收 2,100.00、交出成本 1,800.00、股票 +300.00、期权 +45.00、交出批次（指定）；现金 10,381.00；QRTV 剩 300 股 4,314.00', async ({ page }) => {
    await scenarioQ(page)
    const ui = new Ui(page)
    await ui.openPositions()
    await ui.posRow(C7).getByTestId('position-assign').click()
    const d = ui.dialog('assign-modal')
    await expect(d).toBeVisible()
    await d.getByTestId('assign-date').fill('2026-11-25')
    const lots = ui.lots(d, 'assign')
    await expect(lots.getByTestId('assign-lot-mode-fifo')).toBeChecked()
    await expect(lots.getByTestId('assign-lots-required')).toHaveText('需要 300 股')
    await expect.poll(() => ui.choiceRows(d, 'assign')).toEqual([T1_ROW, A1_ROW])
    await ui.specify(d, 'assign', { 2: '300' })
    await expect(lots.getByTestId('assign-lots-total')).toHaveText('合计 300 股')
    await expect(d.getByTestId('assign-fee')).toHaveValue('0.00')
    await d.getByTestId('assign-submit').click()
    await expect(d.getByTestId('assign-result')).toBeVisible()
    await expect(d.getByTestId('assign-result-proceeds')).toHaveText('2,100.00')
    await expect(d.getByTestId('assign-result-sold-cost')).toHaveText('1,800.00')
    await expect(d.getByTestId('assign-result-stock-pnl')).toHaveText('+300.00')
    await expect(d.getByTestId('assign-result-pnl')).toHaveText('+45.00')
    await expect.poll(() => ui.soldLots(d.getByTestId('assign-result-sold-lots'))).toEqual(['指派买入 #2 | 2026-11-20 16:00 | 300 股 | 1,800.00'])
    await expect(d.getByTestId('assign-result-sold-lot-mode')).toHaveText('指定')
    await d.getByTestId('assign-done').click()
    await expect(ui.dialog('assign-modal')).toBeHidden()

    await expect(ui.stockPosRow('QRTV').getByTestId('stock-position-shares')).toHaveText('300')
    await expect(ui.stockPosRow('QRTV').getByTestId('stock-position-total-cost')).toHaveText('4,314.00')
    await expect(ui.stockPosRow('QRTV').getByTestId('stock-position-average-cost')).toHaveText('14.3800')
    await ui.id('nav-cash').click()
    await new CashPage(page).expectSummary('10,381.00', '0.00', '10,381.00')
  })

  test('AC4 And 被指派不改默认：交出 T1 300 股 4,314.00（FIFO）、股票 −2,214.00', async ({ page }) => {
    await scenarioQ(page)
    const ui = new Ui(page)
    await ui.openPositions()
    await ui.posRow(C7).getByTestId('position-assign').click()
    const d = ui.dialog('assign-modal')
    await d.getByTestId('assign-date').fill('2026-11-25')
    await expect(ui.lots(d, 'assign').getByTestId('assign-lot-mode-fifo')).toBeChecked()
    await expect.poll(() => ui.choiceRows(d, 'assign')).toEqual([T1_ROW, A1_ROW])
    await d.getByTestId('assign-submit').click()
    await expect(d.getByTestId('assign-result')).toBeVisible()
    await expect.poll(() => ui.soldLots(d.getByTestId('assign-result-sold-lots'))).toEqual(['转入 #1 | 2026-11-05 | 300 股 | 4,314.00'])
    await expect(d.getByTestId('assign-result-sold-lot-mode')).toHaveText('FIFO')
    await expect(d.getByTestId('assign-result-stock-pnl')).toHaveText(`${MINUS}2,214.00`)
  })

  test('AC5 8 P 行权对话框：需要 100 股；指定 A1 100 → 行权金额 800.00、实收 800.00、交出成本 600.00、股票 +200.00；现金 9,021.00', async ({ page }) => {
    await scenarioQ(page)
    await apiTrade({ action: 'BTO', symbol: 'QRTV', expiration: '2026-12-18', strike: '8', type: 'PUT', netAmount: '60.00', time: '2026-11-24T10:00' })
    const ui = new Ui(page)
    await ui.openPositions()
    await ui.posRow(P8).getByTestId('position-exercise').click()
    const d = ui.dialog('exercise-modal')
    await expect(d).toBeVisible()
    await d.getByTestId('exercise-date').fill('2026-11-25')
    const lots = ui.lots(d, 'exercise')
    await expect(lots.getByTestId('exercise-lots-required')).toHaveText('需要 100 股')
    await expect.poll(() => ui.choiceRows(d, 'exercise')).toEqual([T1_ROW, A1_ROW])
    await ui.specify(d, 'exercise', { 2: '100' })
    await expect(lots.getByTestId('exercise-lots-total')).toHaveText('合计 100 股')
    await d.getByTestId('exercise-submit').click()
    await expect(d.getByTestId('exercise-result')).toBeVisible()
    await expect(d.getByTestId('exercise-result-sale-amount')).toHaveText('800.00')
    await expect(d.getByTestId('exercise-result-proceeds')).toHaveText('800.00')
    await expect(d.getByTestId('exercise-result-sold-cost')).toHaveText('600.00')
    await expect(d.getByTestId('exercise-result-stock-pnl')).toHaveText('+200.00')
    await expect.poll(() => ui.soldLots(d.getByTestId('exercise-result-sold-lots'))).toEqual(['指派买入 #2 | 2026-11-20 16:00 | 100 股 | 600.00'])
    await expect(d.getByTestId('exercise-result-sold-lot-mode')).toHaveText('指定')
    await d.getByTestId('exercise-done').click()
    await ui.id('nav-cash').click()
    await new CashPage(page).expectSummary('9,021.00', '0.00', '9,021.00')
  })

  test('AC6 后端拒绝原文显示在按钮上方、保留输入：T1 300 + A1 100 → 覆盖不足；A1 301 → 只剩 300 股；被指派只选 A1 200 → 合计 200 股需要 300 股', async ({ page }) => {
    await scenarioQ(page)
    const ui = new Ui(page)
    const form = await ui.openSellFromPositions()
    await ui.id('stock-entry-time').fill('2026-11-24T10:00')
    await expect.poll(() => ui.choiceRows(form, 'stock-entry')).toEqual([T1_ROW, A1_ROW])
    await ui.specify(form, 'stock-entry', { 1: '300', 2: '100' })
    await expect(ui.id('stock-entry-shares-total')).toHaveText('合计 400 股')
    await ui.id('stock-entry-amount').fill('2800.00')
    await ui.id('stock-entry-submit').click()
    await expect(ui.id('stock-entry-error')).toContainText('卖出 400 股超过可用股数 300 股（持有 600 股，其中 300 股被 call 覆盖），请先平掉对应的 call')
    await expect(ui.lots(form, 'stock-entry').getByTestId('stock-entry-lot-mode-specified')).toBeChecked()
    await expect(ui.choiceInput(form, 'stock-entry', 1)).toHaveValue('300')
    await expect(ui.choiceInput(form, 'stock-entry', 2)).toHaveValue('100')
    await expect(ui.id('stock-entry-amount')).toHaveValue('2800.00')

    // more than the lot holds (the form does not clamp; the backend message is shown as is)
    await ui.choiceInput(form, 'stock-entry', 1).fill('')
    await ui.choiceInput(form, 'stock-entry', 2).fill('301')
    await ui.id('stock-entry-submit').click()
    await expect(ui.id('stock-entry-error')).toContainText('所选批次（指派买入 2026-11-20 16:00）只剩 300 股，不能扣 301 股')
    await expect(ui.choiceInput(form, 'stock-entry', 2)).toHaveValue('301')
    expect((await api('GET', '/api/stock-trades?size=100', undefined, 200)).totalItems).toBe(2)

    await ui.openPositions()
    await ui.posRow(C7).getByTestId('position-assign').click()
    const d = ui.dialog('assign-modal')
    await d.getByTestId('assign-date').fill('2026-11-25')
    await expect.poll(() => ui.choiceRows(d, 'assign')).toEqual([T1_ROW, A1_ROW])
    await ui.specify(d, 'assign', { 2: '200' })
    await expect(ui.lots(d, 'assign').getByTestId('assign-lots-total')).toHaveText('合计 200 股')
    await d.getByTestId('assign-submit').click()
    await expect(d.getByTestId('assign-error')).toContainText('所选批次合计 200 股，需要 300 股')
    await expect(ui.choiceInput(d, 'assign', 2)).toHaveValue('200')
  })

  test('AC7 删除 2026-11-20 的被指派（S 指定了 A1）：删除对话框显示「删除后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 指派买入 2026-11-20 16:00 已被删除」，不关闭', async ({ page }) => {
    await scenarioQ0(page)
    expect(await apiSell({ lots: [[2, 100]], amount: '700.00', time: '2026-11-24T10:00' })).toBe(3)
    const ui = new Ui(page)
    await page.goto('/trades')
    const row = page.locator('[data-testid="trade-row"][data-trade-id="2"]')
    await row.getByTestId('trade-delete').click()
    const d = ui.dialog('trade-delete-modal')
    await d.getByTestId('trade-delete-confirm').click()
    await expect(d.getByTestId('trade-delete-error')).toContainText(
      '2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 指派买入 2026-11-20 16:00 已被删除',
    )
    await expect(d.getByTestId('trade-delete-error')).toHaveAttribute('data-error-code', 'STOCK_LOTS_INVALID')
    await expect(d).toBeVisible()
  })

  test('AC8 修改 AC3 的卖出为指定 A1 100：对话框默认 FIFO；保存后列表盈亏 +100.00；现金不变；审计「被卖出批次：转入 2026-11-05 100 股（FIFO） → 指派买入 2026-11-20 16:00 100 股（指定）」', async ({ page }) => {
    await scenarioQ(page)
    expect(await apiSell({ shares: 100, amount: '700.00', time: '2026-11-24T10:00' })).toBe(3)
    const ui = new Ui(page)
    await page.goto('/stocks')
    await expect(ui.id('stock-list-page')).toBeVisible()
    await expect(ui.stockRow(3).getByTestId('stock-cell-pnl')).toHaveText(`${MINUS}738.00`)
    await ui.stockRow(3).getByTestId('stock-edit').click()
    const d = ui.dialog('stock-edit-modal')
    const lots = ui.lots(d, 'stock-edit')
    await expect(lots).toHaveAttribute('data-lot-mode', 'FIFO')
    await expect(lots.getByTestId('stock-edit-lot-mode-fifo')).toBeChecked()
    // edit choices exclude the sale itself: T1 300 again
    await expect.poll(() => ui.choiceRows(d, 'stock-edit')).toEqual([T1_ROW, A1_ROW])
    await ui.specify(d, 'stock-edit', { 2: '100' })
    await expect(d.getByTestId('stock-edit-shares-total')).toHaveText('合计 100 股')
    await d.getByTestId('stock-edit-submit').click()
    await expect(d).toHaveCount(0)
    await expect(ui.stockRow(3).getByTestId('stock-cell-pnl')).toHaveText('+100.00')
    await expect(ui.stockRow(3).getByTestId('stock-history')).toBeVisible()

    await ui.id('nav-cash').click()
    await new CashPage(page).expectSummary('8,981.00', '0.00', '8,981.00')

    await page.goto('/audit?objectType=STOCK_TRADE&objectId=3')
    const first = page.getByTestId('audit-row').first()
    await expect(first.getByTestId('audit-cell-operation')).toHaveText('修改')
    await expect(first).toContainText('被卖出批次：转入 2026-11-05 100 股（FIFO） → 指派买入 2026-11-20 16:00 100 股（指定）')
    await first.getByTestId('audit-expand').click()
    const detail = ui.id('audit-detail').first()
    await expect(detail.getByTestId('audit-before-selectedLots')).toContainText('转入')
    await expect(detail.getByTestId('audit-before-selectedLots')).toContainText('2026-11-05')
    await expect(detail.getByTestId('audit-before-selectedLots')).toContainText('100')
    await expect(detail.getByTestId('audit-after-selectedLots')).toContainText('指派买入')
    await expect(detail.getByTestId('audit-after-selectedLots')).toContainText('2026-11-20 16:00')
    await expect(detail.getByTestId('audit-after-selectedLots')).toContainText('100')
  })

  test('AC10 第 2 条之后：股票交易列表展开、已平仓股票行展开都是 指派买入 100 股 600.00 标「指定」；全部账户：持仓页没有卖出 / 被指派 / 行权，展开照常', async ({ page }) => {
    await scenarioQ(page)
    await apiTrade({ action: 'BTO', symbol: 'QRTV', expiration: '2026-12-18', strike: '8', type: 'PUT', netAmount: '60.00', time: '2026-11-24T09:00' })
    expect(await apiSell({ lots: [[2, 100]], amount: '700.00', time: '2026-11-24T10:00' })).toBe(3)
    await createAccount('乙')
    const ui = new Ui(page)

    await page.goto('/stocks')
    await ui.stockRow(3).getByTestId('stock-expand').click()
    const detail = ui.id('stock-sold-detail').first()
    await expect.poll(() => ui.soldLots(detail)).toEqual(['指派买入 #2 | 2026-11-20 16:00 | 100 股 | 600.00'])
    await expect(detail.getByTestId('stock-sold-lot-mode')).toHaveText('指定')

    await page.goto('/closed')
    const closed = ui.closedStockRow(3)
    await closed.getByTestId('closed-expand').click()
    const expanded = closed.locator('xpath=following-sibling::tr[1]')
    const lot = expanded.getByTestId('closed-sold-lot-row')
    await expect(lot).toHaveCount(1)
    await expect(lot.getByTestId('closed-sold-lot-source')).toHaveText('指派买入')
    await expect(lot.getByTestId('closed-sold-lot-time')).toHaveText('2026-11-20 16:00')
    await expect(lot.getByTestId('closed-sold-lot-shares')).toHaveText('100 股')
    await expect(lot.getByTestId('closed-sold-lot-cost')).toHaveText(`${MINUS}600.00`)
    await expect(expanded.getByTestId('closed-sold-lot-mode')).toHaveText('指定')

    await ui.openPositions()
    await ui.switchToAll()
    await expect(ui.stockPosRow('QRTV')).toBeVisible()
    await expect(page.getByTestId('stock-position-sell')).toHaveCount(0)
    await expect(page.getByTestId('position-assign')).toHaveCount(0)
    await expect(page.getByTestId('position-exercise')).toHaveCount(0)

    await page.goto('/stocks')
    await ui.stockRow(3).getByTestId('stock-expand').click()
    const allDetail = ui.id('stock-sold-detail').first()
    await expect.poll(() => ui.soldLots(allDetail)).toEqual(['指派买入 #2 | 2026-11-20 16:00 | 100 股 | 600.00'])
    await expect(allDetail.getByTestId('stock-sold-lot-mode')).toHaveText('指定')
  })
})
