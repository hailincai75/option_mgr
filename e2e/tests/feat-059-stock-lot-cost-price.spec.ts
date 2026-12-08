import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant, setBackendNow } from '../support/clock'
import { apiTransfer, expect, MINUS as M, test } from '../support/fixtures'
import { apiTransferInShares } from '../support/trade'

/**
 * FEAT-059 股票批次明细显示每股成本和现价 E2E (AC 1–5; contract docs/api/FEAT-059.md). Same approach as FEAT-048: fake
 * CBOE via the e2e test-support endpoints, fixed backend clock + page.clock, fictional tickers ZZQ / QXV only.
 *
 * Scenario (today 2026-11-16 Mon, 10:00 pull: ZZQ 8.65, QXV never quoted; no option positions):
 *   甲账户 (id 1): S1 转入 ZZQ 100 950.00 (10-01); S2 BUY ZZQ 150 1,250.65 (11-03 10:00); S3 BUY QXV 10 125.00 (11-04 10:00)
 *   乙账户 (id 2): S4 BUY ZZQ 80 700.00 (11-05 10:00)
 *
 * New test ids in stock-lot-row: stock-lot-cost-per-share, stock-lot-price.
 */

const NO_QUOTE = '无报价'
const HEADERS = ['来源', '时间（美东）', '原股数', '剩余股数', '每股成本', '剩余成本', '现价', '市值', '未实现盈亏', '备注']

/** Layout screenshots for a manual look; system temp directory, never in the repository. */
const SHOTS = join(tmpdir(), 'option-mgr-feat-059')

// "剩余股数 | 每股成本 | 剩余成本 | 现价 | 市值 | 未实现盈亏"
const S1 = `100 | 9.5000 | 950.00 | 8.65 | +865.00 | ${M}85.00`
const S2 = '150 | 8.3377 | 1,250.65 | 8.65 | +1,297.50 | +46.85'
const S4 = `80 | 8.7500 | 700.00 | 8.65 | +692.00 | ${M}8.00`

async function call(method: string, path: string, body: unknown, expected: number): Promise<Record<string, unknown>> {
  const r = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === null ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  if (r.status !== expected) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? (JSON.parse(text) as Record<string, unknown>) : {}
}

const buy = async (symbol: string, shares: number, amount: string, tradedAtLocal: string): Promise<number> =>
  (await call('POST', '/api/stock-trades', { type: 'BUY', symbol, shares, amount, tradedAtLocal, note: null }, 201)).id as number

type Ids = Record<'S1' | 'S2' | 'S3' | 'S4', number>

async function scenario(page: Page): Promise<Ids> {
  await setBackendNow(nyInstant('2026-11-13T10:30'))
  setApiAccount(1)
  await call('PUT', '/api/accounts/1', { name: '甲账户', brokerNote: null }, 200)
  expect((await call('POST', '/api/accounts', { name: '乙账户', brokerNote: null }, 201)).id).toBe(2)
  await apiTransfer('DEPOSIT', '50000.00', '2026-10-01T09:00')
  const s1 = await apiTransferInShares('ZZQ', 100, '2026-10-01', '950.00')
  const s2 = await buy('ZZQ', 150, '1250.65', '2026-11-03T10:00')
  const s3 = await buy('QXV', 10, '125.00', '2026-11-04T10:00')
  setApiAccount(2)
  await apiTransfer('DEPOSIT', '20000.00', '2026-10-01T09:00')
  const s4 = await buy('ZZQ', 80, '700.00', '2026-11-05T10:00')
  setApiAccount(1)

  const data = { symbol: 'ZZQ', current_price: 8.65, bid: null, ask: null, prev_day_close: 8.5, options: [] }
  const zzq = { httpStatus: 200, body: { timestamp: '2026-11-16 09:45:00', data } }
  await call('PUT', '/api/test-support/market-data/sources', { finnhubKeyPresent: true, cboe: { ZZQ: zzq }, finnhub: {} }, 204)
  await setBackendNow(nyInstant('2026-11-16T10:00'))
  expect((await call('POST', '/api/test-support/market-data/tick', null, 200)).ran).toBe(true)
  await fixNow(page, nyInstant('2026-11-16T10:05'))
  return { S1: s1, S2: s2, S3: s3, S4: s4 }
}

class Ui {
  constructor(readonly page: Page) {}

  id(s: string): Locator {
    return this.page.getByTestId(s)
  }

  async open(): Promise<void> {
    await this.page.goto('/positions')
    await expect(this.id('positions-as-of')).toBeVisible()
  }

  row(symbol: string, accountId = 1): Locator {
    return this.page.locator(`[data-testid="stock-position-row"][data-symbol="${symbol}"][data-account-id="${accountId}"]`)
  }

  async expand(row: Locator): Promise<Locator> {
    const btn = row.getByTestId('stock-position-expand')
    if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click()
    const table = row.locator('xpath=following-sibling::tr[1]').getByTestId('stock-position-lots')
    await expect(table).toBeVisible()
    return table
  }

  /** The lot rows, top to bottom, are exactly [trade id, line] (format above). */
  async expectLots(table: Locator, lots: [number, string][]): Promise<void> {
    await expect
      .poll(() =>
        table.getByTestId('stock-lot-row').evaluateAll((rs) =>
          rs.map((r) => [
            Number(r.getAttribute('data-trade-id')),
            ['remaining-shares', 'cost-per-share', 'remaining-cost', 'price', 'market-value', 'unrealized-pnl']
              .map((c) => r.querySelector(`[data-testid="stock-lot-${c}"]`)?.textContent?.trim() ?? '(missing)')
              .join(' | '),
          ]),
        ),
      )
      .toEqual(lots)
  }

  async shot(name: string): Promise<void> {
    mkdirSync(SHOTS, { recursive: true })
    await this.page.screenshot({ path: join(SHOTS, name), fullPage: true })
  }
}

test.afterEach(() => {
  setApiAccount(1)
})

test.describe('FEAT-059 股票批次明细显示每股成本和现价', () => {
  test('AC1 展开 ZZQ：列顺序；S1 9.5000 / 8.65、S2 8.3377 / 8.65；两个新列右对齐、单元格在对应列下；主行 8.8026', async ({ page }) => {
    const ids = await scenario(page)
    const ui = new Ui(page)
    await page.setViewportSize({ width: 1230, height: 900 })
    await ui.open()
    const t = await ui.expand(ui.row('ZZQ'))
    await expect(t.locator('thead th')).toHaveText(HEADERS)
    await ui.expectLots(t, [[ids.S1, S1], [ids.S2, S2]])
    await expect(ui.row('ZZQ').getByTestId('stock-position-average-cost')).toHaveText('8.8026')
    const cells = t.getByTestId('stock-lot-row').first().locator('td')
    for (const [header, text] of [['每股成本', '9.5000'], ['现价', '8.65']] as const) {
      const i = HEADERS.indexOf(header)
      await expect(cells.nth(i)).toHaveText(text)
      await expect(cells.nth(i)).toHaveCSS('text-align', 'right')
      await expect(t.locator('thead th').nth(i)).toHaveCSS('text-align', 'right')
    }
    await ui.shot('stock-lots-1230.png')
  })

  test('AC2 页面上指定批次 S2 卖出 147 股 1,270.00 → S2 剩 3 股、8.3367、25.01、8.65、+25.95；S1 不变', async ({ page }) => {
    const ids = await scenario(page)
    const ui = new Ui(page)
    await ui.open()
    await ui.row('ZZQ').getByTestId('stock-position-sell').click()
    await ui.id('stock-entry-time').fill('2026-11-16T10:02')
    const lots = ui.id('stock-entry-form').getByTestId('stock-entry-lots')
    await lots.getByTestId('stock-entry-lot-mode-specified').check()
    const lotRow = lots.locator(`[data-testid="stock-entry-lot-row"][data-trade-id="${ids.S2}"]`)
    await expect(lotRow.getByTestId('stock-entry-lot-cost-per-share')).toHaveText('8.3377') // same value as the details
    await lotRow.getByTestId('stock-entry-lot-input').fill('147')
    await ui.id('stock-entry-amount').fill('1270.00')
    await ui.id('stock-entry-submit').click()
    await expect(ui.id('stock-entry-confirmation-type')).toHaveText('卖出')

    await ui.id('nav-positions').click()
    const t = await ui.expand(ui.row('ZZQ'))
    await ui.expectLots(t, [[ids.S1, S1], [ids.S2, '3 | 8.3367 | 25.01 | 8.65 | +25.95 | +0.94']])
  })

  test('AC3 主行手动价 9.00 → 两个批次现价 9.00、市值 +900.00 / +1,350.00、每股成本不变，批次行没有手动设置 / 清除 / 标签；清除后恢复 8.65', async ({ page }) => {
    const ids = await scenario(page)
    const ui = new Ui(page)
    await ui.open()
    const row = ui.row('ZZQ')
    const t = await ui.expand(row)
    await ui.expectLots(t, [[ids.S1, S1], [ids.S2, S2]])

    await row.getByTestId('stock-position-price-set').click()
    const modal = ui.id('manual-quote-modal')
    await modal.getByTestId('manual-quote-price').fill('9.00')
    await modal.getByTestId('manual-quote-submit').click()
    await expect(modal.getByRole('dialog')).toHaveCount(0)
    await expect(row.getByTestId('stock-position-price')).toHaveText('9.00')
    await expect(row.getByTestId('stock-position-price-manual')).toBeVisible()
    await ui.expectLots(t, [
      [ids.S1, `100 | 9.5000 | 950.00 | 9.00 | +900.00 | ${M}50.00`],
      [ids.S2, '150 | 8.3377 | 1,250.65 | 9.00 | +1,350.00 | +99.35'],
    ])
    await expect(t.getByRole('button')).toHaveCount(0)
    await expect(t).not.toContainText(/手动|清除|行情未更新/)

    await row.getByTestId('stock-position-price-clear').click()
    await expect(row.getByTestId('stock-position-price-manual')).toHaveCount(0)
    await ui.expectLots(t, [[ids.S1, S1], [ids.S2, S2]])
  })

  test('AC4 QXV 没有报价：S3 每股成本 12.5000、剩余成本 125.00；现价、市值、未实现盈亏都为 无报价', async ({ page }) => {
    const ids = await scenario(page)
    const ui = new Ui(page)
    await ui.open()
    await expect(ui.row('QXV').getByTestId('stock-position-price')).toHaveText(NO_QUOTE)
    const t = await ui.expand(ui.row('QXV'))
    await ui.expectLots(t, [[ids.S3, `10 | 12.5000 | 125.00 | ${NO_QUOTE} | ${NO_QUOTE} | ${NO_QUOTE}`]])
  })

  test('AC5 全部账户：甲账户 S1、S2 同验收 1；乙账户 S4 8.7500、700.00、8.65、+692.00、−8.00', async ({ page }) => {
    const ids = await scenario(page)
    const ui = new Ui(page)
    await page.setViewportSize({ width: 1230, height: 900 })
    await ui.open()
    await ui.id('account-switcher').click()
    await ui.id('account-option-all').click()
    await expect(ui.id('account-switcher')).toHaveAttribute('data-all-accounts', 'true')
    const jia = await ui.expand(ui.row('ZZQ', 1))
    const yi = await ui.expand(ui.row('ZZQ', 2))
    await expect(yi.locator('thead th')).toHaveText(HEADERS)
    await ui.expectLots(jia, [[ids.S1, S1], [ids.S2, S2]])
    await ui.expectLots(yi, [[ids.S4, S4]])
    await ui.shot('stock-lots-all-accounts-1230.png')
  })
})
