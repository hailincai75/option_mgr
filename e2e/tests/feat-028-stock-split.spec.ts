import type { Locator, Page } from '@playwright/test'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant } from '../support/clock'
import { apiTransfer, expect, MINUS, test } from '../support/fixtures'
import { apiTrade } from '../support/trade'

/**
 * FEAT-028 股票拆股 / 合股 E2E (docs/requirements/FEAT-028-stock-split.md AC 1–10, contract docs/api/FEAT-028.md).
 * Fixed clock (backend + browser): 2026-12-08 Tue 10:00 New York unless a test moves it. ZEXA is a fictional ticker,
 * accounts 账户2 / 账户3 are fictional (account 1 = the default account, empty). The DB is reset before each test, so
 * ids restart at 1.
 *
 *   Scenario S (account 2): deposit 5,000.00 (2026-10-01 00:00); T1 = 转入 ZEXA 100 股 1,000.00 (2026-10-01) = stock #1;
 *   T2 = 买入 34 股 272.00 (11-10 10:00) = #2; S1 = 卖出 10 股 120.00 (11-20 10:00, +20.00) = #3
 *   → 124 股、1,172.00、现金 4,848.00. "记 8 : 1" = 生效日 2026-12-07, 8 : 1 → stock #4.
 *
 * Test ids (frontend-dev's FEAT-028 work in progress, to be listed in docs/architecture.md):
 *   持仓页股票行 stock-position-split（拆股 / 合股按钮）、stock-position-pending-fraction（"+ 零股 0.5000 待入账"）；
 *   展开后 stock-lot-split-tag（文字 ratioLabel，data-detail = 悬停文字）、stock-position-fractions / stock-fraction-row
 *   (data-split-trade-id) 内 stock-fraction-label / -shares / -cost / -source / -effective-date / -settle；
 *   对话框 split-modal：split-symbol、split-effective-date、split-ratio-old、split-ratio-new、split-kind、split-ratio-error、
 *   split-note、split-fraction-note、split-preview-button、split-submit、split-cancel、split-error；试算区 split-preview
 *   (-summary / -cost / -lot-row[data-trade-id] / -lot-source / -lot-shares / -lot-cost / -lot-cost-per-share)；
 *   零股入账 fraction-cash-modal：fraction-cash-amount / -date / -note / -submit / -error；
 *   股票交易列表 stock-row 内 stock-cell-type / -shares / -amount、stock-split-edit、stock-split-delete、
 *   stock-fraction-cash-edit、stock-fraction-cash-delete；改备注 split-note-modal / split-note-input / split-note-submit；
 *   删除对话框 stock-delete-confirm / stock-delete-error（已有）。
 */

const NOW = nyInstant('2026-12-08T10:00')
const SYM = 'ZEXA'

const R4 = 'ZEXA 在 2026-12-07 已有拆股 / 合股记录'
const LATER_OPTION =
  '记录合股（8 : 1）会在 2026-12-07 09:30 把 ZEXA 2026-12-18 10C 移到调整后合约，但该合约之后还有记录（2026-12-07 09:31 BTC 1 张），请先删除这些记录'
const R7 =
  'ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 ZEXA 股票记录；如需更正，请先删除该记录'
const R8 = '只能删除 ZEXA 最近一次拆股 / 合股，且之后没有 ZEXA 股票记录（2026-12-08 10:00 卖出 5 股）'
const R9 = '请先删除 ZEXA 的零股入账（2026-12-08 46.00）'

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

async function stock(type: 'BUY' | 'SELL' | 'TRANSFER_IN', shares: number, amount: string, at: string): Promise<number> {
  const when = type === 'TRANSFER_IN' ? { tradeDate: at } : { tradedAtLocal: at }
  return (await api('POST', '/api/stock-trades', { type, symbol: SYM, shares, amount, ...when, note: null })).id as number
}

async function apiSplit(effectiveDate: string, ratioOld: number, ratioNew: number): Promise<number> {
  return (await api('POST', '/api/stock-splits', { symbol: SYM, effectiveDate, ratioOld, ratioNew, note: null })).id as number
}

async function apiFractionCash(splitId: number, amount: string, receivedDate: string): Promise<number> {
  return (await api('POST', `/api/stock-splits/${splitId}/fraction-cash`, { amount, receivedDate, note: null })).id as number
}

async function stockTradeCount(): Promise<number> {
  return (await api('GET', '/api/stock-trades?size=100', undefined, 200)).totalItems as number
}

/** Scenario S in account 2 (API account left at 2; the browser opens on account 2). */
async function scenarioS(page: Page): Promise<void> {
  await fixNow(page, NOW)
  setApiAccount(null)
  expect((await api('POST', '/api/accounts', { name: '账户2', brokerNote: null })).id).toBe(2)
  setApiAccount(2)
  await apiTransfer('DEPOSIT', '5000.00', '2026-10-01T00:00')
  expect(await stock('TRANSFER_IN', 100, '1000.00', '2026-10-01')).toBe(1)
  expect(await stock('BUY', 34, '272.00', '2026-11-10T10:00')).toBe(2)
  expect(await stock('SELL', 10, '120.00', '2026-11-20T10:00')).toBe(3)
  // the browser starts on account 2 (only if nothing was chosen yet, so a later switch survives navigation)
  await page.addInitScript(() => {
    if (localStorage.getItem('option-mgr.accountId') === null) localStorage.setItem('option-mgr.accountId', '2')
  })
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

  row(accountId = 2): Locator {
    return this.page.locator(`[data-testid="stock-position-row"][data-symbol="${SYM}"][data-account-id="${accountId}"]`)
  }

  stockRow(id: number): Locator {
    return this.page.locator(`[data-testid="stock-row"][data-stock-trade-id="${id}"]`)
  }

  async openPositions(): Promise<void> {
    await this.page.goto('/positions')
    await expect(this.id('positions-as-of')).toBeVisible()
  }

  async openStocks(): Promise<void> {
    await this.page.goto('/stocks')
    await expect(this.id('stock-row').first()).toBeVisible()
  }

  /** Expands the ZEXA row; returns the expanded area (lots table + pending fractions). */
  async expand(accountId = 2): Promise<Locator> {
    const btn = this.row(accountId).getByTestId('stock-position-expand')
    if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click()
    const area = this.row(accountId).locator('xpath=following-sibling::tr[1]')
    await expect(area).toBeVisible()
    return area
  }

  /** "remaining | perShare | remainingCost" per lot row (data-trade-id order). */
  async lots(area: Locator): Promise<[number, string][]> {
    return area.getByTestId('stock-lot-row').evaluateAll((rs) =>
      rs.map((r) => [
        Number(r.getAttribute('data-trade-id')),
        ['remaining-shares', 'cost-per-share', 'remaining-cost']
          .map((c) => r.querySelector(`[data-testid="stock-lot-${c}"]`)?.textContent?.trim() ?? '(missing)')
          .join(' | '),
      ]),
    ) as Promise<[number, string][]>
  }

  /** "source | shares | cost | perShare" per preview lot row. */
  async previewLots(): Promise<string[]> {
    return this.dialog('split-modal').getByTestId('split-preview-lot-row').evaluateAll((rs) =>
      rs.map((r) =>
        ['source', 'shares', 'cost', 'cost-per-share']
          .map((c) => r.querySelector(`[data-testid="split-preview-lot-${c}"]`)?.textContent?.trim() ?? '')
          .join(' | '),
      ),
    )
  }

  async fillSplit(date: string, oldR: string, newR: string): Promise<Locator> {
    const d = this.dialog('split-modal')
    await d.getByTestId('split-effective-date').fill(date)
    await d.getByTestId('split-ratio-old').fill(oldR)
    await d.getByTestId('split-ratio-new').fill(newR)
    return d
  }

  async openSplitDialog(): Promise<Locator> {
    await this.row().getByTestId('stock-position-split').click()
    const d = this.dialog('split-modal')
    await expect(d).toBeVisible()
    return d
  }

  async switchTo(id: number | 'all'): Promise<void> {
    await this.id('account-switcher').click()
    await this.id(`account-option-${id}`).click()
    if (id === 'all') await expect(this.id('account-switcher')).toHaveAttribute('data-all-accounts', 'true')
  }

  async cashTotal(): Promise<Locator> {
    await this.page.goto('/cash')
    return this.id('cash-summary-total')
  }
}

test.afterEach(() => {
  setApiAccount(1)
})

test.describe('FEAT-028 股票拆股 / 合股', () => {
  test('AC1 / AC2 持仓页拆股 / 合股：试算 124 → 15、零股 0.5000 成本 39.13，T1 90 → 11 860.87 78.2609、T2 34 → 4 272.00 68.0000，不产生记录；保存后 15 股 1,132.87 75.5247 + 零股 0.5000 待入账、零股行、标签；现金 4,848.00；交易列表合股 8 : 1', async ({ page }) => {
    await scenarioS(page)
    const ui = new Ui(page)
    await ui.openPositions()
    await expect(ui.row().getByTestId('stock-position-shares')).toHaveText('124')

    const d = await ui.openSplitDialog()
    await expect(d.getByTestId('split-symbol')).toHaveText(SYM)
    await expect(d.getByTestId('split-effective-date')).toHaveValue('2026-12-08') // 默认今天
    await expect(d).toContainText('8 并 1 填 8 : 1；1 拆 2 填 1 : 2')
    await expect(d.getByTestId('split-fraction-note')).toContainText('零股现金到账后在持仓页入账')
    await ui.fillSplit('2026-12-07', '8', '1')
    await expect(d.getByTestId('split-kind')).toHaveText('合股')

    await d.getByTestId('split-preview-button').click()
    await expect(d.getByTestId('split-preview-summary')).toHaveText('调整前 124 股 → 调整后 15 股，零股 0.5000 股（成本 39.13，待现金入账）')
    await expect.poll(() => ui.previewLots()).toEqual([
      expect.stringMatching(/^转入.*#1.* \| 90 → 11 \| 860\.87 \| 78\.2609$/),
      expect.stringMatching(/^买入.*#2.* \| 34 → 4 \| 272\.00 \| 68\.0000$/),
    ])
    await expect(d.locator('[data-testid="split-preview-lot-row"][data-trade-id="1"]').getByTestId('split-preview-lot-fraction-source')).toBeVisible()
    expect(await stockTradeCount()).toBe(3) // 试算不产生记录

    // 拆股（1 : 2）时显示"拆股"
    await d.getByTestId('split-ratio-old').fill('1')
    await d.getByTestId('split-ratio-new').fill('2')
    await expect(d.getByTestId('split-kind')).toHaveText('拆股')
    await d.getByTestId('split-ratio-old').fill('8')
    await d.getByTestId('split-ratio-new').fill('1')

    await d.getByTestId('split-submit').click()
    await expect(page.getByTestId('split-modal').getByRole('dialog')).toHaveCount(0)
    const row = ui.row()
    await expect(row.getByTestId('stock-position-shares')).toHaveText('15')
    await expect(row.getByTestId('stock-position-pending-fraction')).toHaveText('+ 零股 0.5000 待入账')
    await expect(row.getByTestId('stock-position-total-cost')).toHaveText('1,132.87')
    await expect(row.getByTestId('stock-position-average-cost')).toHaveText('75.5247')

    const area = await ui.expand()
    await expect.poll(() => ui.lots(area)).toEqual([
      [1, '11 | 78.2609 | 860.87'],
      [2, '4 | 68.0000 | 272.00'],
    ])
    const tag = area.locator('[data-testid="stock-lot-row"][data-trade-id="1"]').getByTestId('stock-lot-split-tag')
    await expect(tag).toHaveText('合股 8 : 1')
    await expect(tag).toHaveAttribute('data-detail', '2026-12-07：90 股 → 11 股')
    await tag.hover()
    await expect(page.getByRole('tooltip').filter({ hasText: '2026-12-07：90 股 → 11 股' })).toBeVisible()
    const fr = area.getByTestId('stock-fraction-row')
    await expect(fr).toHaveCount(1)
    await expect(fr.getByTestId('stock-fraction-label')).toContainText('零股（待现金入账）')
    await expect(fr.getByTestId('stock-fraction-shares')).toHaveText('0.5000')
    await expect(fr.getByTestId('stock-fraction-cost')).toHaveText('39.13')
    await expect(fr.getByTestId('stock-fraction-source')).toContainText('#1')
    await expect(fr.getByTestId('stock-fraction-effective-date')).toHaveText('2026-12-07')

    await expect(await ui.cashTotal()).toHaveText('4,848.00')

    await ui.openStocks()
    const sr = ui.stockRow(4)
    await expect(sr.getByTestId('stock-cell-type')).toHaveText('合股 8 : 1')
    await expect(sr.getByTestId('stock-cell-shares')).toHaveText('124 → 15')
    await expect(sr.getByTestId('stock-cell-amount')).toContainText('0.5000（待入账）')
    await expect(sr.getByTestId('stock-split-edit')).toBeVisible()
    await expect(sr.getByTestId('stock-split-delete')).toBeVisible()
    await expect(ui.stockRow(3).getByTestId('stock-cell-pnl')).toHaveText('+20.00') // S1 不变
  })

  test('AC3 零股入账 46.00（12-10）→ 零股行消失、合股已入账 46.00、零股现金 +46.00、现金 4,894.00、已平仓 +6.87；改为 40.00 → 4,888.00、审计 46.00 → 40.00；删除 → 4,848.00、零股回到待入账', async ({ page }) => {
    await scenarioS(page)
    const split = await apiSplit('2026-12-07', 8, 1)
    await fixNow(page, nyInstant('2026-12-11T10:00'))
    const ui = new Ui(page)
    await ui.openPositions()
    const area = await ui.expand()
    await area.getByTestId('stock-fraction-settle').click()
    const m = ui.dialog('fraction-cash-modal')
    await expect(m).toBeVisible()
    await expect(m.getByTestId('fraction-cash-date')).toHaveValue('2026-12-11') // 默认今天
    await m.getByTestId('fraction-cash-amount').fill('46.00')
    await m.getByTestId('fraction-cash-date').fill('2026-12-10')
    await m.getByTestId('fraction-cash-submit').click()
    await expect(page.getByTestId('fraction-cash-modal').getByRole('dialog')).toHaveCount(0)
    await expect(ui.row().getByTestId('stock-position-pending-fraction')).toHaveCount(0)
    await expect(ui.row().getByTestId('stock-position-shares')).toHaveText('15')

    await expect(await ui.cashTotal()).toHaveText('4,894.00')
    const ledger = page.getByTestId('cash-ledger-row').first()
    await expect(ledger.getByTestId('cash-ledger-type')).toHaveText('零股现金')
    await expect(ledger.getByTestId('cash-ledger-amount')).toHaveText('+46.00')

    await page.goto('/closed')
    const closed = page.locator('[data-testid="closed-row"][data-record-type="STOCK"][data-trade-id="5"]')
    await expect(closed.getByTestId('closed-cell-pnl')).toHaveText('+6.87')
    await expect(closed).toContainText('零股现金')
    await expect(page.getByTestId('closed-pnl-total')).toHaveText('+26.87')

    await page.goto('/pnl-summary')
    await expect(page.locator('[data-testid="pnl-month-row"]').filter({ hasText: '2026-12' }).getByTestId('pnl-month-stock')).toHaveText('+6.87')

    await ui.openStocks()
    await expect(ui.stockRow(split).getByTestId('stock-cell-amount')).toContainText('已入账 46.00')
    const cashRow = ui.stockRow(5)
    await expect(cashRow.getByTestId('stock-cell-type')).toContainText('零股现金')
    await expect(cashRow.getByTestId('stock-cell-shares')).toHaveText('0.5000')
    await expect(cashRow.getByTestId('stock-cell-amount')).toContainText('+46.00')
    await expect(cashRow.getByTestId('stock-cell-amount')).toContainText('成本 39.13')
    await expect(cashRow.getByTestId('stock-cell-pnl')).toHaveText('+6.87')

    // 改为 40.00
    await cashRow.getByTestId('stock-fraction-cash-edit').click()
    const e = ui.dialog('fraction-cash-modal')
    await expect(e.getByTestId('fraction-cash-amount')).toHaveValue('46.00')
    await e.getByTestId('fraction-cash-amount').fill('40.00')
    await e.getByTestId('fraction-cash-submit').click()
    await expect(page.getByTestId('fraction-cash-modal').getByRole('dialog')).toHaveCount(0)
    await expect(cashRow.getByTestId('stock-cell-pnl')).toHaveText('+0.87')
    await expect(await ui.cashTotal()).toHaveText('4,888.00')
    await page.goto('/audit')
    await expect(page.getByTestId('audit-row').first()).toContainText('46.00 → 40.00')

    // 删除入账
    await ui.openStocks()
    await ui.stockRow(5).getByTestId('stock-fraction-cash-delete').click()
    await page.getByTestId('stock-delete-confirm').click()
    await expect(ui.stockRow(5)).toHaveCount(0)
    await expect(ui.stockRow(split).getByTestId('stock-cell-amount')).toContainText('0.5000（待入账）')
    await expect(await ui.cashTotal()).toHaveText('4,848.00')
    await ui.openPositions()
    await expect(ui.row().getByTestId('stock-position-pending-fraction')).toHaveText('+ 零股 0.5000 待入账')
  })

  test('AC4 记 1 : 2 → 248 股、1,172.00、平均 4.7258；T1 180 股、T2 68 股；没有零股', async ({ page }) => {
    await scenarioS(page)
    const ui = new Ui(page)
    await ui.openPositions()
    const d = await ui.openSplitDialog()
    await ui.fillSplit('2026-12-07', '1', '2')
    await expect(d.getByTestId('split-kind')).toHaveText('拆股')
    await d.getByTestId('split-preview-button').click()
    await expect(d.getByTestId('split-preview-summary')).toHaveText('调整前 124 股 → 调整后 248 股，没有零股')
    await d.getByTestId('split-submit').click()
    await expect(page.getByTestId('split-modal').getByRole('dialog')).toHaveCount(0)
    await expect(ui.row().getByTestId('stock-position-shares')).toHaveText('248')
    await expect(ui.row().getByTestId('stock-position-total-cost')).toHaveText('1,172.00')
    await expect(ui.row().getByTestId('stock-position-average-cost')).toHaveText('4.7258')
    await expect(ui.row().getByTestId('stock-position-pending-fraction')).toHaveCount(0)
    const area = await ui.expand()
    await expect.poll(() => ui.lots(area)).toEqual([
      [1, '180 | 5.0000 | 900.00'],
      [2, '68 | 4.0000 | 272.00'],
    ])
    await expect(area.getByTestId('stock-fraction-row')).toHaveCount(0)
    await expect(area.getByTestId('stock-lot-split-tag').first()).toHaveText('拆股 1 : 2')
  })

  test('AC5 账户 3 只有 5 股，记 8 : 1 → 0 股 + 零股 0.6250 待入账（成本 50.00），没有卖出 / 拆股按钮；入账 4.00（12-08）→ ZEXA 不再显示，已实现 −46.00', async ({ page }) => {
    await scenarioS(page)
    setApiAccount(null)
    expect((await api('POST', '/api/accounts', { name: '账户3', brokerNote: null })).id).toBe(3)
    setApiAccount(3)
    await stock('TRANSFER_IN', 5, '50.00', '2026-11-01')
    const ui = new Ui(page)
    await ui.openPositions()
    await ui.switchTo(3)
    await ui.row(3).getByTestId('stock-position-split').click()
    const d = ui.dialog('split-modal')
    await expect(d).toBeVisible()
    await ui.fillSplit('2026-12-07', '8', '1')
    await d.getByTestId('split-preview-button').click()
    await expect(d.getByTestId('split-preview-summary')).toHaveText('调整前 5 股 → 调整后 0 股，零股 0.6250 股（成本 50.00，待现金入账）')
    await d.getByTestId('split-submit').click()
    await expect(page.getByTestId('split-modal').getByRole('dialog')).toHaveCount(0)

    const row = ui.row(3)
    await expect(row.getByTestId('stock-position-shares')).toHaveText('0')
    await expect(row.getByTestId('stock-position-pending-fraction')).toHaveText('+ 零股 0.6250 待入账')
    await expect(row.getByTestId('stock-position-sell')).toHaveCount(0)
    await expect(row.getByTestId('stock-position-split')).toHaveCount(0)
    const area = await ui.expand(3)
    await expect(area.getByTestId('stock-fraction-cost')).toHaveText('50.00')
    await area.getByTestId('stock-fraction-settle').click()
    const m = ui.dialog('fraction-cash-modal')
    await m.getByTestId('fraction-cash-amount').fill('4.00')
    await m.getByTestId('fraction-cash-date').fill('2026-12-08')
    await m.getByTestId('fraction-cash-submit').click()
    await expect(page.getByTestId('fraction-cash-modal').getByRole('dialog')).toHaveCount(0)
    await expect(ui.row(3)).toHaveCount(0)

    await page.goto('/closed')
    await expect(page.getByTestId('closed-pnl-total')).toHaveText(`${MINUS}46.00`)
    await expect(await ui.cashTotal()).toHaveText('4.00')
  })

  test('AC6（FEAT-062 取消 R6）有未平期权：拆股时点后该合约还有 BTC → 提交按钮上方显示提示、保留输入、不产生记录；删掉 BTC、未试算直接保存 → 请填写新代码；试算后预填 ZEXA1 → 保存成功', async ({ page }) => {
    await scenarioS(page)
    await apiTrade({ action: 'STO', symbol: SYM, expiration: '2026-12-18', strike: '10', type: 'CALL', netAmount: '50.00', time: '2026-11-25T10:00' })
    const btc = (await api('POST', '/api/option-trades/closes', {
      symbol: SYM, expirationDate: '2026-12-18', strike: '10', optionType: 'CALL', action: 'BTC', contracts: 1, netAmount: '20.00', tradedAtLocal: '2026-12-07T09:31', note: null,
    })).id as number
    const ui = new Ui(page)
    await ui.openPositions()
    const d = await ui.openSplitDialog()
    await ui.fillSplit('2026-12-07', '8', '1')
    await d.getByTestId('split-submit').click()
    await expect(d.getByTestId('split-error')).toHaveText(LATER_OPTION)
    await expect(d.getByTestId('split-error')).toHaveAttribute('data-error-code', 'STOCK_SPLIT_LATER_OPTION_RECORDS')
    // the error is above the submit button and the inputs are kept
    const errBox = await d.getByTestId('split-error').boundingBox()
    const btnBox = await d.getByTestId('split-submit').boundingBox()
    expect(errBox !== null && btnBox !== null && errBox.y < btnBox.y).toBe(true)
    await expect(d.getByTestId('split-effective-date')).toHaveValue('2026-12-07')
    await expect(d.getByTestId('split-ratio-old')).toHaveValue('8')
    await expect(d.getByTestId('split-ratio-new')).toHaveValue('1')
    expect(await stockTradeCount()).toBe(3)

    await api('DELETE', `/api/option-trades/${btc}`, undefined, 204)
    await d.getByTestId('split-submit').click()
    await expect(d.getByTestId('split-error')).toHaveText('请填写 ZEXA 2026-12-18 10C 调整后的代码')
    await expect(d.getByTestId('split-error')).toHaveAttribute('data-error-code', 'STOCK_SPLIT_OPTION_SYMBOL_REQUIRED')
    expect(await stockTradeCount()).toBe(3)

    await d.getByTestId('split-preview-button').click()
    const opt = d.getByTestId('split-preview-option-row')
    await expect(opt).toHaveCount(1)
    await expect(opt.getByTestId('split-preview-option-old')).toHaveText('ZEXA 2026-12-18 10C 空头 1 张，开仓净额 50.00')
    await expect(opt.getByTestId('split-option-new-symbol')).toHaveValue('ZEXA1')
    await d.getByTestId('split-submit').click()
    await expect(page.getByTestId('split-modal').getByRole('dialog')).toHaveCount(0)
    await expect(ui.row().getByTestId('stock-position-shares')).toHaveText('15')
  })

  test('AC7 拒绝显示：生效日 12-09、8 : 8、重复 12-07 2 : 1（R4）、零股到账日期 12-06（R10）', async ({ page }) => {
    await scenarioS(page)
    const ui = new Ui(page)
    await ui.openPositions()
    const d = await ui.openSplitDialog()
    await ui.fillSplit('2026-12-09', '8', '1')
    await d.getByTestId('split-submit').click()
    await expect(d).toContainText('生效日不能晚于今天（2026-12-08）')
    await ui.fillSplit('2026-12-07', '8', '8')
    await d.getByTestId('split-submit').click()
    await expect(d).toContainText('比例两边须为 1–1000 的整数且不相等')
    expect(await stockTradeCount()).toBe(3)
    await d.getByTestId('split-cancel').click()

    await apiSplit('2026-12-07', 8, 1)
    await ui.openPositions()
    const d2 = await ui.openSplitDialog()
    await ui.fillSplit('2026-12-07', '2', '1')
    await d2.getByTestId('split-submit').click()
    await expect(d2.getByTestId('split-error')).toHaveText(R4)
    await d2.getByTestId('split-cancel').click()
    expect(await stockTradeCount()).toBe(4)

    const area = await ui.expand()
    await area.getByTestId('stock-fraction-settle').click()
    const m = ui.dialog('fraction-cash-modal')
    await m.getByTestId('fraction-cash-amount').fill('46.00')
    await m.getByTestId('fraction-cash-date').fill('2026-12-06')
    await m.getByTestId('fraction-cash-submit').click()
    await expect(m).toContainText('零股到账日期不能早于生效日（2026-12-07）')
    expect(await stockTradeCount()).toBe(4)
  })

  test('AC8 已记 8 : 1：股票交易列表删除 T2 → 显示 R7；录 12-07 10:00 卖出 15 股后持仓 0 股 + 零股 0.5000 待入账', async ({ page }) => {
    await scenarioS(page)
    await apiSplit('2026-12-07', 8, 1)
    const ui = new Ui(page)
    await ui.openStocks()
    await ui.stockRow(2).getByTestId('stock-delete').click()
    await page.getByTestId('stock-delete-confirm').click()
    await expect(page.getByTestId('stock-delete-error')).toHaveText(R7)
    await expect(page.getByTestId('stock-delete-error')).toHaveAttribute('data-error-code', 'STOCK_SPLIT_LOCKED')
    expect(await stockTradeCount()).toBe(4)

    await stock('SELL', 15, '1350.00', '2026-12-07T10:00')
    await ui.openPositions()
    await expect(ui.row().getByTestId('stock-position-shares')).toHaveText('0')
    await expect(ui.row().getByTestId('stock-position-pending-fraction')).toHaveText('+ 零股 0.5000 待入账')
  })

  test('AC9 删除合股：之后有卖出 → R8；零股已入账 → R9；删入账后删合股 → 恢复 124 股、1,172.00、现金 4,848.00；改备注、删除都写审计', async ({ page }) => {
    await scenarioS(page)
    const split = await apiSplit('2026-12-07', 8, 1)
    const sell = await stock('SELL', 5, '450.00', '2026-12-08T10:00')
    const ui = new Ui(page)
    await ui.openStocks()

    // 改备注
    await ui.stockRow(split).getByTestId('stock-split-edit').click()
    const n = ui.dialog('split-note-modal')
    await n.getByTestId('split-note-input').fill('券商通知 12-07 生效')
    await n.getByTestId('split-note-submit').click()
    await expect(page.getByTestId('split-note-modal').getByRole('dialog')).toHaveCount(0)
    await expect(ui.stockRow(split)).toContainText('券商通知 12-07 生效')

    await ui.stockRow(split).getByTestId('stock-split-delete').click()
    await page.getByTestId('stock-delete-confirm').click()
    await expect(page.getByTestId('stock-delete-error')).toHaveText(R8)
    await page.getByTestId('stock-delete-cancel').click()

    await api('DELETE', `/api/stock-trades/${sell}`, undefined, 204)
    await apiFractionCash(split, '46.00', '2026-12-08')
    await ui.openStocks()
    await ui.stockRow(split).getByTestId('stock-split-delete').click()
    await page.getByTestId('stock-delete-confirm').click()
    await expect(page.getByTestId('stock-delete-error')).toHaveText(R9)
    await page.getByTestId('stock-delete-cancel').click()

    await api('DELETE', `/api/stock-splits/${split}/fraction-cash`, undefined, 204)
    await ui.openStocks()
    await ui.stockRow(split).getByTestId('stock-split-delete').click()
    await page.getByTestId('stock-delete-confirm').click()
    await expect(ui.stockRow(split)).toHaveCount(0)

    await ui.openPositions()
    await expect(ui.row().getByTestId('stock-position-shares')).toHaveText('124')
    await expect(ui.row().getByTestId('stock-position-total-cost')).toHaveText('1,172.00')
    await expect(ui.row().getByTestId('stock-position-pending-fraction')).toHaveCount(0)
    await expect(await ui.cashTotal()).toHaveText('4,848.00')
    await page.goto('/audit')
    await expect(page.getByTestId('audit-row').filter({ hasText: '合股 ZEXA 8 : 1（生效日 2026-12-07）' })).toHaveCount(2) // 改备注 + 删除
  })

  test('AC10 现价 90.00：市值 +1,350.00、未实现 +217.13；T1 11 股 78.2609 +129.13 标签合股 8 : 1；T2 4 股 +88.00；全部账户数字相同，没有拆股 / 入账 / 修改 / 删除按钮', async ({ page }) => {
    await scenarioS(page)
    const split = await apiSplit('2026-12-07', 8, 1)
    await api('PUT', `/api/market-data/overrides/underlyings/${SYM}`, { price: '90.00' }, 200)
    const ui = new Ui(page)
    await ui.openPositions()
    const check = async (accountId: number, allAccounts: boolean): Promise<void> => {
      const row = ui.row(accountId)
      await expect(row.getByTestId('stock-position-shares')).toHaveText('15')
      await expect(row.getByTestId('stock-position-market-value')).toContainText('1,350.00')
      await expect(row.getByTestId('stock-position-unrealized-pnl')).toContainText('+217.13')
      await expect(row.getByTestId('stock-position-pending-fraction')).toHaveText('+ 零股 0.5000 待入账')
      const area = await ui.expand(accountId)
      const t1 = area.locator('[data-testid="stock-lot-row"][data-trade-id="1"]')
      await expect(t1.getByTestId('stock-lot-remaining-shares')).toHaveText('11')
      await expect(t1.getByTestId('stock-lot-cost-per-share')).toHaveText('78.2609')
      await expect(t1.getByTestId('stock-lot-unrealized-pnl')).toContainText('+129.13')
      await expect(t1.getByTestId('stock-lot-split-tag')).toHaveText('合股 8 : 1')
      await expect(t1.getByTestId('stock-lot-split-tag')).toHaveAttribute('data-detail', '2026-12-07：90 股 → 11 股')
      const t2 = area.locator('[data-testid="stock-lot-row"][data-trade-id="2"]')
      await expect(t2.getByTestId('stock-lot-remaining-shares')).toHaveText('4')
      await expect(t2.getByTestId('stock-lot-unrealized-pnl')).toContainText('+88.00')
      await expect(area.getByTestId('stock-fraction-row')).toHaveCount(1)
      if (allAccounts) {
        await expect(row.getByTestId('stock-position-split')).toHaveCount(0)
        await expect(area.getByTestId('stock-fraction-settle')).toHaveCount(0)
      } else {
        await expect(row.getByTestId('stock-position-split')).toBeVisible()
        await expect(area.getByTestId('stock-fraction-settle')).toBeVisible()
      }
    }
    await check(2, false)
    await ui.switchTo('all')
    await check(2, true)

    await ui.openStocks()
    await expect(ui.stockRow(split).getByTestId('stock-cell-type')).toHaveText('合股 8 : 1')
    await expect(page.getByTestId('stock-split-edit')).toHaveCount(0)
    await expect(page.getByTestId('stock-split-delete')).toHaveCount(0)
  })
})
