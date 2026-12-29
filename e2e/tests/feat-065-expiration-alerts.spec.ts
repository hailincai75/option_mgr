import type { Locator, Page } from '@playwright/test'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant, setBackendNow } from '../support/clock'
import { apiTransfer, expect, test } from '../support/fixtures'

/**
 * FEAT-065 到期 / 指派提醒 (docs/requirements/FEAT-065-expiration-assignment-alerts.md, Q354–Q358; contract
 * docs/api/FEAT-065.md): the card `到期与指派提醒` on the home page and the badge beside the title. Exact JSON, the
 * 90 / 30 minute and 5 % boundaries and the calendar cases are in backend/.../systemtest/Feat065*SystemTest.
 *
 * Scenario D of the requirement, clock always fixed (2026-12-28 Mon 11:05 New York), fictional tickers and accounts:
 * 甲 (1) N1–N6, N8; 乙 (2) N7; ZEXA 48.00 and QRTV 33.00 quoted 12-28 10:45. Backend and browser share the clock.
 */

const NOW = '2026-12-28T11:05'
const EMPTY = '没有符合提醒条件的期权（已过期未处理、7 天内到期、较远到期的价内空头）'
const NOTE =
  '按延迟行情计算，仅供参考。空头期权到期前也可能被提前指派；系统没有除息日数据，不提示除息日前的提前指派。'
const FAILED = '提醒加载失败'
const ALERTS = '/api/expiration-alerts'
const DASH = '—'

const N1 = 'ZEXA 2026-12-31 50 P'
const N2 = 'ZEXA 2026-12-31 48.5 C'
const N3 = 'QRTV 2027-01-04 30 P'
const N4 = 'QRTV 2026-12-31 32 C'
const N5 = 'ZEXA 2027-01-05 47 P'
const N6 = 'IXQZ 2026-12-24 20 P'
const N7 = 'ZEXA 2026-12-28 45 P'
const N8 = 'QRTV 2027-01-15 35 P'
const W1 = 'WOLV 2026-12-31 10 P'
const W2 = 'WOLV 2027-01-15 10 P'

// ------------------------------------------------------------------------------------------------ REST seeding

async function api(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const r = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path} ${JSON.stringify(body)}: ${r.status} ${text}`)
  return text ? (JSON.parse(text) as Record<string, unknown>) : {}
}

/** `STO 1 ZEXA 2026-12-31 50P`, net 100.00, traded 2026-12-21 10:00 unless given. */
async function trade(line: string, tradedAtLocal = '2026-12-21T10:00'): Promise<void> {
  const [action, contracts, symbol, expirationDate, strikeType = ''] = line.split(' ')
  await api('POST', '/api/option-trades', {
    symbol, expirationDate, strike: strikeType.slice(0, -1), optionType: strikeType.endsWith('C') ? 'CALL' : 'PUT', action,
    contracts: Number(contracts), netAmount: '100.00', tradedAtLocal, multiplier: 100, note: null,
  })
}

async function transferIn(shares: number, tradeDate: string): Promise<void> {
  await api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol: 'ZEXA', shares, amount: '4500.00', tradeDate, note: null })
}

async function createAccount(name: string): Promise<number> {
  return Number((await api('POST', '/api/accounts', { name, brokerNote: null })).id)
}

/** Fake Finnhub calendar of 2026–2027 with the 2026-12-24 13:00 early close, plus extra full-day closures. */
async function calendar(...closures: string[]): Promise<void> {
  const day = (atDate: string, eventName: string, tradingHour = '') => ({ eventName, atDate, tradingHour, postMarket: '' })
  const holidays = [
    ['2026-01-01', "New Year's Day"], ['2026-01-19', 'Martin Luther King Jr. Day'], ['2026-02-16', "Washington's Birthday"],
    ['2026-04-03', 'Good Friday'], ['2026-05-25', 'Memorial Day'], ['2026-06-19', 'Juneteenth'], ['2026-07-03', 'Independence Day'],
    ['2026-09-07', 'Labor Day'], ['2026-11-26', 'Thanksgiving Day'], ['2026-12-25', 'Christmas'],
    ['2027-01-01', "New Year's Day"], ['2027-01-18', 'Martin Luther King Jr. Day'], ['2027-02-15', "Washington's Birthday"],
    ['2027-03-26', 'Good Friday'], ['2027-05-31', 'Memorial Day'], ['2027-06-18', 'Juneteenth'], ['2027-07-05', 'Independence Day'],
    ['2027-09-06', 'Labor Day'], ['2027-11-25', 'Thanksgiving Day'], ['2027-12-24', 'Christmas'],
  ].map(([d = '', n = '']) => day(d, n))
  const data = [
    ...holidays, day('2026-11-27', 'Thanksgiving Day', '09:30-13:00'), day('2026-12-24', 'Christmas', '09:30-13:00'),
    ...closures.map((d) => day(d, 'Test Closure')),
  ]
  const s = await api('POST', '/api/test-support/trading-calendar/fetch', {
    httpStatus: 200, body: { data, exchange: 'US', timezone: 'America/New_York' },
  })
  if (s.lastAttemptResult !== 'SUCCESS') throw new Error(`calendar: ${JSON.stringify(s)}`)
}

/** What the fake data source returns from now on; quote time New York `YYYY-MM-DDTHH:mm`. */
async function source(prices: Record<string, number>, quotedAt = '2026-12-28T10:45'): Promise<void> {
  const cboe = Object.fromEntries(
    Object.entries(prices).map(([symbol, current_price]) => [
      symbol,
      { httpStatus: 200, body: { timestamp: `${quotedAt.replace('T', ' ')}:00`, data: { symbol, current_price, bid: null, ask: null, prev_day_close: 40, options: [] } } },
    ]),
  )
  await api('PUT', '/api/test-support/market-data/sources', { finnhubKeyPresent: true, cboe, finnhub: {} })
}

/** `source` + 立即刷新 through the API at the backend's current time. */
async function pull(prices: Record<string, number>, quotedAt?: string): Promise<void> {
  await source(prices, quotedAt)
  const r = await api('POST', '/api/market-data/refresh')
  if (r.performed !== true) throw new Error(`refresh not performed: ${JSON.stringify(r)}`)
}

const D_PRICES = { ZEXA: 48, QRTV: 33 }

/** Scenario D; `extra` trades go to 甲 before the pull. API account left at 甲. */
async function scenarioD(...extra: string[]): Promise<void> {
  await setBackendNow(nyInstant(NOW))
  await calendar()
  setApiAccount(1)
  await api('PUT', '/api/accounts/1', { name: '甲', brokerNote: null })
  await apiTransfer('DEPOSIT', '30000.00', '2026-12-01T10:00')
  await transferIn(100, '2026-12-01')
  for (const line of [
    'STO 1 ZEXA 2026-12-31 50P', 'STO 1 ZEXA 2026-12-31 48.5C', 'STO 2 QRTV 2027-01-04 30P', 'BTO 1 QRTV 2026-12-31 32C',
    'STO 1 ZEXA 2027-01-05 47P', 'STO 1 IXQZ 2026-12-24 20P', 'STO 1 QRTV 2027-01-15 35P', ...extra,
  ]) await trade(line)
  expect(await createAccount('乙')).toBe(2)
  setApiAccount(2)
  await apiTransfer('DEPOSIT', '10000.00', '2026-12-01T10:00')
  await trade('STO 1 ZEXA 2026-12-28 45P')
  setApiAccount(1)
  await pull(D_PRICES)
}

// ------------------------------------------------------------------------------------------------ page helpers

const id = (page: Page, testId: string): Locator => page.getByTestId(testId)
const badge = (page: Page): Locator => id(page, 'nav-alerts-badge')
const alertRow = (page: Page, contract: string): Locator =>
  page.locator(`[data-testid="expiration-alert-row"][data-contract="${contract}"]`)
const rowsOf = (page: Page, group: 'attention' | 'upcoming'): Locator =>
  id(page, `expiration-alerts-${group}`).getByTestId('expiration-alert-row')

/** Backend and browser at the New York time, then the home page. */
async function home(page: Page, now = NOW): Promise<void> {
  await fixNow(page, nyInstant(now))
  await page.goto('/')
  await expect(id(page, 'expiration-alerts-title')).toHaveText('到期与指派提醒')
}

async function expectBadge(page: Page, text: string | null): Promise<void> {
  if (text === null) await expect(badge(page)).toHaveCount(0)
  else await expect(badge(page)).toHaveText(text)
}

/** Both groups with their titles, and the badge (= 需关注 count, absent for 0). */
async function expectBoard(page: Page, attention: string[], upcoming: string[], unjudged: string | null = null): Promise<void> {
  await expect(id(page, 'expiration-alerts-attention-title')).toHaveText(`需关注（${attention.length}）`)
  await expect(id(page, 'expiration-alerts-upcoming-title')).toHaveText(`7 天内到期（${upcoming.length}）`)
  await expect(rowsOf(page, 'attention').getByTestId('expiration-alert-contract')).toHaveText(attention)
  await expect(rowsOf(page, 'upcoming').getByTestId('expiration-alert-contract')).toHaveText(upcoming)
  await expectBadge(page, attention.length === 0 ? null : String(attention.length))
  if (unjudged === null) await expect(id(page, 'expiration-alerts-unjudged')).toHaveCount(0)
  else await expect(id(page, 'expiration-alerts-unjudged')).toHaveText(unjudged)
}

interface Shown {
  position: string
  status: string
  moneyness: string
  quote: string
  settlement: string
  note: string
  tags: string[]
}

/** The visible texts of one alert row; — where the row shows nothing. */
async function shown(page: Page, contract: string): Promise<Shown> {
  await expect(alertRow(page, contract)).toHaveCount(1)
  return alertRow(page, contract).evaluate((tr, dash) => {
    const t = (name: string) => tr.querySelector(`[data-testid="expiration-alert-${name}"]`)?.textContent?.trim() ?? dash
    return {
      position: `${t('direction')} ${t('contracts')}`,
      status: t('status'),
      moneyness: t('moneyness'),
      quote: t('quote'),
      settlement: t('settlement'),
      note: t('settlement-note'),
      tags: Array.from(tr.querySelectorAll('[data-testid="expiration-alert-tag"]')).map((x) => x.textContent?.trim() ?? ''),
    }
  }, DASH)
}

async function switchTo(page: Page, account: number | 'all', name?: string): Promise<void> {
  await id(page, 'account-switcher').click()
  // Let the dropdown's opening animation end first: click() during it scrolls the page itself (navigation out of view).
  const option = id(page, `account-option-${account}`)
  await expect(option).toBeInViewport({ ratio: 1 })
  await option.evaluate(async (el) => {
    const dropdown = el.closest('.ant-select-dropdown, .ant-dropdown') ?? el
    await Promise.allSettled(dropdown.getAnimations({ subtree: true }).map((x) => x.finished))
  })
  await option.click()
  if (name !== undefined) await expect(id(page, 'account-current')).toHaveText(name)
  else await expect(id(page, 'account-switcher')).toHaveAttribute('data-all-accounts', 'true')
}

async function markNoReload(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __noReload: boolean }).__noReload = true
  })
}

async function expectNoReload(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
}

/** 立即刷新 on the positions page (reached by the navigation), then back to the home page by the title. */
async function refreshOnPage(page: Page): Promise<void> {
  await id(page, 'nav-positions').click()
  const done = page.waitForResponse((r) => r.url().includes('/api/market-data/refresh') && r.request().method() === 'POST')
  await id(page, 'market-data-refresh').click()
  expect(((await (await done).json()) as { performed: boolean }).performed).toBe(true)
}

const isAlerts = (u: URL): boolean => u.pathname === ALERTS

async function failAlerts(page: Page): Promise<void> {
  await page.route(isAlerts, (r) =>
    r.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: ALERTS, timestamp: '2026-12-28T16:05:00Z', details: [],
      }),
    }),
  )
}

async function expectFailed(page: Page): Promise<void> {
  await expect(id(page, 'expiration-alerts-failed')).toContainText(FAILED)
  await expect(id(page, 'expiration-alerts-retry')).toBeVisible()
  await expect(badge(page)).toHaveText('!')
  await expect(id(page, 'expiration-alert-row')).toHaveCount(0)
  await expect(id(page, 'expiration-alerts-empty')).toHaveCount(0)
  await expect(page.getByText(EMPTY)).toHaveCount(0)
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-065 到期 / 指派提醒', () => {
  test('AC1 + AC2: card above the other cards, 需关注 4 / 7 天内到期 2 with every text; old counts 4 / 1; badge 4', async ({ page }) => {
    await scenarioD()
    await home(page)
    await expectBoard(page, [N6, N2, N1, N8], [N4, N3])
    await expect(id(page, 'dashboard-expiring-count')).toHaveText('4')
    await expect(id(page, 'dashboard-expired-count')).toHaveText('1')
    await expect(id(page, 'expiration-alerts-note')).toHaveText(NOTE)

    expect(await shown(page, N6)).toEqual({
      position: '空头 1 张', status: '已过期 4 天，待处理', moneyness: DASH, quote: DASH, settlement: DASH, note: DASH, tags: [],
    })
    expect(await shown(page, N2)).toEqual({
      position: '空头 1 张', status: '3 天后到期（3 个交易日）', moneyness: '价外 0.50（1.03%）', quote: 'ZEXA 48.00（12-28 10:45）',
      settlement: '若被指派：交出 100 股', note: DASH, tags: ['接近行权价', '已覆盖 100 股'],
    })
    expect(await shown(page, N1)).toEqual({
      position: '空头 1 张', status: '3 天后到期（3 个交易日）', moneyness: '价内 2.00（4.00%）', quote: 'ZEXA 48.00（12-28 10:45）',
      settlement: '若被指派：付 5,000.00，买入 100 股', note: DASH, tags: [],
    })
    expect(await shown(page, N8)).toEqual({
      position: '空头 1 张', status: '18 天后到期（13 个交易日）', moneyness: '价内 2.00（5.71%）', quote: 'QRTV 33.00（12-28 10:45）',
      settlement: '若被指派：付 3,500.00，买入 100 股', note: DASH, tags: [],
    })
    expect(await shown(page, N4)).toEqual({
      position: '多头 1 张', status: '3 天后到期（3 个交易日）', moneyness: '价内 1.00（3.13%）', quote: 'QRTV 33.00（12-28 10:45）',
      settlement: '若行权：付 3,200.00，买入 100 股', note: '到期时价内通常会被自动行权', tags: [],
    })
    expect(await shown(page, N3)).toEqual({
      position: '空头 2 张', status: '7 天后到期（4 个交易日）', moneyness: '价外 3.00（10.00%）', quote: 'QRTV 33.00（12-28 10:45）',
      settlement: '若被指派：付 6,000.00，买入 200 股', note: DASH, tags: [],
    })

    // above the existing cards; no write or close button (Q357); facts only (rule 11)
    const card = id(page, 'expiration-alerts')
    const top = async (l: Locator): Promise<number> => (await l.boundingBox())!.y
    expect(await top(card)).toBeLessThan(await top(id(page, 'cash-summary')))
    expect(await top(id(page, 'expiration-alerts-attention'))).toBeLessThan(await top(id(page, 'expiration-alerts-upcoming')))
    await expect(card.getByRole('button')).toHaveCount(0)
    await expect(card.getByRole('columnheader', { name: '账户' })).toHaveCount(0)
    for (const word of ['安全', '无风险', '建议', '应该']) await expect(card).not.toContainText(word)
  })

  test('badge: beside the title on every page, click goes home; absent for 0 while 7 天内到期 has rows', async ({ page }) => {
    await scenarioD()
    await fixNow(page, nyInstant(NOW))
    for (const path of ['/trades', '/positions', '/stocks', '/strategies', '/closed', '/pnl-summary', '/statistics', '/performance', '/trades/new', '/cash', '/audit', '/accounts']) {
      await page.goto(path)
      await expect(badge(page), path).toHaveText('4')
    }
    const title = (await id(page, 'nav-home').boundingBox())!
    const b = (await badge(page).boundingBox())!
    expect(b.x).toBeGreaterThanOrEqual(title.x + title.width)
    expect(b.x - (title.x + title.width)).toBeLessThan(20)
    expect(Math.abs(b.y + b.height / 2 - (title.y + title.height / 2))).toBeLessThan(12)
    await badge(page).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(id(page, 'expiration-alerts')).toBeVisible()

    // only N4 (long) left as a near row in a third account
    const c = await createAccount('丁')
    setApiAccount(c)
    await apiTransfer('DEPOSIT', '1000.00', '2026-12-01T10:00')
    await trade('BTO 1 QRTV 2026-12-31 32C')
    await page.reload()
    await switchTo(page, c, '丁')
    await expectBoard(page, [], [N4])
  })

  test('1280px: all navigation items stay fully visible with a badge (long account name, two digits, !, 全部账户)', async ({ page }) => {
    const strikes = Array.from({ length: 12 }, (_, i) => `STO 1 ZEXA 2026-12-30 ${51 + i * 0.5}P`)
    await setBackendNow(nyInstant(NOW))
    await calendar()
    const long = 'Sample Long Account Name 001' // 28 characters, as in BUG-010
    await api('PUT', '/api/accounts/1', { name: long, brokerNote: null })
    await createAccount('乙')
    await apiTransfer('DEPOSIT', '90000.00', '2026-12-01T10:00')
    for (const s of strikes) await trade(s)
    await pull(D_PRICES)
    await page.setViewportSize({ width: 1280, height: 720 })
    await fixNow(page, nyInstant(NOW))
    const navs = ['trades', 'positions', 'stocks', 'strategies', 'closed', 'pnl-analysis', 'open-trade', 'cash', 'audit']
    const expectAllVisible = async (text: string, items = navs): Promise<void> => {
      await expect(badge(page)).toHaveText(text)
      await expect(badge(page)).toBeInViewport({ ratio: 1 })
      for (const n of items) await expect(id(page, `nav-${n}`), `${n} with badge ${text}`).toBeInViewport({ ratio: 1 })
      await id(page, 'nav-audit').click({ timeout: 5_000 })
      await expect(page).toHaveURL(/\/audit$/)
    }
    await page.goto('/')
    await expect(id(page, 'account-current')).toHaveText(long)
    await expectAllVisible('12')
    await page.goto('/')
    await switchTo(page, 'all')
    await expectAllVisible('12', navs.filter((n) => n !== 'open-trade'))
    await page.goto('/')
    await switchTo(page, 1, long)
    await failAlerts(page)
    await page.goto('/')
    await expectAllVisible('!')
  })

  test('AC3 + AC4: 立即刷新 moves rows without a reload — QRTV 31.50 / 31.51 / 35.00, ZEXA 48.50 / 46.99', async ({ page }) => {
    await scenarioD()
    await home(page)
    await expectBoard(page, [N6, N2, N1, N8], [N4, N3])
    await markNoReload(page)
    const step = async (now: string, prices: Record<string, number>): Promise<void> => {
      await source(prices)
      await fixNow(page, nyInstant(now))
      await refreshOnPage(page)
      await id(page, 'nav-home').click()
    }
    await step('2026-12-28T11:07', { ZEXA: 48, QRTV: 31.5 })
    await expectBoard(page, [N6, N2, N1, N3, N8], [N4])
    expect((await shown(page, N3)).moneyness).toBe('价外 1.50（5.00%）')
    expect((await shown(page, N3)).tags).toEqual(['接近行权价'])
    await step('2026-12-28T11:09', { ZEXA: 48.5, QRTV: 31.51 })
    await expectBoard(page, [N6, N2, N1, N8], [N4, N3])
    expect((await shown(page, N3)).moneyness).toBe('价外 1.51（5.03%）')
    expect((await shown(page, N2)).moneyness).toBe('平值')
    await step('2026-12-28T11:11', { ZEXA: 48, QRTV: 35 })
    await expectBoard(page, [N6, N2, N1], [N4, N3])
    await step('2026-12-28T11:13', { ZEXA: 46.99, QRTV: 33 })
    await expectBoard(page, [N6, N2, N1, N5, N8], [N4, N3])
    expect((await shown(page, N5)).moneyness).toBe('价内 0.01（0.02%）')
    await expectNoReload(page)
  })

  test('AC5: page left open updates by itself within 5 minutes — 14:00 报价已过期 and the 未判断 line, 12-29 08:00, after a refresh', async ({ page }) => {
    await scenarioD()
    await home(page)
    await expectBoard(page, [N6, N2, N1, N8], [N4, N3])
    await markNoReload(page)
    const poll = async (now: string): Promise<void> => {
      await setBackendNow(nyInstant(now))
      const response = page.waitForResponse((r) => isAlerts(new URL(r.url())))
      await page.clock.fastForward(5 * 60_000)
      await response
    }
    await poll('2026-12-28T14:00')
    await expectBoard(page, [N6, N2, N1, N3, N8], [N4], '另有 1 个较远到期的空头未判断价内 / 价外：报价已过期 1 个')
    for (const c of [N1, N2, N3, N4, N8]) {
      const r = await shown(page, c)
      expect(r.tags, c).toContain('报价已过期')
      expect(r.quote, c).toContain('（12-28 10:45）')
    }
    await poll('2026-12-29T08:00')
    await expectBoard(page, [N6, N2, N1, N3, N5, N8], [N4])
    await setBackendNow(nyInstant('2026-12-29T08:05'))
    await pull(D_PRICES, '2026-12-28T16:00')
    await poll('2026-12-29T08:06')
    await expectBoard(page, [N6, N2, N1, N5, N8], [N4, N3])
    expect((await shown(page, N5)).moneyness).toBe('价外 1.00（2.13%）')
    await expect(id(page, 'expiration-alerts')).not.toContainText('报价已过期')
    await expectNoReload(page)
  })

  test('AC6: WOLV without a quote; manual price 9.00 on the positions page → both rows 价内, 未判断 line gone', async ({ page }) => {
    await scenarioD('STO 1 WOLV 2026-12-31 10P', 'STO 1 WOLV 2027-01-15 10P')
    await home(page)
    await expectBoard(page, [N6, W1, N2, N1, N8], [N4, N3], '另有 1 个较远到期的空头未判断价内 / 价外：没有报价 1 个')
    const w = await shown(page, W1)
    expect(w.moneyness).toBe('没有标的报价，无法判断价内 / 价外')
    expect(w.quote).toBe(DASH)
    await markNoReload(page)
    await id(page, 'nav-positions').click()
    await page.locator(`[data-testid="position-row"][data-contract="${W1}"]`).getByTestId('position-underlying-price-set').click()
    await id(page, 'manual-quote-price').fill('9.00')
    await id(page, 'manual-quote-submit').click()
    await expectBadge(page, '6')
    await id(page, 'nav-home').click()
    await expectBoard(page, [N6, W1, N2, N1, N8, W2], [N4, N3])
    for (const c of [W1, W2]) {
      const r = await shown(page, c)
      expect(r.moneyness).toBe('价内 1.00（10.00%）')
      expect(r.quote).toBe('WOLV 9.00（手动，12-28 11:05）')
    }
    await expectNoReload(page)
  })

  test('AC6: load failure → 提醒加载失败 + 重试 and badge ! on every page, never the empty text; a failed poll hides the old rows', async ({ page }) => {
    await scenarioD()
    await failAlerts(page)
    await home(page)
    await expectFailed(page)
    await expect(id(page, 'dashboard-expiring-count')).toHaveText('4') // the other cards are unaffected
    await expect(badge(page)).toHaveAttribute('title', FAILED)
    await id(page, 'nav-cash').click()
    await expect(badge(page)).toHaveText('!')
    await badge(page).click()
    await expectFailed(page)

    await page.unroute(isAlerts)
    await id(page, 'expiration-alerts-retry').click()
    await expectBoard(page, [N6, N2, N1, N8], [N4, N3])

    await failAlerts(page)
    await page.clock.fastForward(5 * 60_000)
    await expectFailed(page)
  })

  test('AC7: 乙 N7 on the expiration day — 今天到期 / 到期待确认 / 今天到期，待处理 / 已过期 1 天，待处理', async ({ page }) => {
    await scenarioD()
    await home(page)
    await switchTo(page, 2, '乙')
    await expectBoard(page, [N7], [])
    const r = await shown(page, N7)
    expect([r.status, r.moneyness, r.settlement]).toEqual(['今天到期', '价外 3.00（6.67%）', '若被指派：付 4,500.00，买入 100 股'])
    for (const [now, status] of [
      ['2026-12-28T16:30', '到期待确认'],
      ['2026-12-28T17:30', '今天到期，待处理'],
      ['2026-12-29T09:00', '已过期 1 天，待处理'],
    ] as const) {
      await home(page, now)
      await expectBoard(page, [N7], [])
      expect((await shown(page, N7)).status, now).toBe(status)
    }
  })

  test('AC7: early close day 12-24 — 今天 13:00 提前收盘; 15:00 with a 13:00 quote is not 报价已过期', async ({ page }) => {
    await setBackendNow(nyInstant('2026-12-24T10:05'))
    await calendar()
    await apiTransfer('DEPOSIT', '30000.00', '2026-12-01T10:00')
    await trade('STO 1 IXQZ 2026-12-24 20P')
    await pull({ IXQZ: 22 }, '2026-12-24T09:50')
    await home(page, '2026-12-24T10:05')
    await expectBoard(page, [N6], [])
    const r = await shown(page, N6)
    expect([r.status, r.moneyness, r.tags]).toEqual(['今天到期', '价外 2.00（10.00%）', ['今天 13:00 提前收盘']])
    await setBackendNow(nyInstant('2026-12-24T15:00'))
    await pull({ IXQZ: 22 }, '2026-12-24T13:00')
    await home(page, '2026-12-24T15:00')
    expect((await shown(page, N6)).tags).toEqual(['今天 13:00 提前收盘'])
  })

  test('AC8: adjusted contracts ZEXA1 — 按交割物, 交割现金未定, 未判断 count; with 5.00 cash per contract', async ({ page }) => {
    await setBackendNow(nyInstant(NOW))
    await calendar()
    await api('PUT', '/api/accounts/1', { name: '丙', brokerNote: null })
    await apiTransfer('DEPOSIT', '5000.00', '2026-10-01T10:00')
    await transferIn(200, '2026-10-01')
    const contracts = [['2026-12-31', 'CALL'], ['2027-01-15', 'CALL'], ['2027-01-15', 'PUT']] as const
    for (const [exp, type] of contracts) await trade(`STO 1 ZEXA ${exp} 5${type[0]}`, '2026-11-25T10:00')
    await api('POST', '/api/stock-splits', {
      symbol: 'ZEXA', effectiveDate: '2026-12-07', ratioOld: 8, ratioNew: 1, note: null,
      optionAdjustments: contracts.map(([expirationDate, optionType]) => ({ expirationDate, strike: '5', optionType, newSymbol: 'ZEXA1' })),
    })
    await pull({ ZEXA: 39 })
    const [X1, X2, X3] = ['ZEXA1 2026-12-31 5 C', 'ZEXA1 2027-01-15 5 C', 'ZEXA1 2027-01-15 5 P'] as const
    await home(page)
    await expectBoard(page, [X1], [], '另有 2 个较远到期的空头未判断价内 / 价外：交割现金未定 2 个')
    const x1 = await shown(page, X1)
    expect(x1.moneyness).toBe('每张价外 32.00（6.40%）')
    expect(x1.settlement).toBe('若被指派：交出 12 股')
    expect(x1.tags).toEqual(['按交割物', '交割现金未定', '已覆盖 12 股'])

    await setBackendNow(nyInstant('2026-12-28T11:07'))
    await pull({ ZEXA: 42 })
    await home(page, '2026-12-28T11:07')
    await expectBoard(page, [X1, X2], [], '另有 1 个较远到期的空头未判断价内 / 价外：交割现金未定 1 个')
    expect((await shown(page, X2)).moneyness).toBe('每张价内 4.00（0.80%）')

    await setBackendNow(nyInstant('2026-12-28T11:09'))
    await pull({ ZEXA: 39 })
    for (const [expirationDate, optionType] of contracts) {
      await api('PUT', '/api/adjusted-contracts/deliverable-cash', { symbol: 'ZEXA1', expirationDate, strike: '5', optionType, deliverableCashPerContract: '5.00' })
    }
    await home(page, '2026-12-28T11:09')
    await expectBoard(page, [X3], [X1])
    expect((await shown(page, X1)).moneyness).toBe('每张价外 27.00（5.40%）')
    expect((await shown(page, X3)).moneyness).toBe('每张价内 27.00（5.40%）')
  })

  test('AC9: a click on a row opens the filtered positions page; 作废 removes N6, deleting the record brings it back', async ({ page }) => {
    await scenarioD()
    const go = async (contract: string, url: RegExp, filter: string): Promise<void> => {
      await page.goto('/')
      await alertRow(page, contract).getByTestId('expiration-alert-status').click()
      await expect(page).toHaveURL(url)
      await expect(id(page, 'positions-expiry-filter')).toHaveAttribute('data-value', filter)
      await expect(page.locator(`[data-testid="position-row"][data-contract="${contract}"]`)).toBeVisible()
    }
    await home(page)
    await go(N8, /\/positions$/, 'all')
    await go(N1, /\/positions\?expiry=7$/, '7')
    await go(N6, /\/positions\?expiry=expired$/, 'expired')
    await page.goBack()
    await expect(page).toHaveURL(/\/$/) // one history entry per click
    await alertRow(page, N6).getByTestId('expiration-alert-contract').click()
    await expect(page).toHaveURL(/\/positions\?expiry=expired$/)

    await markNoReload(page)
    await page.locator(`[data-testid="position-row"][data-contract="${N6}"]`).getByTestId('position-expire').click()
    const modal = id(page, 'expire-modal').getByRole('dialog')
    await modal.getByTestId('expire-submit').click()
    await expect(modal.getByTestId('expire-result')).toBeVisible()
    await modal.getByTestId('expire-done').click()
    await expectBadge(page, '3')
    await id(page, 'nav-home').click()
    await expectBoard(page, [N2, N1, N8], [N4, N3])

    await id(page, 'nav-trades').click()
    const row = page.getByTestId('trade-row').filter({ hasText: '到期作废' })
    await row.getByTestId('trade-delete').click()
    await id(page, 'trade-delete-confirm').click()
    await expect(row).toHaveCount(0)
    await expectBadge(page, '4')
    await id(page, 'nav-home').click()
    await expectBoard(page, [N6, N2, N1, N8], [N4, N3])
    await expectNoReload(page)
  })

  test('AC9: today\'s expiration opens ?expiry=today', async ({ page }) => {
    await scenarioD()
    await home(page)
    await switchTo(page, 2, '乙')
    await alertRow(page, N7).getByTestId('expiration-alert-status').click()
    await expect(page).toHaveURL(/\/positions\?expiry=today$/)
    await expect(page.locator(`[data-testid="position-row"][data-contract="${N7}"]`)).toBeVisible()
  })

  test('AC10: 全部账户 lists both accounts with an 账户 column, badge 5, no buttons; an account without positions shows the empty text and no badge', async ({ page }) => {
    await scenarioD()
    const empty = await createAccount('空账户')
    await home(page)
    await switchTo(page, 'all')
    await expectBoard(page, [N6, N7, N2, N1, N8], [N4, N3])
    await expect(id(page, 'expiration-alert-account')).toHaveText(['甲', '乙', '甲', '甲', '甲', '甲', '甲'])
    await expect(id(page, 'expiration-alerts').getByRole('columnheader', { name: '账户' }).first()).toBeVisible()
    await expect(id(page, 'expiration-alerts').getByRole('button')).toHaveCount(0)

    await switchTo(page, empty, '空账户')
    await expect(id(page, 'expiration-alerts-empty')).toHaveText(EMPTY)
    await expectBadge(page, null)
    await expect(id(page, 'expiration-alerts-unjudged')).toHaveCount(0)
    await expect(id(page, 'expiration-alerts-note')).toHaveText(NOTE)
  })

  test('empty text together with the 未判断 line', async ({ page }) => {
    await setBackendNow(nyInstant(NOW))
    await calendar()
    await apiTransfer('DEPOSIT', '30000.00', '2026-12-01T10:00')
    await trade('STO 1 WOLV 2027-01-15 10P')
    await home(page)
    await expect(id(page, 'expiration-alerts-empty')).toHaveText(EMPTY)
    await expect(id(page, 'expiration-alerts-unjudged')).toHaveText('另有 1 个较远到期的空头未判断价内 / 价外：没有报价 1 个')
    await expectBadge(page, null)
  })

  test('expiration on an ad-hoc closure: 临时休市 tag; the closure alert stays above the card', async ({ page }) => {
    await scenarioD()
    await calendar('2026-12-31')
    await home(page)
    await expectBoard(page, [N6, N2, N1, N8], [N4, N3])
    const r = await shown(page, N1)
    expect(r.status).toBe('3 天后到期（2 个交易日）')
    expect(r.tags).toEqual(['临时休市'])
    expect((await shown(page, N2)).tags).toEqual(['临时休市', '接近行权价', '已覆盖 100 股'])
    const closure = (await id(page, 'adhoc-closure-alerts').boundingBox())!
    expect(closure.y + closure.height).toBeLessThanOrEqual((await id(page, 'expiration-alerts').boundingBox())!.y)
  })
})
