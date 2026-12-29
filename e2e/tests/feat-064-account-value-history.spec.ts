import type { Locator, Page } from '@playwright/test'
import { BACKEND_URL, setApiAccount } from '../support/backend'
import { fixNow, nyInstant, setBackendNow } from '../support/clock'
import { apiTransfer, CashPage, expect, MINUS, test } from '../support/fixtures'

/**
 * FEAT-064 账户总值历史曲线 (docs/requirements/FEAT-064-account-value-history.md, Q343–Q349; contract docs/api/FEAT-064.md).
 * Exact JSON, the catch-up window, carried prices, splits, expirations and AC 9 (upgrade) are in
 * backend/.../systemtest/Feat064*SystemTest; here what the user sees on the page "账户表现".
 *
 * Scenario V (fictional ticker ZEXA; December = EST): 测试甲 (account 1) 12-14 deposit 20,000.00, 转入 100 ZEXA 4,800.00,
 * STO 1 ZEXA 2027-01-15 55C 149.35; 12-16 deposit 5,000.00. 测试乙 (account 2) 12-14 deposit 3,000.00. Closes 12-14
 * 50.00 / 1.50, 12-15 51.00 / 1.80, 12-16 49.00 / 1.00.
 *
 * The charts are canvas: numbers are read from the hover tooltip and the "每日数据" table. Line breaks and hollow
 * markers cannot be asserted from the DOM; tests of AC 4 / 5 / 8 attach a screenshot of the chart for the QA review.
 */

const JIA = '测试甲'
const YI = '测试乙'
const DASH = '—'
const EMPTY = '还没有收盘记录。应用在交易日 16:20 后运行时会自动记录'
const ONE_POINT = '至少两个交易日才能看走势'
const NOTE =
  '按每个交易日收盘报价计算，仅供参考。入金、出金和股票转入不算盈利；账户费用计入亏损；利息、股息未计入盈利。补录或修改过去的记录后，历史数字会随之变化。'
const NO_RECORD = '当天没有收盘记录'
const L_55C = 'ZEXA 2027-01-15 55C'

type Row = [date: string, status: string, total: string, cash: string, stock: string, option: string, net: string, pnl: string]
const D14: Row = ['2026-12-14', '正常', '24,999.35', '20,149.35', '5,000.00', `${MINUS}150.00`, '24,800.00', '+199.35']
const D15: Row = ['2026-12-15', '正常', '25,069.35', '20,149.35', '5,100.00', `${MINUS}180.00`, '24,800.00', '+269.35']
const D16: Row = ['2026-12-16', '正常', '29,949.35', '25,149.35', '4,900.00', `${MINUS}100.00`, '29,800.00', '+149.35']
const D17: Row = ['2026-12-17', '正常', '30,029.35', '25,149.35', '5,000.00', `${MINUS}120.00`, '29,800.00', '+229.35']

// ------------------------------------------------------------------------------------------------ REST seeding

async function api(method: string, path: string, body?: unknown, expected: number[] = [200, 201, 204]): Promise<Record<string, unknown>> {
  const r = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  if (!expected.includes(r.status)) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? (JSON.parse(text) as Record<string, unknown>) : {}
}

/** Fake CBOE: ZEXA `price`, 55C quoted `mark` ± 0.05 (null = not in the chain), quote time `day` 16:15 New York. */
async function quotes(day: string, price: number, mark: number | null): Promise<void> {
  const options = mark === null ? [] : [{ option: 'ZEXA270115C00055000', bid: +(mark - 0.05).toFixed(2), ask: +(mark + 0.05).toFixed(2) }]
  await api('PUT', '/api/test-support/market-data/sources', {
    finnhubKeyPresent: true,
    cboe: {
      ZEXA: {
        httpStatus: 200,
        body: { timestamp: `${day} 16:15:00`, data: { symbol: 'ZEXA', current_price: price, bid: null, ask: null, prev_day_close: 50, options } },
      },
    },
    finnhub: {},
  })
}

/** The 16:20 record of `day`. */
async function close(day: string, price: number, mark: number | null): Promise<void> {
  await quotes(day, price, mark)
  await setBackendNow(nyInstant(`${day}T16:20`))
  const t = await api('POST', '/api/test-support/market-data/tick')
  if (t.ran !== true || t.trigger !== 'CLOSE') throw new Error(`close ${day} did not run: ${JSON.stringify(t)}`)
}

/** Scenario V up to the 12-14 close. */
async function day1(): Promise<void> {
  await setBackendNow(nyInstant('2026-12-14T10:05'))
  setApiAccount(null)
  await api('PUT', '/api/accounts/1', { name: JIA, brokerNote: null })
  await api('POST', '/api/accounts', { name: YI, brokerNote: null })
  setApiAccount(2)
  await apiTransfer('DEPOSIT', '3000.00', '2026-12-14T09:40')
  setApiAccount(1)
  await apiTransfer('DEPOSIT', '20000.00', '2026-12-14T09:35')
  await api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol: 'ZEXA', shares: 100, amount: '4800.00', tradeDate: '2026-12-14', note: null })
  await api('POST', '/api/option-trades', {
    symbol: 'ZEXA', expirationDate: '2027-01-15', strike: '55', optionType: 'CALL', action: 'STO', contracts: 1, netAmount: '149.35',
    tradedAtLocal: '2026-12-14T10:00', multiplier: 100, note: null,
  })
  await close('2026-12-14', 50, 1.5)
}

async function scenarioV(): Promise<void> {
  await day1()
  await close('2026-12-15', 51, 1.8)
  await setBackendNow(nyInstant('2026-12-16T11:05'))
  await apiTransfer('DEPOSIT', '5000.00', '2026-12-16T11:00')
  await close('2026-12-16', 49, 1)
}

// ------------------------------------------------------------------------------------------------ page helpers

const id = (page: Page, testId: string): Locator => page.getByTestId(testId)

/** Backend and browser at the New York time, then the page. */
async function open(page: Page, now: string, search = ''): Promise<void> {
  await fixNow(page, nyInstant(now))
  await page.goto(`/performance${search}`)
  await expect(id(page, 'performance-page')).toBeVisible()
}

async function expectCards(page: Page, date: string, total: string, net: string, pnl: string, rangePnl: string): Promise<void> {
  await expect(id(page, 'perf-total-value')).toHaveText(total)
  await expect(id(page, 'perf-total-value-note')).toContainText(date)
  await expect(id(page, 'perf-net-invested')).toHaveText(net)
  await expect(id(page, 'perf-cumulative-pnl')).toHaveText(pnl)
  await expect(id(page, 'perf-range-pnl')).toHaveText(rangePnl)
}

/** The "每日数据" table (opened if collapsed), newest first, as text cells. */
async function expectDays(page: Page, rows: Row[]): Promise<void> {
  const table = id(page, 'perf-days-table')
  if (!(await table.isVisible())) await id(page, 'perf-days-toggle').click()
  await expect(table).toBeVisible()
  await expect
    .poll(async () => {
      const cells = await table.locator('[data-testid^="perf-day-row-"]').evaluateAll((trs) =>
        trs.map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent?.trim() ?? '')),
      )
      return cells
    })
    .toEqual([...rows].reverse())
}

type ApiPoint = { date: string; status: 'OK' | 'ESTIMATED' | 'GAP'; cash: string; netInvested: string } & Record<
  'totalValue' | 'stockMarketValue' | 'optionMarketValue' | 'cumulativePnl', string | null
>

/** "每日数据" (an addition of the frontend) shows exactly the figures of the API for `accountId`. */
async function expectDaysEqualApi(page: Page, accountId: string): Promise<void> {
  const r = await fetch(`${BACKEND_URL}/api/account-value-history`, { headers: { 'X-Account-Id': accountId } })
  const { points } = (await r.json()) as { points: ApiPoint[] }
  const money = (v: string | null, signed = false): string => {
    if (v === null) return DASH
    const [int = '', dec = ''] = v.replace('-', '').split('.')
    const sign = v.startsWith('-') ? MINUS : signed && Number(v) > 0 ? '+' : ''
    return `${sign}${int.replace(/\B(?=(\d{3})+$)/g, ',')}.${dec}`
  }
  const status = { OK: '正常', ESTIMATED: '估算', GAP: '缺口' }
  await expectDays(
    page,
    points.map((p): Row => [
      p.date, status[p.status], money(p.totalValue), money(p.cash), money(p.stockMarketValue), money(p.optionMarketValue),
      money(p.netInvested), money(p.cumulativePnl, true),
    ]),
  )
}

/** Moves the mouse over the chart until the tooltip shows `date`; returns the tooltip. */
async function hoverDay(page: Page, card: string, date: string): Promise<Locator> {
  const canvas = id(page, card).locator('canvas').first()
  await expect(canvas).toBeVisible()
  await canvas.scrollIntoViewIfNeeded()
  const box = await canvas.boundingBox()
  if (!box) throw new Error(`no canvas in ${card}`)
  const tip = id(page, card).getByTestId('perf-tooltip')
  await expect(async () => {
    for (let x = 90; x < box.width - 20; x += 20) {
      await page.mouse.move(box.x + x, box.y + box.height / 2)
      await page.waitForTimeout(60)
      if ((await tip.count()) > 0 && ((await tip.textContent()) ?? '').includes(date)) return
    }
    throw new Error(`tooltip of ${date} not found`)
  }).toPass({ timeout: 30_000 })
  await expect(tip).toBeVisible()
  return tip
}

async function attachChart(page: Page, name: string): Promise<void> {
  await expect(id(page, 'perf-value-chart').locator('canvas').first()).toBeVisible()
  await page.waitForTimeout(1_000) // drawing animation
  await test.info().attach(name, { body: await id(page, 'performance-page').screenshot(), contentType: 'image/png' })
}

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

async function switchToAll(page: Page): Promise<void> {
  await id(page, 'account-switcher').click()
  await id(page, 'account-option-all').click()
  await expect(id(page, 'account-switcher')).toHaveAttribute('data-all-accounts', 'true')
}

async function switchTo(page: Page, accountId: number, name: string): Promise<void> {
  await id(page, 'account-switcher').click()
  await id(page, `account-option-${accountId}`).click()
  await expect(id(page, 'account-current')).toHaveText(name)
}

// ------------------------------------------------------------------------------------------------ tests

test.describe('FEAT-064 账户总值历史曲线', () => {
  test('AC1 + AC2: nav "盈亏分析" (FEAT-069: one entry for the three former pages); default range 全部; cards, three days, hover of 12-16; +149.35 = P&L page total; deposit is not profit', async ({ page }) => {
    await scenarioV()
    await fixNow(page, nyInstant('2026-12-16T16:25'))
    await page.goto('/')
    const nav = await page.locator('[data-testid^="nav-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
    expect(nav.indexOf('nav-pnl-analysis')).toBe(nav.indexOf('nav-closed') + 1)
    for (const old of ['nav-pnl-summary', 'nav-statistics', 'nav-performance']) expect(nav).not.toContain(old)
    await expect(id(page, 'nav-pnl-analysis')).toHaveText('盈亏分析')
    await id(page, 'nav-pnl-analysis').click()
    await expect(page).toHaveURL(/\/pnl-analysis$/)
    await expect(id(page, 'perf-account-name')).toHaveText(JIA)
    await expect(id(page, 'perf-range').locator('.ant-radio-button-wrapper-checked')).toHaveText('全部')
    await expect(id(page, 'perf-range').locator('.ant-radio-button-wrapper')).toHaveText(['近 1 个月', '近 3 个月', '今年', '近 12 个月', '全部', '自定义'])
    await expectCards(page, '2026-12-16', '29,949.35', '29,800.00', '+149.35', `${MINUS}50.00`)
    expect(await colorOf(id(page, 'perf-cumulative-pnl'))).toBe('green')
    expect(await colorOf(id(page, 'perf-range-pnl'))).toBe('red')
    await expect(id(page, 'perf-note')).toHaveText(NOTE)
    await expect(id(page, 'perf-issues-toggle')).toHaveCount(0)

    for (const chart of ['perf-value-chart', 'perf-pnl-chart']) {
      const tip = await hoverDay(page, chart, '2026-12-16')
      await expect(tip.getByTestId('perf-tooltip-total')).toHaveText('29,949.35')
      await expect(tip.getByTestId('perf-tooltip-cash')).toHaveText('25,149.35')
      await expect(tip.getByTestId('perf-tooltip-stock')).toHaveText('4,900.00')
      await expect(tip.getByTestId('perf-tooltip-option')).toHaveText(`${MINUS}100.00`)
      await expect(tip.getByTestId('perf-tooltip-net-invested')).toHaveText('29,800.00')
      await expect(tip.getByTestId('perf-tooltip-pnl')).toHaveText('+149.35')
      await expect(tip.getByTestId('perf-tooltip-reason')).toHaveCount(0)
    }
    await expectDays(page, [D14, D15, D16])

    await expect(id(page, 'pnl-combined-total')).toHaveText('+149.35')
  })

  test('AC3: 12-17 not recorded at 16:20 → no point; 立即刷新 at 20:00 on the positions page adds the normal point without a reload', async ({ page }) => {
    await scenarioV()
    await open(page, '2026-12-17T20:00')
    await expectCards(page, '2026-12-16', '29,949.35', '29,800.00', '+149.35', `${MINUS}50.00`)
    await quotes('2026-12-17', 50, 1.2)
    // the button is on the 持仓 page; back on 账户表现 the data is new without a reload
    await id(page, 'nav-positions').click()
    const refreshed = page.waitForResponse((r) => r.url().includes('/api/market-data/refresh') && r.request().method() === 'POST')
    await id(page, 'market-data-refresh').click()
    expect((await refreshed).status()).toBe(200)
    await id(page, 'nav-pnl-analysis').click()
    await expectCards(page, '2026-12-17', '30,029.35', '29,800.00', '+229.35', '+30.00')
    await expectDays(page, [D14, D15, D16, D17])
  })

  test('AC3: start-up catch-up at 20:00; Q349: a wrong manual mark is corrected inside the window, not after 09:30', async ({ page }) => {
    await scenarioV()
    await quotes('2026-12-17', 50, null)
    await setBackendNow(nyInstant('2026-12-17T20:00'))
    expect((await api('POST', '/api/test-support/market-data/catch-up')).ran).toBe(true)
    const mark = (value: string): Promise<unknown> =>
      api('PUT', '/api/market-data/overrides/options', { symbol: 'ZEXA', expirationDate: '2027-01-15', strike: '55', optionType: 'CALL', mark: value })
    await mark('12.00')
    await open(page, '2026-12-17T20:05')
    await expectCards(page, '2026-12-17', '28,949.35', '29,800.00', `${MINUS}850.65`, `${MINUS}1,050.00`)
    await setBackendNow(nyInstant('2026-12-18T09:00'))
    await mark('1.10')
    await open(page, '2026-12-18T09:01')
    await expectCards(page, '2026-12-17', '30,039.35', '29,800.00', '+239.35', '+40.00')
    await setBackendNow(nyInstant('2026-12-18T09:31'))
    await mark('1.30')
    await open(page, '2026-12-18T09:32')
    // the close stays; 累计盈亏 follows the mark of now (FEAT-069, Q364): 200.00 + 149.35 − 130.00
    await expectCards(page, '2026-12-17', '30,039.35', '29,800.00', '+219.35', '+40.00')
  })

  test('AC4 + AC7: missed 12-17 is a gap with its reason (collapsed list, counts); 测试乙 has 3,000.00 that day; 全部账户 is a gap naming 测试甲', async ({ page }) => {
    await scenarioV()
    await close('2026-12-18', 50, 1.2)
    await open(page, '2026-12-18T16:30')
    await expectCards(page, '2026-12-18', '30,029.35', '29,800.00', '+229.35', '+30.00')
    await expect(id(page, 'perf-gap-count')).toHaveText('1')
    await expect(id(page, 'perf-estimated-count')).toHaveText('0')
    await expect(id(page, 'perf-issues-table')).toHaveCount(0) // collapsed by default
    await id(page, 'perf-issues-toggle').click()
    const row = id(page, 'perf-issue-row-2026-12-17')
    await expect(row.getByTestId('perf-issue-status')).toHaveText('缺口')
    await expect(row.getByTestId('perf-issue-reason')).toHaveText(NO_RECORD)
    const gap: Row = ['2026-12-17', '缺口', DASH, '25,149.35', DASH, DASH, '29,800.00', DASH]
    await expectDays(page, [D14, D15, D16, gap, ['2026-12-18', ...D17.slice(1)] as Row])
    await expectDaysEqualApi(page, '1')
    const tip = await hoverDay(page, 'perf-value-chart', '2026-12-17')
    await expect(tip.getByTestId('perf-tooltip-total')).toHaveText(DASH)
    await expect(tip.getByTestId('perf-tooltip-reason')).toHaveText(NO_RECORD)
    await attachChart(page, 'AC4-line-broken-at-12-17')

    await switchTo(page, 2, YI)
    await expect(id(page, 'perf-account-name')).toHaveText(YI)
    await expectCards(page, '2026-12-18', '3,000.00', '3,000.00', '0.00', '0.00')
    await expect(id(page, 'perf-issues-toggle')).toHaveCount(0)

    await switchToAll(page)
    await expect(id(page, 'perf-account-name')).toHaveText('全部账户')
    await expectCards(page, '2026-12-18', '33,029.35', '32,800.00', '+229.35', '+30.00')
    const allRow = id(page, 'perf-issue-row-2026-12-17')
    if (!(await allRow.isVisible())) await id(page, 'perf-issues-toggle').click()
    await expect(allRow.getByTestId('perf-issue-reason')).toHaveText(`${JIA}：${NO_RECORD}`)
    await expectDays(page, [
      ['2026-12-14', '正常', '27,999.35', '23,149.35', '5,000.00', `${MINUS}150.00`, '27,800.00', '+199.35'],
      ['2026-12-15', '正常', '28,069.35', '23,149.35', '5,100.00', `${MINUS}180.00`, '27,800.00', '+269.35'],
      ['2026-12-16', '正常', '32,949.35', '28,149.35', '4,900.00', `${MINUS}100.00`, '32,800.00', '+149.35'],
      ['2026-12-17', '缺口', DASH, '28,149.35', DASH, DASH, '32,800.00', DASH],
      ['2026-12-18', '正常', '33,029.35', '28,149.35', '5,000.00', `${MINUS}120.00`, '32,800.00', '+229.35'],
    ])
    await expectDaysEqualApi(page, 'ALL')
  })

  test('AC5: 55C without a 12-17 quote → estimated point with the reason in hover, list and card tag; a never quoted QRTV 40P → gap', async ({ page }) => {
    await scenarioV()
    await close('2026-12-17', 50, null)
    await open(page, '2026-12-17T16:30')
    await expectCards(page, '2026-12-17', '30,049.35', '29,800.00', '+249.35', '+50.00')
    await expect(id(page, 'perf-latest-estimated')).toHaveText('估算')
    const reason = `${L_55C}，用 2026-12-16 报价`
    const tip = await hoverDay(page, 'perf-value-chart', '2026-12-17')
    await expect(tip.getByTestId('perf-tooltip-title')).toContainText('估算')
    await expect(tip.getByTestId('perf-tooltip-reason')).toHaveText(reason)
    await expect(id(page, 'perf-estimated-count')).toHaveText('1')
    await id(page, 'perf-issues-toggle').click()
    await expect(id(page, 'perf-issue-row-2026-12-17').getByTestId('perf-issue-reason')).toHaveText(reason)
    await attachChart(page, 'AC5-hollow-marker-on-12-17')

    await api('POST', '/api/option-trades', {
      symbol: 'QRTV', expirationDate: '2027-01-15', strike: '40', optionType: 'PUT', action: 'BTO', contracts: 1, netAmount: '80.00',
      tradedAtLocal: '2026-12-17T11:00', multiplier: 100, note: null,
    })
    await page.reload()
    // the newest day with a total is 12-16; 累计盈亏 is of now without the unquoted 40P (FEAT-069, Q364)
    await expectCards(page, '2026-12-16', '29,949.35', '29,800.00', '+249.35', `${MINUS}50.00`)
    await expect(id(page, 'perf-cumulative-pnl-excluded')).toHaveText('1 个持仓无报价，未计入')
    await id(page, 'perf-issues-toggle').click()
    const row = id(page, 'perf-issue-row-2026-12-17')
    await expect(row.getByTestId('perf-issue-status')).toHaveText('缺口')
    await expect(row.getByTestId('perf-issue-reason')).toHaveText('QRTV 2027-01-15 40P，没有可用价格')
  })

  test('AC6: back-filled BTC changes 12-15 and 12-16 only; deleting it restores the numbers', async ({ page }) => {
    await scenarioV()
    await setBackendNow(nyInstant('2026-12-16T18:00'))
    const btc = await api('POST', '/api/option-trades/closes', {
      symbol: 'ZEXA', expirationDate: '2027-01-15', strike: '55', optionType: 'CALL', action: 'BTC', contracts: 1, netAmount: '170.65',
      tradedAtLocal: '2026-12-15T14:00', note: null,
    })
    await open(page, '2026-12-16T18:01')
    await expectDays(page, [
      D14,
      ['2026-12-15', '正常', '25,078.70', '19,978.70', '5,100.00', '0.00', '24,800.00', '+278.70'],
      ['2026-12-16', '正常', '29,878.70', '24,978.70', '4,900.00', '0.00', '29,800.00', '+78.70'],
    ])
    await api('DELETE', `/api/option-trades/${String(btc.id)}`)
    await page.reload()
    await expectDays(page, [D14, D15, D16])
  })

  test('a write in the app updates the page without a reload: deposit entered on 资金 → 净投入 / 总值 of 12-16 +1,000.00, P&L unchanged', async ({ page }) => {
    await scenarioV()
    await open(page, '2026-12-16T18:00')
    await expectCards(page, '2026-12-16', '29,949.35', '29,800.00', '+149.35', `${MINUS}50.00`)
    await id(page, 'nav-cash').click()
    await new CashPage(page).save({ type: 'DEPOSIT', amount: '1000.00', time: '2026-12-16T12:00' })
    await id(page, 'nav-pnl-analysis').click()
    await expectCards(page, '2026-12-16', '30,949.35', '30,800.00', '+149.35', `${MINUS}50.00`)
  })

  test('AC8: early close 12-24 and 12-28 are neighbouring points; the holiday and the weekend are neither points nor gaps', async ({ page }) => {
    await setBackendNow(nyInstant('2026-12-24T10:00'))
    setApiAccount(1)
    await api('POST', '/api/stock-trades', { type: 'TRANSFER_IN', symbol: 'ZEXA', shares: 100, amount: '4800.00', tradeDate: '2026-12-24', note: null })
    await close('2026-12-24', 50, null)
    await close('2026-12-28', 50.5, null)
    await open(page, '2026-12-28T16:30')
    await expectCards(page, '2026-12-28', '5,050.00', '4,800.00', '+250.00', '+50.00')
    await expectDays(page, [
      ['2026-12-24', '正常', '5,000.00', '0.00', '5,000.00', '0.00', '4,800.00', '+200.00'],
      ['2026-12-28', '正常', '5,050.00', '0.00', '5,050.00', '0.00', '4,800.00', '+250.00'],
    ])
    await expect(id(page, 'perf-issues-toggle')).toHaveCount(0)
    await attachChart(page, 'AC8-line-connects-12-24-and-12-28')
  })

  test('AC10: no records → empty text; one point → number, 区间盈亏 — and the hint', async ({ page }) => {
    await open(page, '2026-12-14T09:00')
    await expect(id(page, 'perf-empty')).toHaveText(EMPTY)
    // FEAT-069: the cards stay, with — for the figures at the close
    for (const card of ['perf-total-value', 'perf-net-invested', 'perf-range-pnl']) await expect(id(page, card)).toHaveText(DASH)
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('0.00')
    await day1()
    await open(page, '2026-12-14T16:30')
    await expectCards(page, '2026-12-14', '24,999.35', '24,800.00', '+199.35', DASH)
    await expect(id(page, 'perf-one-point')).toHaveText(ONE_POINT)
    await expect(id(page, 'perf-value-chart').locator('canvas').first()).toBeVisible()
  })

  test('AC10: custom range 12-15 ~ 12-16 in the URL: two points, −120.00, 累计 +149.35; survives a reload; other ranges; invalid dates', async ({ page }) => {
    await scenarioV()
    await open(page, '2026-12-16T16:30')
    await id(page, 'perf-range-CUSTOM').click()
    await id(page, 'perf-start-date').fill('2026-12-15')
    await id(page, 'perf-end-date').fill('2026-12-16')
    await id(page, 'perf-custom-submit').click()
    await expect(page).toHaveURL(/range=CUSTOM&startDate=2026-12-15&endDate=2026-12-16/)
    await expectCards(page, '2026-12-16', '29,949.35', '29,800.00', '+149.35', `${MINUS}120.00`)
    await expectDays(page, [D15, D16])
    await page.reload()
    await expectCards(page, '2026-12-16', '29,949.35', '29,800.00', '+149.35', `${MINUS}120.00`)

    await id(page, 'perf-range-THIS_YEAR').click()
    await expect(page).toHaveURL(/range=THIS_YEAR$/)
    await expectCards(page, '2026-12-16', '29,949.35', '29,800.00', '+149.35', `${MINUS}50.00`)

    await id(page, 'perf-range-CUSTOM').click()
    await id(page, 'perf-start-date').fill('2026-12-16')
    await id(page, 'perf-end-date').fill('2026-12-15')
    await id(page, 'perf-custom-submit').click()
    await expect(id(page, 'perf-end-date-error')).toHaveText('开始日期不能晚于结束日期')
  })

  test('load failure shows an error and 重新加载, which recovers', async ({ page }) => {
    await scenarioV()
    const url = (u: URL): boolean => u.pathname === '/api/account-value-history'
    await page.route(url, (r) =>
      r.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'INTERNAL_ERROR', message: 'Internal server error', status: 500, path: '/api/account-value-history',
          timestamp: '2026-12-16T21:30:00Z', details: [],
        }),
      }),
    )
    await open(page, '2026-12-16T16:30')
    await expect(id(page, 'perf-error')).toBeVisible()
    await expect(id(page, 'perf-retry')).toHaveText('重新加载')
    // FEAT-069: only the part at the close failed, 累计盈亏 is there
    for (const card of ['perf-total-value', 'perf-net-invested', 'perf-range-pnl']) await expect(id(page, card)).toHaveText(DASH)
    await expect(id(page, 'perf-cumulative-pnl')).toHaveText('+149.35')
    await page.unroute(url)
    await id(page, 'perf-retry').click()
    await expectCards(page, '2026-12-16', '29,949.35', '29,800.00', '+149.35', `${MINUS}50.00`)
  })

  test('BUG-010 1280px 宽：默认账户、长账户名、全部账户下所有导航项都直接可见，审计记录一次点击可到', async ({ page }) => {
    const long = 'Sample Long Account Name 001' // 28 characters
    const other = Number((await api('POST', '/api/accounts', { name: long, brokerNote: null })).id)
    await page.setViewportSize({ width: 1280, height: 720 })
    const navs = ['trades', 'positions', 'stocks', 'strategies', 'closed', 'pnl-analysis', 'open-trade', 'cash', 'audit']
    const expectAllVisible = async (items: string[]) => {
      for (const n of items) await expect(id(page, `nav-${n}`)).toBeInViewport({ ratio: 1 })
      await id(page, 'nav-audit').click({ timeout: 5_000 })
      await expect(page).toHaveURL(/\/audit$/)
    }
    await page.goto('/')
    await expectAllVisible(navs)
    await switchTo(page, other, long)
    await page.goto('/')
    await expectAllVisible(navs)
    await switchToAll(page)
    await page.goto('/')
    await expectAllVisible(navs.filter((n) => n !== 'open-trade')) // read-only view has no 录入交易
  })
})
