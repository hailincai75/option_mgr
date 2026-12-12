import type { Locator, Page } from '@playwright/test'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant, setBackendNow } from '../support/clock'
import { expect, MINUS, test } from '../support/fixtures'

/**
 * FEAT-063 盈亏汇总页显示当前未实现盈亏 (docs/requirements/FEAT-063-unrealized-on-pnl-page.md, Q339–Q342 all A;
 * contract docs/api/FEAT-063.md). The REST side (exact JSON, Q339 null rule, consistency with unrealized-summary,
 * boundaries) is in backend/.../systemtest/Feat063UnrealizedOnPnlSystemTest; here what the user sees on the 盈亏汇总
 * page (block "当前未实现（按当前行情）") and that it matches the positions page.
 *
 * Scenario U (fictional tickers; today Friday 2026-12-11, the 10:00 pull succeeds; multiplier 100):
 *   Account A (默认账户, id 1): R1 转入 100 IXQZ 5,850.00 → 卖出 6,000.00 (11-05) stock +150.00; R2 STO ZEXA 12-18 50C
 *     120.00 / BTC 300.00 (12-10) option −180.00; P1 STO ZEXA 2027-01-15 55C 410.00 (12-10), mark 3.20; P2 STO QRTV
 *     12-18 45P 60.00, not in the chain → 无报价; QRTV 100 股 5,000.00, price 52.00.
 *     QA addition (reported to the coordinator): short calls must be covered (FEAT-039), so A also holds 100 ZEXA
 *     5,000.00 at price 50.00 → unrealized 0.00; every number the page shows stays as in the requirement.
 *   Account B (id 2): P3 STO IXQZ 12-18 60P 150.00, mark 1.00.
 */

const ny = (local: string): string => nyInstant(local)
const A_NAME = '默认账户'
const B_NAME = '账户B'
const TITLE = '当前未实现（按当前行情）'
const RANGE_HINT = '合计只在不选日期范围时显示'
const NOTE =
  '卖出期权在平仓、作废、被指派 / 行权之前，收到的权利金不计入已实现，而是体现在未实现（权利金 − 当前买回成本）；未实现已含开仓手续费、未扣平仓手续费，按行情计算，仅供参考。'
const NO_QUOTE_1 = '1 个持仓无报价，未计入'
const P2 = 'QRTV 2026-12-18 45 P'

// ------------------------------------------------------------------------------------------------ REST seeding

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

const deposit = (amount: string): Promise<unknown> =>
  api('POST', '/api/cash/transfers', { type: 'DEPOSIT', amount, occurredAtLocal: '2026-09-01T10:00', remark: null })

const transferIn = (symbol: string, shares: number, amount: string, tradeDate: string): Promise<unknown> =>
  api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol, shares, amount, tradeDate, note: null })

const sell = (symbol: string, shares: number, amount: string, tradedAtLocal: string): Promise<unknown> =>
  api('POST', '/api/stock-trades', { type: 'SELL', symbol, shares, amount, tradedAtLocal, note: null })

const sto = (symbol: string, exp: string, strike: string, optionType: 'CALL' | 'PUT', netAmount: string, tradedAtLocal: string): Promise<unknown> =>
  api('POST', '/api/option-trades', {
    symbol, expirationDate: exp, strike, optionType, action: 'STO', contracts: 1, netAmount, tradedAtLocal, multiplier: 100, note: null,
  })

const btc = (symbol: string, exp: string, strike: string, optionType: 'CALL' | 'PUT', netAmount: string, tradedAtLocal: string): Promise<unknown> =>
  api('POST', '/api/option-trades/closes', {
    symbol, expirationDate: exp, strike, optionType, action: 'BTC', contracts: 1, netAmount, tradedAtLocal, note: null,
  })

type Opt = Record<string, number | string>
type SourceResponse = { httpStatus: number; body: unknown }

function cboe(symbol: string, price: number, options: Opt[]): SourceResponse {
  return {
    httpStatus: 200,
    body: { timestamp: '2026-12-11 09:59:00', data: { symbol, current_price: price, bid: null, ask: null, prev_day_close: 50, options } },
  }
}

async function setSources(p1Bid: number, p1Ask: number): Promise<void> {
  const cboeMap = {
    ZEXA: cboe('ZEXA', 50, [{ option: 'ZEXA270115C00055000', bid: p1Bid, ask: p1Ask }]),
    QRTV: cboe('QRTV', 52, []),
    IXQZ: cboe('IXQZ', 61, [{ option: 'IXQZ261218P00060000', bid: 0.95, ask: 1.05 }]),
  }
  const r = await fetch(`${BACKEND_URL}/api/test-support/market-data/sources`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ finnhubKeyPresent: true, cboe: cboeMap, finnhub: {} }),
  })
  if (r.status !== 204) throw new Error(`PUT sources: ${r.status} ${await r.text()}`)
}

async function tickAt(local: string): Promise<void> {
  await setBackendNow(ny(local))
  const r = await fetch(`${BACKEND_URL}/api/test-support/market-data/tick`, { method: 'POST' })
  if (r.status !== 200) throw new Error(`tick: ${r.status} ${await r.text()}`)
  const body = (await r.json()) as { ran: boolean }
  if (!body.ran) throw new Error(`tick at ${local} did not run: ${JSON.stringify(body)}`)
}

/** Scenario U + the 10:00 pull; backend and browser clock then at 10:01. Returns account B's id. */
async function scenarioU(page: Page): Promise<number> {
  await setBackendNow(ny('2026-12-11T09:50'))
  setApiAccount(1)
  await deposit('50000.00')
  await transferIn('IXQZ', 100, '5850.00', '2026-10-01')
  await sell('IXQZ', 100, '6000.00', '2026-11-05T10:00')
  await transferIn('ZEXA', 100, '5000.00', '2026-10-01') // QA addition: cover for the short calls
  await sto('ZEXA', '2026-12-18', '50', 'CALL', '120.00', '2026-11-20T10:00')
  await btc('ZEXA', '2026-12-18', '50', 'CALL', '300.00', '2026-12-10T10:00')
  await sto('ZEXA', '2027-01-15', '55', 'CALL', '410.00', '2026-12-10T10:30')
  await sto('QRTV', '2026-12-18', '45', 'PUT', '60.00', '2026-12-01T10:00')
  await transferIn('QRTV', 100, '5000.00', '2026-10-01')
  setApiAccount(null)
  const b = (await api('POST', '/api/accounts', { name: B_NAME, brokerNote: null })).id as number
  setApiAccount(b)
  await deposit('20000.00')
  await sto('IXQZ', '2026-12-18', '60', 'PUT', '150.00', '2026-12-01T10:05')
  setApiAccount(1)
  await setSources(3.15, 3.25)
  await tickAt('2026-12-11T10:00')
  await fixNow(page, ny('2026-12-11T10:01'))
  return b
}

// ------------------------------------------------------------------------------------------------ page helpers

const id = (page: Page, testId: string): Locator => page.getByTestId(testId)

async function colorOf(l: Locator): Promise<'green' | 'red' | 'other'> {
  const colors = await l.evaluate((el) => [el, ...Array.from(el.querySelectorAll('*'))].map((e) => getComputedStyle(e).color))
  for (const c of colors) {
    const [r, g] = (c.match(/\d+/g) ?? []).map(Number)
    if (r === undefined || g === undefined) continue
    if (g > r + 40) return 'green'
    if (r > g + 40) return 'red'
  }
  return 'other'
}

async function openPnl(page: Page, search = ''): Promise<void> {
  await page.goto(`/pnl-summary${search}`)
  await expect(id(page, 'pnl-unrealized')).toBeVisible()
}

async function navPnl(page: Page): Promise<void> {
  await id(page, 'nav-pnl-summary').click()
  await expect(page).toHaveURL(/\/pnl-summary/)
  await expect(id(page, 'pnl-unrealized')).toBeVisible()
}

/** 未实现一行: option / stock / total. */
async function expectUnrealized(page: Page, option: string, stock: string, total: string): Promise<void> {
  await expect(id(page, 'pnl-unrealized-option')).toHaveText(option)
  await expect(id(page, 'pnl-unrealized-stock')).toHaveText(stock)
  await expect(id(page, 'pnl-unrealized-total')).toHaveText(total)
}

/** 已实现 + 当前未实现: option / stock / total. */
async function expectCombined(page: Page, option: string, stock: string, total: string): Promise<void> {
  await expect(id(page, 'pnl-combined')).toBeVisible()
  await expect(id(page, 'pnl-combined')).toContainText('已实现 + 当前未实现：')
  await expect(id(page, 'pnl-combined-option')).toHaveText(option)
  await expect(id(page, 'pnl-combined-stock')).toHaveText(stock)
  await expect(id(page, 'pnl-combined-total')).toHaveText(total)
  await expect(id(page, 'pnl-combined-range-hint')).toHaveCount(0)
}

async function expectRealized(page: Page, line: string, breakdown?: string): Promise<void> {
  await expect(id(page, 'pnl-total-line')).toHaveText(line)
  if (breakdown !== undefined) await expect(id(page, 'pnl-total-breakdown')).toHaveText(breakdown)
}

async function switchTo(page: Page, accountId: number, name: string): Promise<void> {
  await id(page, 'account-switcher').click()
  await expect(id(page, `account-option-${accountId}`)).toBeVisible()
  await id(page, `account-option-${accountId}`).click()
  await expect(id(page, 'account-current')).toHaveText(name)
}

async function switchToAll(page: Page): Promise<void> {
  await id(page, 'account-switcher').click()
  await expect(id(page, 'account-option-all')).toBeVisible()
  await id(page, 'account-option-all').click()
  await expect(id(page, 'account-switcher')).toHaveAttribute('data-all-accounts', 'true')
}

/** Positions page top totals row (FEAT-017). */
async function expectPositionsTotals(page: Page, option: string, stock: string, total: string): Promise<void> {
  await expect(id(page, 'unrealized-summary')).toBeVisible()
  await expect(id(page, 'unrealized-summary-option-unrealized-pnl')).toHaveText(option)
  await expect(id(page, 'unrealized-summary-stock-unrealized-pnl')).toHaveText(stock)
  await expect(id(page, 'unrealized-summary-total-unrealized-pnl')).toHaveText(total)
}

/** Marks the document so a full reload would be noticed. */
async function markNoReload(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __feat063: boolean }).__feat063 = true
  })
}

async function expectNotReloaded(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __feat063?: boolean }).__feat063 === true)).toBe(true)
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-063 盈亏汇总页显示当前未实现盈亏', () => {
  test('AC1 + AC2: account A all time: realized unchanged (2, −30.00); unrealized +90.00 | +200.00 | +290.00, quote 2026-12-11 10:00, 1 no-quote; combined −90.00 | +350.00 | +260.00; note; colors', async ({ page }) => {
    await scenarioU(page)
    await openPnl(page)
    await expectRealized(page, `共 2 笔，已实现盈亏合计 ${MINUS}30.00`, `期权 1 笔 ${MINUS}180.00 · 股票 1 笔 +150.00`)
    await expect(id(page, 'pnl-unrealized-title-link')).toHaveText(TITLE)
    await expectUnrealized(page, '+90.00', '+200.00', '+290.00')
    await expect(id(page, 'pnl-unrealized-line')).toContainText('期权 未实现')
    await expect(id(page, 'pnl-unrealized-line')).toContainText('股票 未实现')
    await expect(id(page, 'pnl-unrealized-line')).toContainText('合计 未实现')
    await expect(id(page, 'pnl-unrealized-quote-time')).toHaveText('2026-12-11 10:00')
    await expect(id(page, 'pnl-unrealized-excluded')).toHaveText(NO_QUOTE_1)
    await expectCombined(page, `${MINUS}90.00`, '+350.00', '+260.00')
    await expect(id(page, 'pnl-unrealized-note')).toHaveText(NOTE)
    // Q342 A: no market value on this page
    await expect(id(page, 'pnl-unrealized')).not.toContainText('市值')
    // 正绿负红
    expect(await colorOf(id(page, 'pnl-unrealized-option'))).toBe('green')
    expect(await colorOf(id(page, 'pnl-combined-option'))).toBe('red')
    expect(await colorOf(id(page, 'pnl-combined-total'))).toBe('green')
    // the tables stay realized only (no unrealized column)
    for (const card of ['pnl-by-symbol', 'pnl-by-month']) {
      const headers = (await id(page, card).locator('thead th').allTextContents()).map((h) => h.trim())
      expect(headers.slice(1)).toEqual(['笔数', '期权', '股票', '合计'])
    }
  })

  test('AC3: the title links to the positions page, whose totals row shows the same +90.00 | +200.00 | +290.00', async ({ page }) => {
    await scenarioU(page)
    await openPnl(page)
    await expectUnrealized(page, '+90.00', '+200.00', '+290.00')
    await id(page, 'pnl-unrealized-title-link').click()
    await expect(page).toHaveURL(/\/positions$/)
    await expectPositionsTotals(page, '+90.00', '+200.00', '+290.00')
  })

  test('AC4: range 2026-12-01 ~ 2026-12-11: realized 1 / −180.00, unrealized unchanged, combined replaced by the hint; only a start date → hint too; clear → AC2 again', async ({ page }) => {
    await scenarioU(page)
    await openPnl(page)
    await expectCombined(page, `${MINUS}90.00`, '+350.00', '+260.00')
    await id(page, 'pnl-filter-start-date').fill('2026-12-01')
    await id(page, 'pnl-filter-end-date').fill('2026-12-11')
    await id(page, 'pnl-filter-submit').click()
    await expectRealized(page, `共 1 笔，已实现盈亏合计 ${MINUS}180.00`)
    await expectUnrealized(page, '+90.00', '+200.00', '+290.00')
    await expect(id(page, 'pnl-unrealized-excluded')).toHaveText(NO_QUOTE_1)
    await expect(id(page, 'pnl-combined')).toHaveCount(0)
    await expect(id(page, 'pnl-combined-range-hint')).toHaveText(RANGE_HINT)

    await id(page, 'pnl-filter-clear').click()
    await expectRealized(page, `共 2 笔，已实现盈亏合计 ${MINUS}30.00`)
    await expectCombined(page, `${MINUS}90.00`, '+350.00', '+260.00')

    // only a start date is a range too (Q339)
    await id(page, 'pnl-filter-start-date').fill('2026-11-01')
    await id(page, 'pnl-filter-end-date').fill('')
    await id(page, 'pnl-filter-submit').click()
    await expect(id(page, 'pnl-combined-range-hint')).toHaveText(RANGE_HINT)
    await expectUnrealized(page, '+90.00', '+200.00', '+290.00')
  })

  test('AC5: quotes refreshed (P1 mark 2.50) without reloading the page: option +160.00, total +360.00; combined −20.00 | +350.00 | +330.00; realized unchanged; quote 10:05', async ({ page }) => {
    await scenarioU(page)
    await openPnl(page)
    await expectUnrealized(page, '+90.00', '+200.00', '+290.00')
    await markNoReload(page)
    await setSources(2.45, 2.55)
    await fixNow(page, ny('2026-12-11T10:05'))
    await id(page, 'nav-positions').click()
    await expect(id(page, 'market-data-refresh')).toBeVisible()
    const refreshed = page.waitForResponse((r) => r.url().includes('/api/market-data/refresh') && r.request().method() === 'POST')
    await id(page, 'market-data-refresh').click()
    expect((await refreshed).status()).toBe(200)
    await expectPositionsTotals(page, '+160.00', '+200.00', '+360.00')
    await navPnl(page)
    await expectUnrealized(page, '+160.00', '+200.00', '+360.00')
    await expect(id(page, 'pnl-unrealized-quote-time')).toHaveText('2026-12-11 10:05')
    await expectCombined(page, `${MINUS}20.00`, '+350.00', '+330.00')
    await expectRealized(page, `共 2 笔，已实现盈亏合计 ${MINUS}30.00`)
    await expectNotReloaded(page)
  })

  test('AC6: manual mark 0.40 on P2 (positions page): option +110.00, total +310.00, no 未计入; combined −70.00 | +350.00 | +280.00', async ({ page }) => {
    await scenarioU(page)
    await openPnl(page)
    await expect(id(page, 'pnl-unrealized-excluded')).toHaveText(NO_QUOTE_1)
    await markNoReload(page)
    await id(page, 'nav-positions').click()
    const row = page.locator(`[data-testid="position-row"][data-contract="${P2}"]`)
    await row.getByTestId('position-mark-set').click()
    const modal = id(page, 'manual-quote-modal')
    await expect(modal.getByRole('dialog')).toBeVisible()
    await modal.getByTestId('manual-quote-price').fill('0.40')
    await modal.getByTestId('manual-quote-submit').click()
    await expect(modal.getByRole('dialog')).toHaveCount(0)
    await expectPositionsTotals(page, '+110.00', '+200.00', '+310.00')
    await navPnl(page)
    await expectUnrealized(page, '+110.00', '+200.00', '+310.00')
    await expect(id(page, 'pnl-unrealized-excluded')).toHaveCount(0)
    await expectCombined(page, `${MINUS}70.00`, '+350.00', '+280.00')
    await expectNotReloaded(page)
  })

  test('AC7: BTC P1 at 320.00 → realized 3 / +60.00 (option −90.00); option unrealized 0.00, total +200.00, P2 still 未计入; combined −90.00 | +350.00 | +260.00 (same as AC2)', async ({ page }) => {
    await scenarioU(page)
    await btc('ZEXA', '2027-01-15', '55', 'CALL', '320.00', '2026-12-11T10:00')
    await openPnl(page)
    await expectRealized(page, '共 3 笔，已实现盈亏合计 +60.00', `期权 2 笔 ${MINUS}90.00 · 股票 1 笔 +150.00`)
    await expectUnrealized(page, '0.00', '+200.00', '+200.00')
    await expect(id(page, 'pnl-unrealized-excluded')).toHaveText(NO_QUOTE_1)
    await expectCombined(page, `${MINUS}90.00`, '+350.00', '+260.00')
  })

  test('AC8: account B: realized 0.00; unrealized +50.00 | 0.00 | +50.00, no 未计入; combined +50.00 | 0.00 | +50.00. All accounts: +140.00 | +200.00 | +340.00, 1 no-quote; combined −40.00 | +350.00 | +310.00; title → all-accounts positions', async ({ page }) => {
    const b = await scenarioU(page)
    await openPnl(page)
    await switchTo(page, b, B_NAME)
    await expect(id(page, 'pnl-total')).toHaveText('0.00')
    await expectUnrealized(page, '+50.00', '0.00', '+50.00')
    await expect(id(page, 'pnl-unrealized-excluded')).toHaveCount(0)
    await expectCombined(page, '+50.00', '0.00', '+50.00')

    await switchToAll(page)
    await expectUnrealized(page, '+140.00', '+200.00', '+340.00')
    await expect(id(page, 'pnl-unrealized-excluded')).toHaveText(NO_QUOTE_1)
    await expectCombined(page, `${MINUS}40.00`, '+350.00', '+310.00')
    // Q340 A: one cross-account line, no per-account rows in the block
    await expect(id(page, 'pnl-unrealized-option')).toHaveCount(1)
    await expect(id(page, 'pnl-unrealized')).not.toContainText(B_NAME)
    await expect(id(page, 'pnl-unrealized')).not.toContainText(A_NAME)
    await id(page, 'pnl-unrealized-title-link').click()
    await expect(page).toHaveURL(/\/positions$/)
    await expect(id(page, 'account-switcher')).toHaveAttribute('data-all-accounts', 'true')
    await expectPositionsTotals(page, '+140.00', '+200.00', '+340.00')

    await switchTo(page, 1, A_NAME)
    await navPnl(page)
    await expectUnrealized(page, '+90.00', '+200.00', '+290.00')
  })

  test('AC9: FEAT-062 acceptance 4 account (8 : 1, ZEXA price 40.00): option unrealized includes ZEXA1 5C +13.80, same as the positions page', async ({ page }) => {
    await fixNow(page, ny('2026-12-08T10:00'))
    setApiAccount(1)
    await transferIn('ZEXA', 100, '1000.00', '2026-10-01')
    await sto('ZEXA', '2027-01-15', '5', 'CALL', '13.80', '2026-11-25T10:00')
    await api('POST', '/api/stock-splits', {
      symbol: 'ZEXA', effectiveDate: '2026-12-07', ratioOld: 8, ratioNew: 1, note: null,
      optionAdjustments: [{ expirationDate: '2027-01-15', strike: '5', optionType: 'CALL', newSymbol: 'ZEXA1' }],
    })
    await api('PUT', '/api/market-data/overrides/underlyings/ZEXA', { price: '40.00' }, 200)
    await page.goto('/positions')
    const adjusted = page.locator('[data-testid="position-row"][data-contract="ZEXA1 2027-01-15 5 C"]')
    await expect(adjusted.getByTestId('position-unrealized-pnl')).toHaveText('+13.80')
    await expect(id(page, 'unrealized-summary-option-unrealized-pnl')).toHaveText('+13.80')
    const stockOnPositions = await id(page, 'unrealized-summary-stock-unrealized-pnl').textContent()
    const totalOnPositions = await id(page, 'unrealized-summary-total-unrealized-pnl').textContent()
    await navPnl(page)
    await expect(id(page, 'pnl-unrealized-option')).toHaveText('+13.80')
    await expect(id(page, 'pnl-unrealized-stock')).toHaveText(stockOnPositions ?? '')
    await expect(id(page, 'pnl-unrealized-total')).toHaveText(totalOnPositions ?? '')
  })

  test('AC10: account without any record, quotes never pulled: block shown with 0.00 | 0.00 | 0.00, quote time —, no 未计入, combined 0.00 | 0.00 | 0.00', async ({ page }) => {
    await fixNow(page, ny('2026-12-11T10:00'))
    setApiAccount(1)
    await openPnl(page)
    await expect(id(page, 'pnl-total')).toHaveText('0.00')
    await expectUnrealized(page, '0.00', '0.00', '0.00')
    await expect(id(page, 'pnl-unrealized-quote-time')).toHaveText('—')
    await expect(id(page, 'pnl-unrealized-excluded')).toHaveCount(0)
    await expectCombined(page, '0.00', '0.00', '0.00')
    await expect(id(page, 'pnl-unrealized-note')).toHaveText(NOTE)
  })

  test('boundary: backend error on pnl-summary → the page shows the error, no stale unrealized numbers', async ({ page }) => {
    await scenarioU(page)
    await page.route((u) => u.pathname.startsWith('/api/pnl-summary'), (r) =>
      r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL_ERROR', message: '服务器内部错误', status: 500, path: '/api/pnl-summary', timestamp: '2026-12-11T15:01:00Z', details: [] }) }),
    )
    await page.goto('/pnl-summary')
    await expect(id(page, 'pnl-error')).toBeVisible()
    await expect(id(page, 'pnl-unrealized-option')).toHaveCount(0)
  })
})
